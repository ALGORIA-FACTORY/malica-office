-- Le plafond des vérifications de matricules vaut pour la personne comme pour son cabinet.
--
-- Une vérification compte à la fois pour le cabinet et pour la personne qui la fait, et le premier des
-- deux comptes au plafond refuse. Le plafond est celui du cabinet pour qui elle travaille : la tour qui
-- le relève le relève aussi pour elle.
--
-- Une personne ouvre un nombre limité de cabinets en vingt-quatre heures. Ce nombre est un réglage de la
-- plateforme, avec les autres plafonds.
--
-- REJEU (R11) : la décision ajoutée se date d'après la précédente, sans horloge.

begin;

alter table plateforme.reglages_verification_matricules
  add column cabinets_par_jour integer check (cabinets_par_jour > 0),
  add constraint reglages_verification_matricules_cabinets_du_defaut
    check (tenant_id is null or cabinets_par_jour is null);
comment on column plateforme.reglages_verification_matricules.cabinets_par_jour is
  'Combien de cabinets une personne ouvre en vingt-quatre heures. Porté par le défaut de la plateforme.';

insert into plateforme.reglages_verification_matricules
  (tenant_id, par_jour, decouvertes_par_jour, reste_annonce, conservation_jours, cabinets_par_jour,
   motif, decide_par, decide_le)
select null, r.par_jour, r.decouvertes_par_jour, r.reste_annonce, r.conservation_jours, 5,
       'Livraison : cinq cabinets par personne en vingt-quatre heures. Les autres plafonds restent.',
       r.decide_par, r.decide_le + interval '1 millisecond'
  from plateforme.reglages_verification_matricules r
 where r.tenant_id is null
 order by r.decide_le desc, r.rang desc
 limit 1;

CREATE OR REPLACE FUNCTION app.compter_les_matricules(p_cabinet uuid, p_matricules text[], p_personne uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- Chaque vérification compte pour la personne, et pour le cabinet quand il y en a un.
  v_personne uuid := coalesce(p_personne, auth.uid());
  v_plafonds record;
  v_compte   record;
  v_total       integer;
  v_decouvertes integer;
  v_nouveaux    integer;
begin
  select * into strict v_plafonds from app.plafonds_de_verification(p_cabinet);
  for v_compte in
    select p_cabinet as cabinet, null::uuid as personne,
           (now() at time zone app.fuseau_du_cabinet(p_cabinet))::date as jour
     where p_cabinet is not null
    union all
    select null, v_personne, plateforme.jour_de_la_plateforme()
     where v_personne is not null
  loop
    perform pg_advisory_xact_lock(
      hashtextextended('verification_de_matricules:' || coalesce(v_compte.cabinet, v_compte.personne)
                       || ':' || v_compte.jour, 0));

    insert into plateforme.matricules_verifies as v (tenant_id, personne_id, jour, empreinte, decouverte)
    select v_compte.cabinet, v_compte.personne, v_compte.jour,
           extensions.hmac(convert_to(m.mf, 'UTF8'), c.cle, 'sha256'),
           exists (select 1 from identity.organizations o
                    where o.id is distinct from p_cabinet and upper(btrim(o.legal_id)) = m.mf)
      from (select distinct u.mf from unnest(p_matricules) as u(mf)) m
     cross join plateforme.cle_des_empreintes c
     where not exists (select 1
                         from identity.organizations o
                         join identity.engagements e on e.pme_org_id = o.id
                        where upper(btrim(o.legal_id)) = m.mf and o.archived_at is null
                          and e.cabinet_org_id = p_cabinet and e.status in ('propose', 'actif'))
       and not exists (select 1
                         from identity.organizations o
                         join identity.memberships a on a.tenant_id = o.id
                        where upper(btrim(o.legal_id)) = m.mf and o.archived_at is null
                          and a.user_id = v_compte.personne)
        on conflict (tenant_id, personne_id, jour, empreinte) do update set decouverte = true
     where excluded.decouverte and not v.decouverte;
    get diagnostics v_nouveaux = row_count;
    continue when v_nouveaux = 0;

    select count(*), count(*) filter (where v.decouverte) into v_total, v_decouvertes
      from plateforme.matricules_verifies v
     where v.tenant_id is not distinct from v_compte.cabinet
       and v.personne_id is not distinct from v_compte.personne and v.jour = v_compte.jour;
    if v_decouvertes > v_plafonds.decouvertes_par_jour then
      raise exception 'refus.verification.plafond_du_jour'
        using errcode = '22023', detail = 'decouvertes', hint = coalesce(p_cabinet::text, '');
    end if;
    if v_total > v_plafonds.par_jour then
      raise exception 'refus.verification.plafond_du_jour'
        using errcode = '22023', detail = 'par_jour', hint = coalesce(p_cabinet::text, '');
    end if;
  end loop;
end
$function$;

CREATE OR REPLACE FUNCTION public.verifications_restantes(p_cabinet uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plafonds record;
  v_reste    integer;
begin
  if not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  select * into strict v_plafonds from app.plafonds_de_verification(p_cabinet);
  -- Le plus entamé des deux comptes : celui du cabinet, et celui de la personne.
  select v_plafonds.par_jour - greatest(
           (select count(*) from plateforme.matricules_verifies v
             where v.tenant_id = p_cabinet
               and v.jour = (now() at time zone app.fuseau_du_cabinet(p_cabinet))::date),
           (select count(*) from plateforme.matricules_verifies v
             where v.personne_id = auth.uid() and v.jour = plateforme.jour_de_la_plateforme()))
    into v_reste;
  return case when v_reste <= v_plafonds.reste_annonce then greatest(v_reste, 0) end;
end
$function$;

CREATE OR REPLACE FUNCTION plateforme.verification_matricules_regler(p_tenant uuid, p_par_jour integer, p_decouvertes integer, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_avant jsonb;
  v_apres jsonb;
  v_id    uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_motif is null or length(btrim(p_motif)) = 0
     or (p_par_jour is null) <> (p_decouvertes is null)
     or (p_tenant is null and p_par_jour is null) then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_par_jour <= 0 or p_decouvertes <= 0 then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  if p_tenant is not null
     and not exists (select 1 from identity.organizations o
                      where o.id = p_tenant and o.kind = 'cabinet') then
    raise exception 'refus.introuvable.organisation' using errcode = 'P0002';
  end if;
  v_avant := to_jsonb(p) from app.plafonds_de_verification(p_tenant) p;
  insert into plateforme.reglages_verification_matricules
    (tenant_id, par_jour, decouvertes_par_jour, reste_annonce, conservation_jours,
     cabinets_par_jour,
     motif, decide_par, decide_le)
  select p_tenant, p_par_jour, p_decouvertes,
         case when p_tenant is null then d.reste_annonce end,
         case when p_tenant is null then d.conservation_jours end,
         case when p_tenant is null then d.cabinets_par_jour end,
         btrim(p_motif), auth.uid(),
         greatest(now(), (select max(r.decide_le) + interval '1 millisecond'
                            from plateforme.reglages_verification_matricules r
                           where r.tenant_id is not distinct from p_tenant))
    from (select r.reste_annonce, r.conservation_jours, r.cabinets_par_jour
            from plateforme.reglages_verification_matricules r
           where r.tenant_id is null
           order by r.decide_le desc, r.rang desc limit 1) d
  returning id into v_id;
  v_apres := to_jsonb(p) from app.plafonds_de_verification(p_tenant) p;
  -- L'audit est celui d'une organisation ; le défaut a pour trace la table elle-même (ajout seul).
  if p_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (p_tenant, auth.uid(), 'verification.plafonds_regles', 'plateforme',
            'reglages_verification_matricules', v_id,
            jsonb_build_object('avant', v_avant, 'apres', v_apres, 'motif', btrim(p_motif)));
  end if;
  return v_apres;
end
$function$;

/* Un cabinet de plus en vingt-quatre heures, dans la limite réglée. Archivé, il compte encore. */
create function identity.un_cabinet_de_plus_se_compte()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('cabinets_ouverts:' || new.created_by, 0));
  if (select count(*) from identity.organizations o
       where o.kind = 'cabinet' and o.created_by = new.created_by
         and o.created_at > now() - interval '24 hours')
     >= (select r.cabinets_par_jour from plateforme.reglages_verification_matricules r
          where r.tenant_id is null order by r.decide_le desc, r.rang desc limit 1) then
    raise exception 'refus.organisation.cabinets_du_jour' using errcode = '22023';
  end if;
  return new;
end
$function$;
revoke all on function identity.un_cabinet_de_plus_se_compte() from public, anon, authenticated;
create trigger un_cabinet_de_plus_se_compte before insert on identity.organizations
  for each row when (new.kind = 'cabinet' and new.created_by is not null)
  execute function identity.un_cabinet_de_plus_se_compte();

commit;
