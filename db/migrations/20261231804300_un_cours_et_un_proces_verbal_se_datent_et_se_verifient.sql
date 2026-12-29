-- ======================================================================
--  Un cours de change se vérifie, un procès-verbal se date (29 décembre 2026).
--
--  - Le jour d'un cours et celui d'une réunion tiennent les bornes de `ref.bornes_de_saisie`.
--  - Un taux saisi se compare au dernier cours connu du même couple. Proche, il passe. Écarté, il
--    demande un motif et se retape. Hors de proportion, il se refuse : c'est une unité ou une
--    virgule. Sans cours récent pour comparer, il se retape.
--  - Les seuils sont dans `ref.garde_des_cours`. Aucun texte ne les fixe.
--
--  L'import officiel ne passe pas par cette porte. Les cours déjà saisis ne changent pas.
--
--  REJEU (R11) : aucune horloge n'écrit dans `ref`.
-- ======================================================================

begin;

create table ref.garde_des_cours (
  id                 uuid primary key default gen_random_uuid(),
  jours_de_recence   smallint not null check (jours_de_recence > 0),
  ecart_a_confirmer  numeric not null check (ecart_a_confirmer > 0),
  rapport_refuse     numeric not null check (rapport_refuse > 1),
  unite_max          integer not null check (unite_max::text ~ '^10*$'),
  source             text not null,
  statut             text not null default 'defaut_a_valider'
                       check (statut in ('defaut_a_valider', 'arrete')),
  valid_from         date not null unique,
  valid_to           date check (valid_to is null or valid_to > valid_from)
);
comment on table ref.garde_des_cours is
  'Quand un cours de change saisi se confirme ou se refuse, comparé au dernier cours connu.';
comment on column ref.garde_des_cours.jours_de_recence is
  'Un cours connu ne sert de repère que s''il a ce nombre de jours au plus.';
comment on column ref.garde_des_cours.ecart_a_confirmer is
  'Au-delà de cet écart relatif, un motif et une seconde frappe.';
comment on column ref.garde_des_cours.rapport_refuse is
  'Au-delà de ce rapport, ou en deçà de son inverse, le cours se refuse.';
comment on column ref.garde_des_cours.unite_max is 'La plus grande unité d''un cours : 1, 10, 100…';
alter table ref.garde_des_cours enable row level security;
alter table ref.garde_des_cours force row level security;
revoke all on table ref.garde_des_cours from public, anon;
grant select on table ref.garde_des_cours to authenticated;
create policy ref_garde_des_cours_sel on ref.garde_des_cours
  for select to authenticated using (true);
insert into ref.garde_des_cours
  (jours_de_recence, ecart_a_confirmer, rapport_refuse, unite_max, source, valid_from)
values (30, 0.10, 5, 1000, 'Garde-fou raisonné, sans texte', date '2026-01-01');

drop function public.cours_de_change_saisir(uuid, text, text, date, numeric, integer, text, text, uuid);
create function public.cours_de_change_saisir(
  p_org uuid, p_devise text, p_vers_devise text, p_date date, p_taux numeric, p_unite integer,
  p_source text, p_motif text default null, p_dossier uuid default null,
  p_taux_confirme numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id      uuid;
  v_jour    date;
  v_motif   text := nullif(btrim(coalesce(p_motif, '')), '');
  v_origine text;
  v_garde   ref.garde_des_cours%rowtype;
  v_repere  numeric;
  v_du      date;
  v_rapport numeric;
begin
  if auth.uid() is null or p_org is null or p_org not in (select app.member_orgs()) then
    raise exception 'refus.cours.supervision' using errcode = '42501';
  end if;
  if not (
       exists (select 1 from identity.engagements g
                where g.cabinet_org_id = p_org and app.engagement_en_vigueur(g.status, g.starts_on, g.ends_on)
                  and app.peut_superviser(g.pme_org_id))
       or (not app.livres_tenus_par_le_cabinet(p_org) and app.peut_superviser(p_org))) then
    raise exception 'refus.cours.supervision' using errcode = '42501';
  end if;
  if p_dossier is not null and not (
       app.peut_superviser(p_dossier)
       and (p_dossier = p_org
            or exists (select 1 from identity.engagements g
                        where g.cabinet_org_id = p_org and g.pme_org_id = p_dossier
                          and app.engagement_en_vigueur(g.status, g.starts_on, g.ends_on)))) then
    raise exception 'refus.cours.supervision' using errcode = '42501';
  end if;
  if p_dossier is not null and v_motif is null then
    raise exception 'refus.cours.derogation_sans_motif' using errcode = '22023';
  end if;

  -- Le jour de ce dossier se lit une fois le droit vérifié.
  v_jour := public.jour_du_dossier(coalesce(p_dossier, p_org));
  select * into v_garde from ref.garde_des_cours g
   where g.valid_from <= v_jour
     and (g.valid_to is null or g.valid_to > v_jour)
   order by g.valid_from desc limit 1;
  if not found then
    raise exception '%', app.refus_avec_valeurs(
      'refus.referentiel.incomplet', 'manque', 'ref.garde_des_cours') using errcode = '22023';
  end if;
  -- NaN se range après l'infini : la seconde comparaison écarte les deux.
  if p_taux is null or p_taux <= 0 or p_taux >= 'Infinity'::numeric
     or p_unite is null or p_unite <= 0 or p_unite > v_garde.unite_max
     or p_unite::text !~ '^10*$' or p_date is null then
    raise exception 'refus.cours.invalide' using errcode = '22023';
  end if;
  if p_devise = p_vers_devise
     or not exists (select 1 from ref.devises d where d.code = p_devise)
     or not exists (select 1 from ref.devises d where d.code = p_vers_devise)
     or not exists (select 1 from ref.sources_de_cours s where s.code = p_source) then
    raise exception 'refus.cours.invalide' using errcode = '22023';
  end if;
  perform app.date_saisie_bornee(coalesce(p_dossier, p_org), 'cours.date', p_date);
  if p_taux_confirme is not null and p_taux_confirme is distinct from p_taux then
    raise exception 'refus.cours.confirmation_differente' using errcode = '22023';
  end if;
  v_origine := case when p_dossier is not null then 'derogation_dossier'
                    when v_motif is not null then 'derogation_cabinet'
                    else 'saisie' end;

  -- Ce cours est déjà là : le même s'admet sans rien ajouter (un double clic), un autre sans motif
  -- se refuse à l'inscription. Il n'y a rien à comparer.
  if not exists (
       select 1 from parametrage.cours_de_change c
        where c.tenant_id = p_org and c.dossier_id is not distinct from p_dossier
          and c.origine = v_origine and c.devise = p_devise and c.vers_devise = p_vers_devise
          and c.date_du_cours = p_date and c.source = p_source
          and (v_motif is null or (c.taux = p_taux and c.unite = p_unite))) then
    -- Le repère : le dernier cours connu du couple, celui de l'exploitation d'abord. Le cours du
    -- même jour que cette saisie vient corriger n'en est pas un.
    select c.taux / c.unite * p_unite, c.date_du_cours into v_repere, v_du
      from parametrage.cours_de_change c
     where c.devise = p_devise and c.vers_devise = p_vers_devise
       and c.date_du_cours between p_date - v_garde.jours_de_recence and p_date
       and (c.tenant_id is null
            or (c.tenant_id = p_org and c.date_du_cours < p_date
                and (c.dossier_id is null or c.dossier_id = p_dossier)))
     order by c.date_du_cours desc, (c.tenant_id is null) desc, c.saisi_le desc, c.id desc
     limit 1;
    if v_repere is null then
      if p_taux_confirme is null then
        raise exception 'refus.cours.a_retaper' using errcode = '22023';
      end if;
    else
      v_rapport := p_taux / v_repere;
      if v_rapport > v_garde.rapport_refuse or v_rapport < 1 / v_garde.rapport_refuse then
        raise exception '%', app.refus_avec_valeurs('refus.cours.erreur_d_unite',
          'cours', trim_scale(round(v_repere, 6))::text, 'date', to_char(v_du, 'DD/MM/YYYY'))
          using errcode = '22023';
      end if;
      if abs(v_rapport - 1) > v_garde.ecart_a_confirmer
         and (v_motif is null or p_taux_confirme is null) then
        raise exception '%', app.refus_avec_valeurs('refus.cours.ecart_a_confirmer',
          'ecart', round(abs(v_rapport - 1) * 100)::text,
          'cours', trim_scale(round(v_repere, 6))::text, 'date', to_char(v_du, 'DD/MM/YYYY'))
          using errcode = '22023';
      end if;
    end if;
  end if;

  insert into parametrage.cours_de_change
    (tenant_id, dossier_id, origine, devise, vers_devise, date_du_cours, taux, unite, source,
     motif, saisi_par)
  values (p_org, p_dossier, v_origine, p_devise, p_vers_devise, p_date, p_taux, p_unite, p_source,
          v_motif, auth.uid())
  returning id into v_id;

  -- Identique au dernier de sa clé : rien de nouveau (un double clic).
  if v_id is null then
    select c.id into v_id from parametrage.cours_de_change c
     where c.tenant_id = p_org and c.dossier_id is not distinct from p_dossier
       and c.origine = v_origine and c.devise = p_devise and c.vers_devise = p_vers_devise
       and c.date_du_cours = p_date and c.source = p_source
     order by c.saisi_le desc, c.id desc
     limit 1;
    return v_id;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_org, auth.uid(), 'cours_de_change.saisi', 'parametrage', 'cours_de_change', v_id,
          jsonb_build_object('devise', p_devise, 'vers_devise', p_vers_devise,
                             'date', p_date, 'taux', p_taux, 'unite', p_unite,
                             'source', p_source, 'origine', v_origine, 'motif', v_motif,
                             'dossier', p_dossier, 'retape', p_taux_confirme is not null));
  return v_id;
end $$;
revoke all on function public.cours_de_change_saisir(uuid, text, text, date, numeric, integer, text,
  text, uuid, numeric) from public, anon;
grant execute on function public.cours_de_change_saisir(uuid, text, text, date, numeric, integer,
  text, text, uuid, numeric) to authenticated;

create or replace function public.pv_creer(
  p_cabinet uuid, p_client uuid, p_at date, p_titre text, p_participants text,
  p_ordre_du_jour text, p_decisions text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if nullif(btrim(p_titre), '') is null or p_at is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_client is not null
     and (p_client not in (select app.engaged_orgs())
          or not exists (select 1 from identity.engagements g
                          where g.pme_org_id = p_client and g.cabinet_org_id = p_cabinet
                            and g.status = 'actif')) then
    raise exception 'refus.introuvable.client' using errcode = '42501';
  end if;
  perform app.date_saisie_bornee(coalesce(p_client, p_cabinet), 'pv.reunion', p_at);
  insert into collab.pv_reunions (cabinet_tenant_id, client_tenant_id, at, titre, participants,
                                  ordre_du_jour, decisions, created_by)
  values (p_cabinet, p_client, p_at, p_titre, p_participants, p_ordre_du_jour, p_decisions,
          auth.uid())
  returning id into v_id;
  return v_id;
end
$$;

commit;
