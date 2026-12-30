-- Une note émise garde ses deux identités, et ne s'émet pas sans les mentions que la loi exige.
--
-- La note relisait le nom et le matricule des organisations du jour : le mandat terminé, le client
-- n'avait plus de nom, et une fiche corrigée changeait une pièce déjà numérotée. L'émission fige
-- maintenant les deux parties sur la note ; l'avoir les reprend.
--
-- Avant de numéroter, la base demande : le matricule de la comptabilité, le nom et l'adresse du
-- client, et son matricule s'il exerce une activité (CTVA, art. 18-II). Un particulier et un client
-- étranger se disent tels : la comptabilité le déclare, daté et signé, en ajout seul.
--
-- DONNÉES : une note déjà émise reçoit les noms et matricules qu'elle imprime aujourd'hui, pour
-- les garder ; aucune adresse ne lui est ajoutée, elle n'en portait pas.

begin;

-- --- 1. Ce que la comptabilité déclare de son client ------------------------------------------
create table collab.statuts_fiscaux_des_clients (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references identity.organizations(id) on delete cascade,
  client_tenant_id uuid not null references identity.organizations(id) on delete cascade,
  statut           text not null check (statut in ('professionnel', 'public', 'particulier', 'non_etabli')),
  created_by       uuid not null default auth.uid(),
  created_at       timestamptz not null default clock_timestamp()
);
create index statuts_fiscaux_des_clients_tenant_idx
  on collab.statuts_fiscaux_des_clients (tenant_id, client_tenant_id, created_at desc);
create index statuts_fiscaux_des_clients_client_fk_idx
  on collab.statuts_fiscaux_des_clients (client_tenant_id);
select app.enable_tenant_rls('collab', 'statuts_fiscaux_des_clients', false, true);
revoke insert, update, delete on collab.statuts_fiscaux_des_clients from authenticated;
alter policy collab_statuts_fiscaux_des_clients_sel on collab.statuts_fiscaux_des_clients
  using ((app.honoraires_au_perimetre(tenant_id, client_tenant_id))
         or (select app.is_platform() as is_platform));
create policy service_hors_perimetre on collab.statuts_fiscaux_des_clients
  as restrictive for select to authenticated
  using ((select app.service()) is null);
create trigger service_hors_perimetre
  before insert or update or delete on collab.statuts_fiscaux_des_clients
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on collab.statuts_fiscaux_des_clients
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
comment on table collab.statuts_fiscaux_des_clients is
  'Ce qu''est le client d''une comptabilité pour ses notes d''honoraires : une entreprise (défaut), un '
  'organisme public, un particulier, un client étranger. Ajout seul ; la dernière ligne fait foi.';

create function app.honoraires_statut_du_client(p_cabinet uuid, p_client uuid)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce((select s.statut from collab.statuts_fiscaux_des_clients s
                    where s.tenant_id = p_cabinet and s.client_tenant_id = p_client
                      and app.honoraires_au_perimetre(p_cabinet, p_client)
                    order by s.created_at desc, s.id desc limit 1), 'professionnel')
$$;
revoke all on function app.honoraires_statut_du_client(uuid, uuid) from public, anon;
grant execute on function app.honoraires_statut_du_client(uuid, uuid) to authenticated;

create function public.honoraires_client_qualifier(p_cabinet uuid, p_client uuid, p_statut text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  perform app.notes_d_honoraires_requises();
  if not app.honoraires_au_perimetre(p_cabinet, p_client) then
    raise exception 'refus.geste.non_permis' using errcode = '42501';
  end if;
  if p_statut is null or p_statut not in ('professionnel', 'public', 'particulier', 'non_etabli') then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  insert into collab.statuts_fiscaux_des_clients (tenant_id, client_tenant_id, statut)
  values (p_cabinet, p_client, p_statut)
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'honoraires.client_qualifie', 'collab', 'statuts_fiscaux_des_clients', v_id,
          jsonb_build_object('client', p_client, 'statut', p_statut));
  return jsonb_build_object('id', v_id, 'statut', p_statut);
end;
$$;
revoke all on function public.honoraires_client_qualifier(uuid, uuid, text) from public, anon;
grant execute on function public.honoraires_client_qualifier(uuid, uuid, text) to authenticated;

-- --- 2. Les deux identités, figées sur la note ------------------------------------------------
alter table collab.factures_honoraires
  add column emetteur_nom      text,
  add column emetteur_adresse  text,
  add column emetteur_legal_id text,
  add column client_nom        text,
  add column client_adresse    text,
  add column client_legal_id   text,
  add column client_statut     text;

do $$
declare
  f record;
begin
  for f in
    select n.id, c.name as emetteur, c.legal_id as emetteur_mf, k.name as client, k.legal_id as client_mf
      from collab.factures_honoraires n
      join identity.organizations c on c.id = n.tenant_id
      join identity.organizations k on k.id = n.client_tenant_id
     where n.statut <> 'brouillon' and n.client_nom is null
  loop
    perform set_config('malica.honoraires_transition', f.id::text, true);
    update collab.factures_honoraires
       set emetteur_nom = f.emetteur, emetteur_legal_id = f.emetteur_mf,
           client_nom = f.client, client_legal_id = f.client_mf
     where id = f.id;
  end loop;
  perform set_config('malica.honoraires_transition', '', true);
end $$;

create or replace view public.factures_honoraires_v with (security_invoker = true) as
select id, tenant_id, client_tenant_id, mandat_id, numero, periode_du, periode_au, statut,
       pack_version_id, taux_tva_code, taux_tva, total_ht, total_tva, droits_fixes, droits_libelle,
       total_ttc, devise, emise_le, echeance_le, payee_le, annulee_le, avoir_de, created_by, created_at,
       emetteur_nom, emetteur_adresse, emetteur_legal_id,
       client_nom, client_adresse, client_legal_id, client_statut
  from collab.factures_honoraires;

-- --- 3. Les mentions du pack disent la loi ----------------------------------------------------
insert into ref.mentions (pack_version_id, code, label, mandatory, legal_reference)
select p.id, v.code, v.label, v.obligatoire, v.source
  from ref.jurisdiction_packs p
  cross join (values
    ('ADRESSE_CLIENT', 'Adresse du client', true, 'Code TVA, art. 18-II'),
    ('ADRESSE_EMETTEUR', 'Adresse de l''émetteur', false, 'Note commune DGI 10/2016, modèle de note d''honoraires')
  ) as v (code, label, obligatoire, source)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code) do nothing;
insert into ref.labels (ns, key, locale, value) values
  ('mention', 'ADRESSE_CLIENT', 'fr', 'Adresse du client'),
  ('mention', 'ADRESSE_CLIENT', 'en', 'Customer address'),
  ('mention', 'ADRESSE_CLIENT', 'ar', 'عنوان الحريف'),
  ('mention', 'ADRESSE_EMETTEUR', 'fr', 'Adresse de l''émetteur'),
  ('mention', 'ADRESSE_EMETTEUR', 'en', 'Supplier address'),
  ('mention', 'ADRESSE_EMETTEUR', 'ar', 'عنوان المزود')
on conflict (ns, key, locale) do nothing;
update ref.mentions m
   set label = case m.code when 'IDENT_FISCAL_CLIENT' then 'Identifiant fiscal du client professionnel' else m.label end,
       legal_reference = case m.code when 'NUMERO_SEQUENTIEL' then 'Code TVA, art. 18-III'
                                     when 'TOTAL_TTC' then null
                                     else m.legal_reference end
  from ref.jurisdiction_packs p
 where p.id = m.pack_version_id and p.jurisdiction = 'TN' and p.version = '2026.1'
   and m.code in ('IDENT_FISCAL_CLIENT', 'NUMERO_SEQUENTIEL', 'TOTAL_TTC');

-- --- 4. Ce qui manque à une note, et ce qui se signale sans bloquer ----------------------------
create function app.honoraires_manques(p_facture uuid)
returns table (cle text, bloque boolean)
language sql
stable
security definer
set search_path to ''
as $$
  with n as (
    select f.tenant_id, f.client_tenant_id, f.total_tva,
           c.jurisdiction, nullif(btrim(c.legal_id), '') as mf, nullif(btrim(c.adresse), '') as adresse,
           nullif(btrim(k.name), '') as client, nullif(btrim(k.legal_id), '') as client_mf,
           k.jurisdiction as client_juridiction, nullif(btrim(k.adresse), '') as client_adresse,
           app.honoraires_statut_du_client(f.tenant_id, f.client_tenant_id) in ('professionnel', 'public') as identifie,
           (select g.regime_tva from identity.fiches_fiscales g
             where g.tenant_id = f.tenant_id and g.valid_from <= plateforme.jour_de_la_plateforme()
               and (g.valid_to is null or g.valid_to > plateforme.jour_de_la_plateforme())
             order by g.valid_from desc limit 1) as regime_tva
      from collab.factures_honoraires f
      join identity.organizations c on c.id = f.tenant_id
      join identity.organizations k on k.id = f.client_tenant_id
     where f.id = p_facture and f.statut = 'brouillon'
       and app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id))
  select x.cle, x.bloque
    from n
    cross join lateral (values
      (1, 'refus.honoraires.matricule_emetteur', true,
       n.mf is null or public.identifiant_verifier(n.jurisdiction, 'matricule_fiscal', n.mf) is not null),
      (2, 'refus.honoraires.matricule_client', true,
       n.identifie and (n.client_mf is null
         or public.identifiant_verifier(n.client_juridiction, 'matricule_fiscal', n.client_mf) is not null)),
      (3, 'refus.honoraires.identite_client', true, n.client is null),
      (4, 'refus.honoraires.adresse_client', true, n.client_adresse is null),
      (5, 'refus.honoraires.tva_non_assujetti', true, n.regime_tva = 'non_assujetti' and n.total_tva <> 0),
      (6, 'cab.hono.verif.adresse.manque', false, n.adresse is null),
      (7, 'cab.hono.verif.lettre.cabinet', false, exists (
        select 1 from app.lettre_de_controle_du_matricule(n.jurisdiction, n.mf) t where t.attendue <> t.lue)),
      (8, 'cab.hono.verif.lettre.client', false, n.identifie and exists (
        select 1 from app.lettre_de_controle_du_matricule(n.client_juridiction, n.client_mf) t
         where t.attendue <> t.lue))
    ) as x (rang, cle, bloque, vrai)
   where x.vrai
   order by x.rang
$$;
revoke all on function app.honoraires_manques(uuid) from public, anon;
grant execute on function app.honoraires_manques(uuid) to authenticated;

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
  v_manque text;
  v_jour   date := (select facturation.jour_de_la_plateforme());
begin
  perform app.notes_d_honoraires_requises();
  select * into f from collab.factures_honoraires where id = p_id for update;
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
         emetteur_nom = c.name, emetteur_adresse = nullif(btrim(c.adresse), ''), emetteur_legal_id = c.legal_id,
         client_nom = k.name, client_adresse = k.adresse,
         client_legal_id = case when s.statut <> 'particulier' then k.legal_id end,
         client_statut = s.statut
    from identity.organizations c, identity.organizations k,
         app.honoraires_statut_du_client(f.tenant_id, f.client_tenant_id) as s(statut)
   where n.id = p_id and c.id = n.tenant_id and k.id = n.client_tenant_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (f.tenant_id, auth.uid(), 'honoraires.facture_emise', 'collab', 'factures_honoraires', p_id,
          jsonb_build_object('numero', v_numero, 'client', f.client_tenant_id,
                             'total_ttc', f.total_ttc, 'echeance', v_jour + coalesce(v_delai, 0)));
  return jsonb_build_object('id', p_id, 'numero', v_numero);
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
     taux_tva_code, taux_tva, devise, droits_fixes, droits_libelle, avoir_de,
     emetteur_nom, emetteur_adresse, emetteur_legal_id, client_nom, client_adresse, client_legal_id, client_statut)
  values (f.tenant_id, f.client_tenant_id, f.mandat_id, f.periode_du, f.periode_au, f.pack_version_id,
          f.taux_tva_code, f.taux_tva, f.devise, -f.droits_fixes, f.droits_libelle, p_id,
          f.emetteur_nom, f.emetteur_adresse, f.emetteur_legal_id,
          f.client_nom, f.client_adresse, f.client_legal_id, f.client_statut)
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

commit;
