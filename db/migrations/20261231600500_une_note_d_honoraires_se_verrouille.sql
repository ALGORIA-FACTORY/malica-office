-- =====================================================================================
--  Malica Office — Une note d'honoraires se verrouille quand on l'encaisse ou l'annule (recette E-01).
--
--  POURQUOI : `honoraires_encaisser` lisait la note sans verrou. Un double clic
--  sur « Enregistrer l'encaissement » (recette du 3 décembre 2026) a lancé deux
--  transactions à 35 ms d'écart : toutes deux ont lu la même somme déjà
--  encaissée, toutes deux ont passé le contrôle du trop-perçu, toutes deux ont
--  inséré. Encaissé supérieur au TTC, reste dû négatif, note toujours « émise ».
--
--  CE QUI CHANGE : la note se lit `for update`. Le second encaissement attend la
--  fin du premier ; en READ COMMITTED, la relecture de la note et la somme des
--  encaissements qui suit voient alors le premier. Il est refusé par la clé
--  existante `refus.honoraires.trop_percu` (fr/en/ar), ou par
--  `refus.honoraires.encaissable` si le premier a soldé la note.
--
--  Le même défaut tenait l'avoir : deux « Annuler par un avoir » concurrents
--  posaient deux avoirs sur la même note (constaté par l'épreuve, deux
--  connexions). `honoraires_avoir` lit donc aussi la note `for update` ; le
--  second est refusé par `refus.honoraires.avoir_d_une_emise`.
--
--  Corps repris de la dernière définition en base (pg_get_functiondef, après
--  20261213090000) ; dans les deux, seule la lecture de la note change. Droits inchangés.
--
--  Idempotent : `create or replace`.
-- =====================================================================================

CREATE OR REPLACE FUNCTION public.honoraires_encaisser(p_facture uuid, p_montant numeric, p_date date, p_moyen text, p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f       record;
  v_id    uuid;
  v_deja  numeric(18,3);
  v_reste numeric(18,3);
  v_somme numeric(18,3);
begin
  perform app.notes_d_honoraires_requises();
  -- La note est verrouillée jusqu'à la fin de la transaction : un second
  -- encaissement concurrent attend, puis relit la somme déjà encaissée (E-01).
  select * into f from collab.factures_honoraires where id = p_facture for update;
  if f.id is null or f.tenant_id not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  if f.statut <> 'emise' then
    raise exception 'refus.honoraires.encaissable' using errcode = '22023';
  end if;
  if f.total_ttc <= 0 then
    raise exception 'refus.honoraires.avoir_non_encaissable' using errcode = '22023';
  end if;
  if p_montant is null or p_montant <= 0 then
    raise exception 'refus.honoraires.montant_positif' using errcode = '22023';
  end if;
  if p_date is null then
    raise exception 'refus.honoraires.date_requise' using errcode = '22023';
  end if;

  select coalesce(sum(montant), 0) into v_deja
    from collab.encaissements_honoraires where facture_id = p_facture;
  v_reste := f.total_ttc - v_deja;
  if p_montant > v_reste then
    raise exception '%', app.refus_avec_valeurs('refus.honoraires.trop_percu', 'montant', (p_montant)::text, 'reste', (v_reste)::text)
      using errcode = '22023';
  end if;

  insert into collab.encaissements_honoraires (tenant_id, facture_id, montant, encaisse_le, moyen, reference)
  values (f.tenant_id, p_facture, p_montant, p_date, p_moyen, nullif(btrim(p_reference), ''))
  returning id into v_id;

  v_somme := v_deja + p_montant;

  if v_somme >= f.total_ttc then
    perform set_config('malica.honoraires_transition', p_facture::text, true);
    update collab.factures_honoraires set statut = 'payee', payee_le = p_date where id = p_facture;
    perform set_config('malica.honoraires_transition', '', true);
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (f.tenant_id, auth.uid(), 'honoraires.encaissement', 'collab', 'encaissements_honoraires', v_id,
          jsonb_build_object('facture', p_facture, 'numero', f.numero, 'montant', p_montant::text,
                             'date', p_date, 'moyen', p_moyen, 'soldee', v_somme >= f.total_ttc));
  -- Le montant voyage en texte : un nombre JSON deviendrait un flottant.
  return jsonb_build_object('id', v_id, 'encaisse', v_somme::text, 'soldee', v_somme >= f.total_ttc);
end;
$function$;

CREATE OR REPLACE FUNCTION public.honoraires_avoir(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f        record;
  v_avoir  uuid;
  v_numero text;
  v_jour   date := (select facturation.jour_de_la_plateforme());
begin
  perform app.notes_d_honoraires_requises();
  -- Même verrou que l'encaissement : un second avoir concurrent attend, puis
  -- relit la note annulée et refuse (E-01, constaté en épreuve).
  select * into f from collab.factures_honoraires where id = p_id for update;
  if f.id is null or f.tenant_id not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  if f.statut not in ('emise', 'payee') then
    raise exception 'refus.honoraires.avoir_d_une_emise' using errcode = '22023';
  end if;
  if f.avoir_de is not null then
    raise exception 'refus.honoraires.avoir_non_annulable' using errcode = '22023';
  end if;

  insert into collab.factures_honoraires
    (tenant_id, client_tenant_id, mandat_id, periode_du, periode_au, pack_version_id,
     taux_tva_code, taux_tva, devise, droits_fixes, droits_libelle, avoir_de)
  values (f.tenant_id, f.client_tenant_id, f.mandat_id, f.periode_du, f.periode_au, f.pack_version_id,
          f.taux_tva_code, f.taux_tva, f.devise, -f.droits_fixes, f.droits_libelle, p_id)
  returning id into v_avoir;

  insert into collab.factures_honoraires_lignes (tenant_id, facture_id, ordre, libelle, quantite, prix_unitaire)
  select tenant_id, v_avoir, ordre, libelle, -quantite, prix_unitaire
    from collab.factures_honoraires_lignes where facture_id = p_id order by ordre;

  v_numero := app.honoraires_numero_suivant(f.tenant_id, v_jour);
  update collab.factures_honoraires
     set statut = 'emise', numero = v_numero, emise_le = v_jour, echeance_le = v_jour
   where id = v_avoir;

  perform set_config('malica.honoraires_transition', p_id::text, true);
  update collab.factures_honoraires set statut = 'annulee', annulee_le = v_jour where id = p_id;
  perform set_config('malica.honoraires_transition', '', true);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (f.tenant_id, auth.uid(), 'honoraires.avoir', 'collab', 'factures_honoraires', v_avoir,
          jsonb_build_object('annule', p_id, 'numero_annule', f.numero, 'numero', v_numero));
  return jsonb_build_object('id', v_avoir, 'numero', v_numero);
end;
$function$;
