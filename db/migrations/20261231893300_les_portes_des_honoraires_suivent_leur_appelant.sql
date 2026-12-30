-- Les portes des honoraires s'exécutent sous les droits de la personne qui les appelle.
--
-- Une porte appartient au rôle `portier` (20261105100000) : les politiques de lecture et d'écriture de
-- l'appelant s'y appliquent, en plus des contrôles que la fonction écrit. Les portes des honoraires
-- appartenaient encore à l'administration. Ce que chacun peut faire ne change pas.
--
--   1. L'identité des deux parties d'une note se lit par une fonction qui ne rend qu'elle : le mandat
--      d'un client peut avoir pris fin quand sa dernière note s'établit.
--   2. Le mandat type vérifie le droit avant de prendre son verrou.
--   3. Les droits du portier, à la colonne près, puis les propriétaires.
--
-- Restent à l'administration les fonctions internes qui lisent au-delà de l'appelant et n'en rendent
-- qu'une valeur : le numéro suivant, le taux, les mentions qui manquent, les retenues.

begin;

-- --- 1. Les deux parties d'une note ---------------------------------------------------------------

create or replace function app.honoraires_parties(p_facture uuid)
returns table (emetteur_nom text, emetteur_adresse text, emetteur_legal_id text,
               client_nom text, client_adresse text, client_legal_id text)
language sql
stable security definer
set search_path to ''
as $function$
  select c.name, nullif(btrim(c.adresse), ''), c.legal_id, k.name, k.adresse, k.legal_id
    from collab.factures_honoraires f
    join identity.organizations c on c.id = f.tenant_id
    join identity.organizations k on k.id = f.client_tenant_id
   where f.id = p_facture and app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id)
$function$;

create or replace function public.honoraires_facture_emettre(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f        record;
  v_delai  integer;
  v_numero text;
  v_manque text;
  v_jour   date := (select facturation.jour_de_la_plateforme());
begin
  perform app.notes_d_honoraires_requises();
  select * into f from collab.factures_honoraires where id = p_id for update;
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  perform app.honoraires_droit_requis(f.tenant_id, 'honoraires.facturer');
  if f.statut <> 'brouillon' then
    raise exception 'refus.honoraires.deja_emise' using errcode = '22023';
  end if;
  if not exists (select 1 from collab.factures_honoraires_lignes where facture_id = p_id) then
    raise exception 'refus.honoraires.sans_ligne' using errcode = '22023';
  end if;
  if f.total_ht <= 0 then
    raise exception 'refus.honoraires.total_positif' using errcode = '22023';
  end if;

  -- Les mentions que la loi exige : la première qui manque se dit, avant tout numéro.
  select m.cle into v_manque from app.honoraires_manques(p_id) m where m.bloque limit 1;
  if v_manque is not null then
    raise exception '%', v_manque using errcode = '22023';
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

  -- Les deux parties se figent avec le numéro. Un particulier n'a pas de matricule à porter.
  update collab.factures_honoraires n
     set statut = 'emise', numero = v_numero, emise_le = v_jour,
         echeance_le = v_jour + coalesce(v_delai, 0),
         emetteur_nom = p.emetteur_nom, emetteur_adresse = p.emetteur_adresse,
         emetteur_legal_id = p.emetteur_legal_id,
         client_nom = p.client_nom, client_adresse = p.client_adresse,
         client_legal_id = case when s.statut <> 'particulier' then p.client_legal_id end,
         client_statut = s.statut
    from app.honoraires_parties(p_id) p,
         app.honoraires_statut_du_client(f.tenant_id, f.client_tenant_id) as s(statut)
   where n.id = p_id;
  if not found then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (f.tenant_id, auth.uid(), 'honoraires.facture_emise', 'collab', 'factures_honoraires', p_id,
          jsonb_build_object('numero', v_numero, 'client', f.client_tenant_id,
                             'total_ttc', f.total_ttc, 'echeance', v_jour + coalesce(v_delai, 0)));
  return jsonb_build_object('id', p_id, 'numero', v_numero);
end;
$function$;

-- --- 2. Le mandat type ----------------------------------------------------------------------------

create or replace function public.honoraires_mandat_type_appliquer(p_cabinet uuid, p_clients uuid[], p_forfait numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_jour   date := (select plateforme.jour_de_la_plateforme());
  v_client uuid;
  v_engagement uuid;
  v_mandat collab.mandats_honoraires;
  v_faits  jsonb := '[]'::jsonb;
  v_passes jsonb := '[]'::jsonb;
begin
  if p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;

  -- Toujours dans le même ordre : deux appels simultanés s'attendent, ils ne se bloquent pas.
  for v_client in
    select distinct c from unnest(p_clients) c where c is not null order by c
  loop
    select e.id into v_engagement from identity.engagements e
      where e.cabinet_org_id = p_cabinet and e.pme_org_id = v_client and e.status = 'actif'
        and e.starts_on <= v_jour and (e.ends_on is null or e.ends_on >= v_jour);
    if found then
      if not app.honoraires_au_perimetre(p_cabinet, v_client) then
        raise exception 'refus.geste.non_permis' using errcode = '42501';
      end if;
      perform app.honoraires_droit_requis(p_cabinet, 'honoraires.mandat');
      -- Le verrou du client : le mandat s'y lit et s'y écrit sans qu'un autre appel passe entre. Il
      -- vient après le droit, car il ne s'ouvre qu'à qui peut changer l'engagement.
      perform 1 from identity.engagements e
        where e.id = v_engagement and e.status = 'actif'
          and (e.ends_on is null or e.ends_on >= v_jour)
        for update;
    end if;
    if not found then
      v_passes := v_passes
        || jsonb_build_object('client', v_client, 'raison', 'refus.mandat.hors_cabinet');
      continue;
    end if;

    v_mandat := null;
    if not exists (
      select 1 from collab.mandats_honoraires m
       where m.tenant_id = p_cabinet and m.client_tenant_id = v_client
         and (m.valid_to is null or m.valid_to > v_jour)
    ) then
      insert into collab.mandats_honoraires (tenant_id, client_tenant_id, forfait, valid_from)
      values (p_cabinet, v_client, p_forfait, v_jour)
      on conflict (tenant_id, client_tenant_id) where valid_to is null do nothing
      returning * into v_mandat;
    end if;
    if v_mandat.id is null then
      v_passes := v_passes || jsonb_build_object('client', v_client, 'raison', 'mandat_existant');
      continue;
    end if;

    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (p_cabinet, auth.uid(), 'honoraires.mandat_defini', 'collab', 'mandats_honoraires',
            v_mandat.id,
            jsonb_build_object('client', v_client, 'mode', v_mandat.mode,
                               'frequence', v_mandat.frequence, 'jour', v_mandat.jour_facturation,
                               'forfait', v_mandat.forfait, 'taux_horaire', v_mandat.taux_horaire,
                               'delai', v_mandat.delai_paiement_jours,
                               'couverture', to_jsonb(v_mandat.couverture), 'type', true));
    v_faits := v_faits || to_jsonb(v_client);
  end loop;

  return jsonb_build_object('faits', v_faits, 'passes', v_passes);
end;
$function$;

-- --- 3. Les droits du portier ---------------------------------------------------------------------

grant insert, delete on collab.factures_honoraires to portier;
grant update (periode_du, periode_au, pack_version_id, taux_tva_code, taux_tva,
              total_ht, total_tva, droits_fixes, droits_libelle, total_ttc,
              statut, numero, emise_le, echeance_le, payee_le, annulee_le,
              emetteur_nom, emetteur_adresse, emetteur_legal_id,
              client_nom, client_adresse, client_legal_id, client_statut)
  on collab.factures_honoraires to portier;
grant insert, delete on collab.factures_honoraires_lignes to portier;
grant insert, update (valid_to) on collab.mandats_honoraires to portier;
grant insert on collab.encaissements_honoraires, collab.retenues_honoraires,
                collab.certificats_honoraires, collab.remboursements_honoraires,
                collab.statuts_fiscaux_des_clients to portier;

revoke all on function app.honoraires_parties(uuid) from public;
grant execute on function
  app.notes_d_honoraires_requises(),
  app.honoraires_droit_requis(uuid, text),
  app.honoraires_taux_du_pack(uuid, text),
  app.honoraires_numero_suivant(uuid, date),
  app.honoraires_retenues_calculees(uuid, date, numeric, jsonb),
  app.honoraires_parties(uuid),
  facturation.jour_de_la_plateforme()
  to portier;

alter function public.honoraires_mandat_definir(uuid, uuid, text, text, integer, numeric, numeric, integer, text[])
  owner to portier;
alter function public.honoraires_mandat_clore(uuid)
  owner to portier;
alter function public.honoraires_brouillon_creer(uuid, uuid, date, date, text, jsonb)
  owner to portier;
alter function public.honoraires_brouillon_modifier(uuid, date, date, text, jsonb)
  owner to portier;
alter function public.honoraires_brouillon_supprimer(uuid)
  owner to portier;
alter function public.honoraires_facture_emettre(uuid)
  owner to portier;
alter function public.honoraires_avoir(uuid)
  owner to portier;
alter function public.honoraires_client_qualifier(uuid, uuid, text)
  owner to portier;
alter function public.honoraires_encaisser(uuid, numeric, date, text, text, jsonb, text, date)
  owner to portier;
alter function public.honoraires_certificat_recevoir(uuid, text, date)
  owner to portier;
alter function public.honoraires_rendre(uuid, numeric, date, text, text)
  owner to portier;
alter function public.honoraires_mandat_type_appliquer(uuid, uuid[], numeric)
  owner to portier;
alter function app.honoraires_lignes_poser(uuid, uuid, jsonb)
  owner to portier;
alter function app.honoraires_totaux(uuid)
  owner to portier;
alter function app.honoraires_totaux_apres_ligne()
  owner to portier;

commit;
