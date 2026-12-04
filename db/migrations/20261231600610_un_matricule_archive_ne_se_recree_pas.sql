-- Le matricule d'une société archivée ne recrée pas la société (recette famille F,
-- 3 décembre 2026, F-04).
--
-- CE QUI ÉTAIT FAUX. `identity.un_matricule_une_societe` ignorait les sociétés archivées :
-- « le matricule redevient libre ». Constaté : la Tour archive une société ; son dirigeant,
-- renvoyé à la création, la recrée sous le même matricule ; ou son cabinet l'ajoute comme
-- un client neuf (« Client ajouté »). Deux organisations portent alors le même matricule,
-- l'historique est coupé en deux, et la réactivation de l'original est refusée
-- (`refus.societe.matricule_existant`) tant que la copie vit.
--
-- CE QUE POSE CETTE MIGRATION.
--
--   1. `identity.un_matricule_une_societe` (corps repris de la base) : à la création d'une
--      organisation, ou quand son matricule change, un matricule que porte une société
--      ARCHIVÉE est refusé par `refus.societe.matricule_archive` (fr, en, ar) : une société
--      archivée le porte, elle se réactive par la Tour. Toutes les créations passent par ce
--      déclencheur (`create_organization`, `cabinet_ouvrir_dossier`, l'import de dossiers) :
--      la règle n'est écrite qu'une fois. La réactivation (seule `archived_at` change) n'est
--      pas visée : elle garde sa propre règle (une société active portant le matricule la
--      refuse).
--   2. `public.matricule_examiner` (corps repris de la base) : le matricule saisi au cabinet
--      se reconnaît « archivee » dès la frappe, avant tout clic.
--
-- Les doublons déjà en base ne sont pas touchés : le déclencheur ne juge que ce qui s'écrit.
--
-- REJEU (R11) : `create or replace`. Aucune donnée écrite.

begin;

create or replace function identity.un_matricule_une_societe()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.legal_id is null or new.archived_at is not null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('matricule:' || new.jurisdiction || ':' || upper(new.legal_id)));
  if exists (
    select 1 from identity.organizations o
     where o.jurisdiction = new.jurisdiction
       and upper(o.legal_id) = upper(new.legal_id)
       and o.archived_at is null
       and o.id <> new.id
  ) then
    raise exception 'refus.societe.matricule_existant'
      using errcode = '23505', hint = 'organisation.matricule_deja_pris';
  end if;
  if (tg_op = 'INSERT'
      or new.legal_id is distinct from old.legal_id
      or new.jurisdiction is distinct from old.jurisdiction)
     and exists (
       select 1 from identity.organizations o
        where o.jurisdiction = new.jurisdiction
          and upper(o.legal_id) = upper(new.legal_id)
          and o.archived_at is not null
          and o.id <> new.id
     ) then
    raise exception 'refus.societe.matricule_archive'
      using errcode = '23505', hint = 'organisation.matricule_archive';
  end if;
  return new;
end
$$;

create or replace function public.matricule_examiner(p_cabinet uuid, p_valeur text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_juridiction text;
  v_mf text := upper(nullif(btrim(coalesce(p_valeur, '')), ''));
  v_lettre record;
  v_societe uuid;
begin
  select o.jurisdiction into v_juridiction
    from identity.organizations o
   where o.id = p_cabinet and o.kind = 'cabinet' and o.archived_at is null;
  if v_juridiction is null or not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  if v_mf is null
     or public.identifiant_verifier(v_juridiction, 'matricule_fiscal', v_mf) is not null then
    return jsonb_build_object('complet', false);
  end if;

  select * into v_lettre from app.lettre_de_controle_du_matricule(v_juridiction, v_mf);
  select o.id into v_societe
    from identity.organizations o
   where o.kind = 'pme' and o.archived_at is null and upper(btrim(o.legal_id)) = v_mf
   order by o.created_at
   limit 1;

  return jsonb_build_object(
    'complet', true,
    'lettre', case when v_lettre.attendue is null then null
                   when v_lettre.attendue = v_lettre.lue then 'conforme'
                   else 'discordante' end,
    'societe', case
      when v_societe is null
           and exists (select 1 from identity.organizations o
                        where o.jurisdiction = v_juridiction and o.archived_at is not null
                          and upper(btrim(o.legal_id)) = v_mf) then 'archivee'
      when v_societe is null then 'nouvelle'
      when exists (select 1 from identity.engagements e
                    where e.cabinet_org_id = p_cabinet and e.pme_org_id = v_societe
                      and e.status in ('propose', 'actif')) then 'deja_cliente'
      else 'existante' end);
end
$$;

revoke all on function public.matricule_examiner(uuid, text) from public;
grant execute on function public.matricule_examiner(uuid, text) to authenticated;

commit;
