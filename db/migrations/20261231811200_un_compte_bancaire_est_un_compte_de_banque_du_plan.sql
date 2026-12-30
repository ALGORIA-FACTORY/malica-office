-- Un compte bancaire porte un compte de banque du plan du dossier, et son numéro se corrige tant
-- que rien n'a été passé depuis ses lignes.
--
-- 1. Est un compte de banque : un compte du plan (celui du pack, ou celui que la comptabilité a
--    ajouté) rangé sous la même rubrique que le compte de la banque du pack, ou sous celui que le
--    dossier a choisi pour ce rôle ; jamais celui qu'un autre rôle tient (caisse, valeurs à
--    l'encaissement). Rien n'est écrit ici : le rôle et le plan le disent.
-- 2. Corriger le numéro ne réécrit aucune écriture : dès qu'une ligne du compte en a porté une, ou
--    qu'un règlement le nomme, la porte refuse et le dit.
--
-- REJEU (R11) : `create or replace`.

begin;

create or replace function app.compte_de_banque_du_plan(p_tenant uuid, p_code text)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  with pack as (select app.pack_du_dossier(p_tenant, public.jour_du_dossier(p_tenant)) as id),
  role as (
    select b.account_code, a.parent_code
      from pack k
      join ref.role_bindings b on b.pack_version_id = k.id and b.role_code = 'BANQUE'
      join ref.accounts a on a.pack_version_id = k.id and a.account_code = b.account_code),
  racines as (
    select coalesce(r.parent_code, r.account_code) as racine from role r
    union
    select c.code from pack k
     cross join lateral app.comptes_du_role(p_tenant, 'BANQUE', k.id, null) as c(code))
  select exists (
           select 1 from ref.accounts a join pack k on k.id = a.pack_version_id
            where a.account_code = p_code
           union all
           select 1 from parametrage.accounts a
            where a.account_code = p_code and a.ferme_le is null
              and (a.tenant_id = p_tenant
                   or a.tenant_id in (
                     select e.cabinet_org_id from identity.engagements e
                      where e.pme_org_id = p_tenant
                        and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on))))
     and exists (select 1 from racines where p_code like racine || '%')
     -- La rubrique elle-même n'est pas un compte où passer de l'argent.
     and not exists (select 1 from role r where r.parent_code = p_code)
     and not exists (
           select 1 from pack k
             join ref.role_bindings b on b.pack_version_id = k.id and b.role_code <> 'BANQUE'
            where p_code like b.account_code || '%'
              and exists (select 1 from role r where b.account_code like r.parent_code || '%'
                                                 and r.account_code <> b.account_code))
$function$;
comment on function app.compte_de_banque_du_plan(uuid, text) is
  'Ce numéro est un compte de banque du plan de ce dossier.';
revoke all on function app.compte_de_banque_du_plan(uuid, text) from public, anon, authenticated;
grant execute on function app.compte_de_banque_du_plan(uuid, text) to portier;

CREATE OR REPLACE FUNCTION public.banque_compte_ouvrir(p_tenant uuid, p_entity uuid, p_label text, p_iban text, p_devise text, p_account_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if nullif(btrim(p_label), '') is null or nullif(btrim(p_account_code), '') is null
     or nullif(btrim(p_devise), '') is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  -- L'établissement est celui de la société, jamais d'une autre (revue de #149).
  if p_entity is not null and not app.entite_de(p_tenant, p_entity) then
    raise exception 'refus.saisie.etablissement' using errcode = '42501';
  end if;
  if not app.compte_de_banque_du_plan(p_tenant, btrim(p_account_code)) then
    raise exception 'refus.banque.compte_hors_tresorerie' using errcode = '22023';
  end if;
  insert into banque.comptes (tenant_id, entity_id, label, iban, devise, account_code, created_by)
  values (p_tenant, p_entity, p_label, nullif(btrim(p_iban), ''), p_devise, btrim(p_account_code),
          auth.uid())
  returning id into v_id;
  return v_id;
end
$function$;

create or replace function public.banque_compte_corriger(p_compte uuid, p_account_code text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant uuid;
  v_ancien text;
  v_nouveau text := btrim(coalesce(p_account_code, ''));
begin
  select c.tenant_id, c.account_code into v_tenant, v_ancien
    from banque.comptes c where c.id = p_compte;
  if v_tenant is null then
    raise exception 'refus.introuvable.compte_bancaire' using errcode = '42501';
  end if;
  if not app.tient_les_livres(v_tenant) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  if v_nouveau = v_ancien then
    return;
  end if;
  if not app.compte_de_banque_du_plan(v_tenant, v_nouveau) then
    raise exception 'refus.banque.compte_hors_tresorerie' using errcode = '22023';
  end if;
  -- Une ligne ne s'écrit pas pendant que son compte change de numéro.
  perform 1 from banque.releve_lignes l where l.compte_id = p_compte for update;
  if exists (select 1 from banque.lettrages g join banque.releve_lignes l on l.id = g.ligne_id
              where l.compte_id = p_compte)
     or exists (select 1 from capture.paiements p where p.compte_bancaire_id = p_compte) then
    raise exception 'refus.banque.compte_deja_utilise' using errcode = 'check_violation';
  end if;
  update banque.comptes set account_code = v_nouveau where id = p_compte;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, auth.uid(), 'banque.compte_corrige', 'banque', 'comptes', p_compte,
          jsonb_build_object('de', v_ancien, 'vers', v_nouveau));
end
$function$;
comment on function public.banque_compte_corriger(uuid, text) is
  'Corrige le compte comptable d''un compte bancaire dont aucune ligne n''a encore porté d''écriture.';
grant update (account_code, updated_at) on table banque.comptes to portier;
alter function public.banque_compte_corriger(uuid, text) owner to portier;
revoke all on function public.banque_compte_corriger(uuid, text) from public, anon;
grant execute on function public.banque_compte_corriger(uuid, text) to authenticated;

commit;
