-- =====================================================================================
--  Malica Office — Les honoraires suivent le périmètre du dossier (recette E-11).
--
--  POURQUOI : une assistante limitée à un dossier ne voyait qu'un client dans la
--  liste, mais toute la facturation du cabinet (recette du 3 décembre 2026) : les
--  notes, les encaissements, les mandats et le chiffre de tous les clients. Les
--  portes qui écrivent une note ou un mandat ne vérifiaient que l'appartenance à
--  la comptabilité : elle pouvait aussi émettre, encaisser ou annuler la note d'un
--  client qui ne lui est pas confié.
--
--  RÈGLE (aucune nouvelle) : le périmètre d'un membre de la comptabilité est celui
--  que la base tient déjà pour les mandats, `app.mandats_visibles` — l'expert (et
--  le dirigeant) voit tous les clients de sa comptabilité, un collaborateur ou une
--  assistante ceux qui lui sont confiés (`collab.assignments` actif). Les
--  honoraires le suivent :
--    * `app.honoraires_au_perimetre(cabinet, client)` dit si la personne en est ;
--    * la lecture des notes, de leurs lignes, de leurs encaissements et des mandats
--      se restreint au périmètre (la synthèse du mois, en SECURITY INVOKER, suit) ;
--    * les huit portes qui écrivent refusent hors périmètre : une note par
--      `refus.introuvable.facture` (son existence ne se dit pas), un mandat ou un
--      brouillon pour un client non confié par `refus.geste.non_permis`.
--  Ce qui reste ouvert à la tour (`app.is_platform`) et aux dossiers suivis
--  (`app.engaged_orgs`) ne change pas.
--
--  Corps des portes repris de leur dernière définition en base (pg_get_functiondef,
--  après 20261231600500) ; seule la garde d'appartenance change. Droits inchangés.
--
--  Idempotent : `create or replace`, `alter policy`.
-- =====================================================================================

create or replace function app.honoraires_au_perimetre(p_cabinet uuid, p_client uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_cabinet in (select app.member_orgs())
     and p_client in (select app.mandats_visibles(p_cabinet))
$$;
revoke all on function app.honoraires_au_perimetre(uuid, uuid) from public, anon;
grant execute on function app.honoraires_au_perimetre(uuid, uuid) to authenticated;

alter policy collab_factures_honoraires_sel on collab.factures_honoraires
  using ((app.honoraires_au_perimetre(tenant_id, client_tenant_id))
         or (tenant_id in (select app.engaged_orgs() as engaged_orgs))
         or (select app.is_platform() as is_platform));

-- Une ligne et un encaissement se lisent quand leur note se lit.
alter policy collab_factures_honoraires_lignes_sel on collab.factures_honoraires_lignes
  using (((tenant_id in (select app.member_orgs() as member_orgs))
          and facture_id in (select f.id from collab.factures_honoraires f))
         or (tenant_id in (select app.engaged_orgs() as engaged_orgs))
         or (select app.is_platform() as is_platform));

alter policy collab_encaissements_honoraires_sel on collab.encaissements_honoraires
  using (((tenant_id in (select app.member_orgs() as member_orgs))
          and facture_id in (select f.id from collab.factures_honoraires f))
         or (tenant_id in (select app.engaged_orgs() as engaged_orgs))
         or (select app.is_platform() as is_platform));

alter policy collab_mandats_honoraires_sel on collab.mandats_honoraires
  using ((app.honoraires_au_perimetre(tenant_id, client_tenant_id))
         or (tenant_id in (select app.engaged_orgs() as engaged_orgs))
         or (select app.is_platform() as is_platform));

CREATE OR REPLACE FUNCTION public.honoraires_brouillon_modifier(p_id uuid, p_du date, p_au date, p_taux_code text, p_lignes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f      record;
  v_taux record;
begin
  perform app.notes_d_honoraires_requises();
  select * into f from collab.factures_honoraires where id = p_id;
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  if f.statut <> 'brouillon' then
    raise exception 'refus.honoraires.emise_figee'
      using errcode = '22023';
  end if;
  v_taux := app.honoraires_taux_du_pack(f.tenant_id, p_taux_code);

  update collab.factures_honoraires
     set periode_du = p_du, periode_au = p_au,
         pack_version_id = v_taux.o_pack, taux_tva_code = p_taux_code, taux_tva = v_taux.o_taux
   where id = p_id;
  perform app.honoraires_lignes_poser(p_id, f.tenant_id, p_lignes);
  return jsonb_build_object('id', p_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.honoraires_facture_emettre(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f        record;
  v_delai  integer;
  v_numero text;
  v_jour   date := (select facturation.jour_de_la_plateforme());
begin
  perform app.notes_d_honoraires_requises();
  select * into f from collab.factures_honoraires where id = p_id;
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  if f.statut <> 'brouillon' then
    raise exception 'refus.honoraires.deja_emise' using errcode = '22023';
  end if;
  if not exists (select 1 from collab.factures_honoraires_lignes where facture_id = p_id) then
    raise exception 'refus.honoraires.sans_ligne' using errcode = '22023';
  end if;
  if f.total_ht <= 0 then
    raise exception 'refus.honoraires.total_positif' using errcode = '22023';
  end if;

  -- Le délai : celui du mandat, ou à défaut aucun — l'échéance est le jour même.
  select delai_paiement_jours into v_delai
    from collab.mandats_honoraires where id = f.mandat_id;
  if v_delai is null then
    select delai_paiement_jours into v_delai
      from collab.mandats_honoraires
     where tenant_id = f.tenant_id and client_tenant_id = f.client_tenant_id and valid_to is null;
  end if;

  v_numero := app.honoraires_numero_suivant(f.tenant_id, v_jour);

  update collab.factures_honoraires
     set statut = 'emise', numero = v_numero, emise_le = v_jour,
         echeance_le = v_jour + coalesce(v_delai, 0)
   where id = p_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (f.tenant_id, auth.uid(), 'honoraires.facture_emise', 'collab', 'factures_honoraires', p_id,
          jsonb_build_object('numero', v_numero, 'client', f.client_tenant_id,
                             'total_ttc', f.total_ttc, 'echeance', v_jour + coalesce(v_delai, 0)));
  return jsonb_build_object('id', p_id, 'numero', v_numero);
end;
$function$;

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
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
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
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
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

CREATE OR REPLACE FUNCTION public.honoraires_brouillon_supprimer(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f record;
begin
  perform app.notes_d_honoraires_requises();
  select id, tenant_id, client_tenant_id, statut into f from collab.factures_honoraires where id = p_id;
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  if f.statut <> 'brouillon' then
    raise exception 'refus.honoraires.emise_figee'
      using errcode = '22023';
  end if;
  delete from collab.factures_honoraires where id = p_id;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.honoraires_brouillon_creer(p_cabinet uuid, p_client uuid, p_du date, p_au date, p_taux_code text, p_lignes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id     uuid;
  v_mandat uuid;
  v_devise text;
  v_taux   record;
begin
  perform app.notes_d_honoraires_requises();
  if p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;
  if not exists (
    select 1 from identity.engagements e
     where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_client and e.status = 'actif'
  ) then
    raise exception 'refus.mandat.hors_cabinet' using errcode = '22023';
  end if;
  -- Le client doit être dans le périmètre de la personne (E-11) : l'expert
  -- tient tous les clients de sa comptabilité, les autres ceux qui leur sont confiés.
  if not app.honoraires_au_perimetre(p_cabinet, p_client) then
    raise exception 'refus.geste.non_permis' using errcode = '42501';
  end if;

  select id into v_mandat from collab.mandats_honoraires
   where tenant_id = p_cabinet and client_tenant_id = p_client and valid_to is null;
  select currency into v_devise from identity.organizations where id = p_cabinet;
  v_taux := app.honoraires_taux_du_pack(p_cabinet, p_taux_code);

  insert into collab.factures_honoraires
    (tenant_id, client_tenant_id, mandat_id, periode_du, periode_au, pack_version_id,
     taux_tva_code, taux_tva, devise)
  values (p_cabinet, p_client, v_mandat, p_du, p_au, v_taux.o_pack, p_taux_code, v_taux.o_taux, v_devise)
  returning id into v_id;

  perform app.honoraires_lignes_poser(v_id, p_cabinet, p_lignes);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'honoraires.brouillon_cree', 'collab', 'factures_honoraires', v_id,
          jsonb_build_object('client', p_client, 'periode_du', p_du, 'periode_au', p_au, 'taux', p_taux_code));
  return jsonb_build_object('id', v_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.honoraires_mandat_definir(p_cabinet uuid, p_client uuid, p_mode text, p_frequence text, p_jour integer, p_forfait numeric, p_taux_horaire numeric, p_delai integer, p_couverture text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;
  if not exists (
    select 1 from identity.engagements e
     where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_client and e.status = 'actif'
       and e.starts_on <= (select plateforme.jour_de_la_plateforme()) and (e.ends_on is null or e.ends_on >= (select plateforme.jour_de_la_plateforme()))
  ) then
    raise exception 'refus.mandat.hors_cabinet' using errcode = '22023';
  end if;
  -- Le client doit être dans le périmètre de la personne (E-11) : l'expert
  -- tient tous les clients de sa comptabilité, les autres ceux qui leur sont confiés.
  if not app.honoraires_au_perimetre(p_cabinet, p_client) then
    raise exception 'refus.geste.non_permis' using errcode = '42501';
  end if;

  update collab.mandats_honoraires
     set valid_to = (select plateforme.jour_de_la_plateforme())
   where tenant_id = p_cabinet and client_tenant_id = p_client and valid_to is null;

  insert into collab.mandats_honoraires
    (tenant_id, client_tenant_id, mode, frequence, jour_facturation, forfait, taux_horaire,
     delai_paiement_jours, couverture)
  values
    (p_cabinet, p_client, p_mode, p_frequence, p_jour,
     case when p_mode in ('forfait', 'mixte') then p_forfait end,
     case when p_mode in ('temps', 'mixte') then p_taux_horaire end,
     p_delai,
     coalesce((select array_agg(btrim(c)) from unnest(p_couverture) c where btrim(c) <> ''), '{}'))
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'honoraires.mandat_defini', 'collab', 'mandats_honoraires', v_id,
          jsonb_build_object('client', p_client, 'mode', p_mode, 'frequence', p_frequence,
                             'jour', p_jour, 'forfait', p_forfait, 'taux_horaire', p_taux_horaire,
                             'delai', p_delai, 'couverture', to_jsonb(p_couverture)));
  return jsonb_build_object('id', v_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.honoraires_mandat_clore(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_client uuid;
begin
  select tenant_id, client_tenant_id into v_tenant, v_client
    from collab.mandats_honoraires where id = p_id and valid_to is null;
  if v_tenant is null or not app.honoraires_au_perimetre(v_tenant, v_client) then
    raise exception 'refus.mandat.clos' using errcode = 'P0002';
  end if;
  update collab.mandats_honoraires set valid_to = (select plateforme.jour_de_la_plateforme()) where id = p_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, auth.uid(), 'honoraires.mandat_clos', 'collab', 'mandats_honoraires', p_id, '{}'::jsonb);
  return jsonb_build_object('id', p_id);
end;
$function$;
