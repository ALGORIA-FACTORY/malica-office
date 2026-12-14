-- Un compte fermé reste au plan, et se rouvre.
--
-- Constat (13 décembre 2026) : `compte_cabinet_fermer` effaçait la ligne du compte ouvert par le
-- cabinet. Les écritures qui le portaient perdaient leur libellé dans le journal, l'export et la
-- bibliothèque, et rien ne disait qu'il avait existé.
--
-- Règle du dirigeant (13 décembre 2026) : un compte qu'on ferme RESTE en base, marqué fermé ; il
-- n'est plus proposé dans les écritures, et on peut le rouvrir. Rien ne bloque une écriture qui
-- le porte déjà.
--
-- Ce que ce fichier pose :
--   1. `parametrage.accounts.ferme_le` / `ferme_par` : la fermeture, datée et signée.
--   2. `plan_comptable_v.ferme` : les lectures choisissent de montrer ou non un compte fermé.
--   3. `compte_cabinet_fermer` marque au lieu d'effacer ; `compte_cabinet_rouvrir` défait la
--      marque ; l'un et l'autre s'inscrivent au journal d'audit.
--   4. `compte_cabinet_ouvrir` dit qu'un code fermé se rouvre, au lieu d'un doublon brut.
--   5. Le portier perd l'effacement des comptes : plus aucune porte ne l'exerce.

begin;

-- --- 1. La fermeture ----------------------------------------------------------------------------

alter table parametrage.accounts
  add column ferme_le  timestamptz,
  add column ferme_par uuid,
  add constraint accounts_fermeture_signee check ((ferme_le is null) = (ferme_par is null));

comment on column parametrage.accounts.ferme_le is
  'Fermé : plus proposé dans les écritures, gardé pour celles qui le portent, rouvrable '
  '(décision du dirigeant, 13 décembre 2026). Nul : ouvert.';

-- --- 2. Le plan dit ce qui est fermé ------------------------------------------------------------

create or replace view public.plan_comptable_v
with (security_invoker = true) as
  select null::uuid as tenant_id,
         a.account_code,
         a.label,
         a.parent_code,
         a.account_class,
         a.normal_side,
         case when a.is_official then 'officiel'::text else 'extension'::text end as origine,
         a.is_official,
         a.source_ref,
         a.is_collective,
         a.requires_auxiliary,
         false as ferme
    from ref.accounts a
  union all
  select c.tenant_id,
         c.account_code,
         c.label,
         c.parent_code,
         c.account_class,
         c.normal_side,
         'cabinet'::text as origine,
         false as is_official,
         c.motif as source_ref,
         false as is_collective,
         false as requires_auxiliary,
         c.ferme_le is not null as ferme
    from parametrage.accounts c;

-- --- 3. Fermer, rouvrir -------------------------------------------------------------------------

create or replace function public.compte_cabinet_fermer(p_tenant uuid, p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update parametrage.accounts
     set ferme_le = now(), ferme_par = auth.uid()
   where tenant_id = p_tenant and account_code = p_code and ferme_le is null
  returning id into v_id;
  if v_id is null then
    raise exception 'compte introuvable ou non autorise' using errcode = '42501';
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_tenant, auth.uid(), 'compte.ferme', 'parametrage', 'accounts', v_id,
          jsonb_build_object('compte', p_code));
end
$$;

create or replace function public.compte_cabinet_rouvrir(p_tenant uuid, p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update parametrage.accounts
     set ferme_le = null, ferme_par = null
   where tenant_id = p_tenant and account_code = p_code and ferme_le is not null
  returning id into v_id;
  if v_id is null then
    raise exception 'compte introuvable ou non autorise' using errcode = '42501';
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_tenant, auth.uid(), 'compte.rouvert', 'parametrage', 'accounts', v_id,
          jsonb_build_object('compte', p_code));
end
$$;

-- --- 4. Ouvrir un code fermé : le rouvrir -------------------------------------------------------

create or replace function public.compte_cabinet_ouvrir(
  p_tenant uuid, p_code text, p_libelle text, p_parent text, p_sens_usuel text, p_motif text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if nullif(btrim(p_code), '') is null or nullif(btrim(p_libelle), '') is null
     or nullif(btrim(p_parent), '') is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if exists (select 1 from parametrage.accounts c
              where c.tenant_id = p_tenant and c.account_code = btrim(p_code)
                and c.ferme_le is not null) then
    raise exception '%', app.refus_avec_valeurs('refus.plan.compte_ferme', 'compte', btrim(p_code))
      using errcode = 'unique_violation';
  end if;
  insert into parametrage.accounts (tenant_id, account_code, label, parent_code, account_class,
                                    normal_side, motif)
  values (p_tenant, btrim(p_code), btrim(p_libelle), btrim(p_parent), '', p_sens_usuel, p_motif)
  returning id into v_id;
  return v_id;
end
$$;

-- --- 5. Les droits du portier -------------------------------------------------------------------

alter function public.compte_cabinet_fermer(uuid, text) owner to portier;
alter function public.compte_cabinet_rouvrir(uuid, text) owner to portier;
alter function public.compte_cabinet_ouvrir(uuid, text, text, text, text, text) owner to portier;
revoke all on function public.compte_cabinet_rouvrir(uuid, text) from public, anon;
grant execute on function public.compte_cabinet_rouvrir(uuid, text) to authenticated;

revoke delete on table parametrage.accounts from portier;
grant update (ferme_le, ferme_par) on table parametrage.accounts to portier;

commit;
