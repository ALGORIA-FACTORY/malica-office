-- Les questions à Malica se comptent (décision du dirigeant, 31 décembre 2026).
--
-- POURQUOI. Chaque réponse de Malica coûte un appel de modèle, et rien ne la bornait par offre.
--
-- CE QUI CHANGE.
--   * `plateforme.reglages_questions` : les nombres de questions par offre, pendant l'essai et pour une
--     comptabilité, et les lots vendus. Daté, motivé, en ajout seul ; la dernière décision vaut aussitôt.
--   * `facturation.questions_donnees` : ce que la tour donne, à une société ou à une comptabilité, une
--     fois ou chaque mois jusqu'à l'arrêt.
--   * `facturation.questions` et `facturation.questions_closes` : le registre. Une question se réserve
--     avant l'appel payant et se clôt après lui ; une panne la rend, une coupure aussi, d'elle-même.
--   * `facturation.recharges.nature` : un lot de questions est une recharge comme une autre (même achat,
--     même paiement, même facture), qui ne se confond jamais avec des lectures.
--
-- QUI PAIE LA QUESTION. Un membre de la société : la licence de la société. Une comptabilité, pour
-- elle-même ou pour un client : la comptabilité. La plateforme : personne, l'usage se mesure seulement.
--
-- L'ORDRE. Les questions incluses, puis ce qui est donné chaque mois, ce qui est donné une fois, puis les
-- lots, du plus ancien au plus récent.
--
-- REJEU (R11) : la décision initiale est datée d'un littéral.

begin;

-- ------------------------------------------------------------------ 1. les réglages de la tour

create table plateforme.reglages_questions (
  id            uuid primary key default gen_random_uuid(),
  par_offre     jsonb not null check (jsonb_typeof(par_offre) = 'object'),
  essai         integer not null check (essai >= 0),
  comptabilite  integer not null check (comptabilite >= 0),
  lots          jsonb not null check (jsonb_typeof(lots) = 'array'),
  -- Le coût mesuré d'une question, tant que le mois n'en compte pas assez pour en faire une moyenne.
  cout_repere   app.cout_modele_t not null check (cout_repere > 0),
  motif         text not null check (length(btrim(motif)) > 0),
  decide_par    uuid,
  decide_le     timestamptz not null default now(),
  rang          bigint generated always as identity
);
comment on table plateforme.reglages_questions is
  'Les questions à Malica : le nombre par offre et par mois, pendant l''essai (en tout) et par comptabilité '
  '(par mois), et les lots vendus. La dernière décision vaut ; rien ne se réécrit.';
create index reglages_questions_vigueur_idx on plateforme.reglages_questions (decide_le desc, rang desc);
alter table plateforme.reglages_questions enable row level security;
alter table plateforme.reglages_questions force row level security;
revoke all on table plateforme.reglages_questions from public, anon, authenticated;
grant select on table plateforme.reglages_questions to authenticated;
create policy reglages_questions_lire on plateforme.reglages_questions
  for select to authenticated using ((select app.is_platform()));
create trigger reglages_questions_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_questions
  for each row execute function app.deny_mutation();

insert into plateforme.reglages_questions
  (par_offre, essai, comptabilite, lots, cout_repere, motif, decide_par, decide_le)
values
  ('{"basic": 0, "solo": 5, "team": 10, "premium": 15}', 3, 0,
   '[{"questions": 5, "prix_ht": "12.000"}, {"questions": 10, "prix_ht": "20.000"},
     {"questions": 25, "prix_ht": "45.000"}, {"questions": 50, "prix_ht": "80.000"}]',
   0.18,
   'Décision du dirigeant, 31 décembre 2026 : les questions incluses dans chaque offre, trois pour '
   'découvrir pendant l''essai, aucune pour les comptabilités, et quatre lots.',
   null, timestamptz '2026-12-31 16:41:47+00');

create function plateforme.questions_en_vigueur()
returns plateforme.reglages_questions
language sql stable security definer set search_path = ''
as $$
  select r.* from plateforme.reglages_questions r order by r.decide_le desc, r.rang desc limit 1
$$;
revoke all on function plateforme.questions_en_vigueur() from public, anon, authenticated;

-- ------------------------------------------------------------------ 2. ce que la tour donne

create table facturation.questions_donnees (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references identity.organizations (id) on delete restrict,
  licence_id  uuid references facturation.licences (id) on delete restrict,
  cabinet_id  uuid references identity.organizations (id) on delete restrict,
  nombre      integer not null check (nombre > 0),
  chaque_mois boolean not null,
  motif       text not null check (length(btrim(motif)) > 0),
  donne_par   uuid not null,
  donne_le    timestamptz not null default now(),
  constraint questions_donnees_un_beneficiaire check ((licence_id is null) <> (cabinet_id is null))
);
comment on table facturation.questions_donnees is
  'Les questions que la tour donne à une société (sa licence) ou à une comptabilité, une fois ou chaque '
  'mois jusqu''à l''arrêt. Rien ne se réécrit.';
create index questions_donnees_licence_idx on facturation.questions_donnees (licence_id);
create index questions_donnees_cabinet_idx on facturation.questions_donnees (cabinet_id);
create index questions_donnees_tenant_idx on facturation.questions_donnees (tenant_id);

create table facturation.questions_donnees_arretees (
  don_id     uuid primary key references facturation.questions_donnees (id) on delete restrict,
  motif      text not null check (length(btrim(motif)) > 0),
  arrete_par uuid not null,
  arrete_le  timestamptz not null default now()
);

-- ------------------------------------------------------------------ 3. le registre

create table facturation.questions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references identity.organizations (id) on delete restrict,
  licence_id  uuid references facturation.licences (id) on delete restrict,
  cabinet_id  uuid references identity.organizations (id) on delete restrict,
  personne    uuid not null,
  periode     date not null,
  origine     text not null
    check (origine in ('offre', 'essai', 'comptabilite', 'don', 'recharge', 'plateforme')),
  don_id      uuid references facturation.questions_donnees (id) on delete restrict,
  recharge_id uuid references facturation.recharges (id) on delete restrict,
  posee_le    timestamptz not null default clock_timestamp(),
  constraint questions_un_payeur check (
    case when origine = 'plateforme' then licence_id is null and cabinet_id is null
         else (licence_id is null) <> (cabinet_id is null) end),
  constraint questions_leur_source check (
    (origine = 'don') = (don_id is not null) and (origine = 'recharge') = (recharge_id is not null))
);
comment on table facturation.questions is
  'Une question posée à Malica, réservée avant l''appel payant : qui la paie, et sur quoi. Jamais son texte.';
create index questions_licence_idx on facturation.questions (licence_id, periode);
create index questions_cabinet_idx on facturation.questions (cabinet_id, periode);
create index questions_don_idx on facturation.questions (don_id) where don_id is not null;
create index questions_recharge_idx on facturation.questions (recharge_id) where recharge_id is not null;
create index questions_personne_idx on facturation.questions (personne, posee_le desc);
create index questions_periode_idx on facturation.questions (periode);
create index questions_tenant_idx on facturation.questions (tenant_id);

create table facturation.questions_closes (
  question_id uuid primary key references facturation.questions (id) on delete restrict,
  issue       text not null check (issue in ('repondue', 'rendue', 'precision')),
  close_le    timestamptz not null default clock_timestamp()
);
comment on table facturation.questions_closes is
  'La fin d''une question : répondue (elle compte), rendue (panne, elle ne compte pas) ou précision '
  '(Malica a demandé un détail au lieu de répondre, elle ne compte pas).';

do $tables$
declare
  v_table text;
begin
  foreach v_table in array array['questions_donnees', 'questions_donnees_arretees', 'questions', 'questions_closes']
  loop
    execute format('alter table facturation.%I enable row level security', v_table);
    execute format('alter table facturation.%I force row level security', v_table);
    execute format('revoke all on table facturation.%I from public, anon, authenticated', v_table);
    execute format('create trigger %I before update or delete on facturation.%I '
                   'for each row execute function app.deny_mutation()', v_table || '_ne_se_reecrivent_pas', v_table);
  end loop;
end
$tables$;
grant select on table facturation.questions, facturation.questions_closes,
                      facturation.questions_donnees, facturation.questions_donnees_arretees to authenticated;
create policy questions_lire on facturation.questions for select to authenticated using (
  (select app.is_platform()) or personne = (select auth.uid())
  or licence_id in (select l.id from facturation.licences l where l.titulaire = (select auth.uid())));
create policy questions_closes_lire on facturation.questions_closes for select to authenticated using (
  question_id in (select q.id from facturation.questions q));
create policy questions_donnees_lire on facturation.questions_donnees for select to authenticated
  using ((select app.is_platform()));
create policy questions_donnees_arretees_lire on facturation.questions_donnees_arretees for select to authenticated
  using ((select app.is_platform()));

/* Une question et un don s'imputent à la licence de leur société, jamais à celle d'une autre. */
create function facturation.les_questions_suivent_leur_dossier()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.licence_id is not null and new.licence_id is distinct from facturation.licence_de(new.tenant_id) then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function facturation.les_questions_suivent_leur_dossier() from public, anon, authenticated;
create trigger les_questions_suivent_leur_dossier before insert on facturation.questions
  for each row execute function facturation.les_questions_suivent_leur_dossier();
create trigger les_questions_suivent_leur_dossier before insert on facturation.questions_donnees
  for each row execute function facturation.les_questions_suivent_leur_dossier();

-- Le relecteur de nuit ne pose, ne donne et ne lit aucune question.
create trigger service_hors_perimetre before insert or update or delete on facturation.questions
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on facturation.questions as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger service_hors_perimetre before insert or update or delete on facturation.questions_donnees
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on facturation.questions_donnees as restrictive
  for select to authenticated using ((select app.service()) is null);

/*
 * Les questions qui comptent. Une question sans fin compte le temps d'une réponse : au-delà, le serveur
 * s'est arrêté en chemin et elle se rend d'elle-même.
 */
create view facturation.questions_comptees_v with (security_invoker = true) as
  select q.*
    from facturation.questions q
    left join facturation.questions_closes c on c.question_id = q.id
   where coalesce(c.issue = 'repondue', q.posee_le > now() - interval '15 minutes');
grant select on facturation.questions_comptees_v to authenticated;

-- ------------------------------------------------------------------ 4. les lots, des recharges

alter table facturation.recharges
  add column nature text not null default 'lectures'
    constraint recharges_nature_check check (nature in ('lectures', 'questions'));
comment on column facturation.recharges.nature is
  'Ce que la recharge ajoute, au nombre de la colonne `lectures` : des lectures, ou des questions à Malica.';

create view facturation.recharges_toutes_v with (security_invoker = true) as
  select r.id as recharge_id, r.licence_id, r.recharge_code, r.lectures, r.prix_ht, r.achetee_le,
         nullif(r.expire_le, 'infinity'::date) as expire_le, r.origine,
         (r.lectures - coalesce(u.n, 0))::integer as restantes,
         not ech.expiree and per.permises and pay.payee and not av.annulee as utilisable,
         not ech.expiree and not per.permises and not av.annulee as gelee,
         ech.expiree, pay.payee, rt.recharge_id is not null as retiree, av.annulee, r.nature
    from facturation.recharges r
    left join facturation.recharges_retirees rt on rt.recharge_id = r.id
    left join lateral (
      select case r.nature
               when 'questions' then (select count(*) from facturation.questions_comptees_v q where q.recharge_id = r.id)
               else (select count(*) from facturation.lectures l where l.recharge_id = r.id)
             end as n) u on true
    left join lateral (
      select r.expire_le < current_date
             and (ref.recharge_a(r.recharge_code, current_date)).validite_mois is not null as expiree) ech on true
    left join lateral (
      select exists (select 1 from facturation.facture_recharges fr
                       join facturation.factures f on f.id = fr.facture_id
                      where fr.recharge_id = r.id and not facturation.facture_vivante(f.id)) as annulee) av on true
    left join lateral (
      select rt.recharge_id is null and (
               r.prix_ht::numeric <= 0
               or exists (select 1 from facturation.paiements_en_ligne p
                            join facturation.paiement_evenements e on e.paiement_id = p.id and e.etat = 'paye'
                            join facturation.prestataires_paiement pp on pp.code = e.prestataire and pp.fait_entrer_argent
                           where p.recharge_id = r.id)
               or exists (select 1 from facturation.paiements_en_ligne p
                            join facturation.reglement_membres m on m.membre_id = p.id
                            join facturation.reglements_regles g on g.reglement_id = m.reglement_id
                           where p.recharge_id = r.id)
               or (not exists (select 1 from facturation.paiements_en_ligne p where p.recharge_id = r.id)
                   and exists (select 1 from facturation.facture_recharges fr
                                 join facturation.encours_v ev on ev.facture_id = fr.facture_id
                                where fr.recharge_id = r.id and ev.etat = 'payee'))) as payee) pay on true
    left join facturation.forfait_courant_v h on h.licence_id = r.licence_id
    left join lateral ref.offre_a(h.offre_code, h.offre_depuis) o on true
    left join lateral (
      -- Des questions payées restent à la société, quelle que soit son offre.
      select r.nature = 'questions' or coalesce(o.recharges_permises, false)
             or exists (select 1 from facturation.periodes_offertes_v g
                         cross join lateral ref.offre_a(g.offre_code, g.du) og
                         where g.licence_id = r.licence_id and g.capacite and og.recharges_permises
                           and g.du <= (select plateforme.jour_de_la_plateforme())
                           and g.fin > (select plateforme.jour_de_la_plateforme())) as permises) per on true;
comment on view facturation.recharges_toutes_v is
  'Toutes les recharges, lectures et questions : ce qu''il en reste, et si elles servent.';
grant select on facturation.recharges_toutes_v to authenticated;

/* Les recharges de LECTURES : tout ce qui compte des lectures ne voit qu'elles. */
create or replace view facturation.recharges_v with (security_invoker = true) as
  select r.recharge_id, r.licence_id, r.recharge_code, r.lectures, r.prix_ht, r.achetee_le, r.expire_le,
         r.origine, r.restantes, r.utilisable, r.gelee, r.expiree, r.payee, r.retiree, r.annulee
    from facturation.recharges_toutes_v r
   where r.nature = 'lectures';

create function facturation.libelle_de_recharge(p_lectures integer, p_origine text, p_le date, p_nature text)
returns text
language sql immutable set search_path = ''
as $$
  select case p_nature when 'questions' then 'Recharge ' || p_lectures || ' questions à Malica'
                       else 'Recharge ' || p_lectures || ' lectures' end
         || case when p_origine = 'automatique' then ' (automatique)' else '' end
         || ' — ' || to_char(p_le, 'DD/MM/YYYY')
$$;
revoke all on function facturation.libelle_de_recharge(integer, text, date, text) from public, anon, authenticated;

/*
 * Chaque porte est recréée depuis sa définition en vigueur : seul le libellé (ou la vue lue) change.
 */
do $portes$
declare
  v_porte text;
  v_avant text;
  v_apres text;
  v_corps text;
begin
  for v_porte, v_avant, v_apres in values
    ('public.paiement_recharge_preparer',
     'r.lectures, r.origine, r.achetee_le)', 'r.lectures, r.origine, r.achetee_le, r.nature)'),
    ('facturation.facture_des_recharges',
     'r.lectures, r.origine, r.achetee_le)', 'r.lectures, r.origine, r.achetee_le, r.nature)'),
    ('facturation.reglement_paye_produire',
     'rc.origine, rc.achetee_le, pm', 'rc.origine, rc.achetee_le, rc.nature, pm'),
    ('facturation.reglement_paye_produire',
     'x.lectures, x.origine, x.achetee_le)', 'x.lectures, x.origine, x.achetee_le, x.nature)'),
    ('facturation.devis_de_periode',
     'x.achetee_le, x.origine from facturation.recharges x', 'x.achetee_le, x.origine, x.nature from facturation.recharges x'),
    ('facturation.devis_de_periode',
     'v_recharge.origine, v_recharge.achetee_le)', 'v_recharge.origine, v_recharge.achetee_le, v_recharge.nature)'),
    ('public.recharge_retirer',
     'facturation.recharges_v v', 'facturation.recharges_toutes_v v'),
    ('facturation.detail_du_paiement',
     '''lectures'', r.lectures,', '''lectures'', r.lectures, ''unite'', r.nature,')
  loop
    v_corps := pg_get_functiondef(v_porte::regproc);
    if (length(v_corps) - length(replace(v_corps, v_avant, ''))) <> length(v_avant) then
      raise exception 'passage introuvable dans %', v_porte;
    end if;
    execute replace(v_corps, v_avant, v_apres);
  end loop;

  -- L'avis de la facture : dès qu'elle porte des questions, il ne parle plus de lectures.
  v_corps := pg_get_functiondef('facturation.avertir_de_la_facture'::regproc);
  v_avant := '''facture.recharge.pme'',';
  v_apres := 'case when exists (select 1 from facturation.facture_recharges fr
                               join facturation.recharges r on r.id = fr.recharge_id
                              where fr.facture_id = f.id and r.nature = ''questions'')
           then ''facture.questions.pme'' else ''facture.recharge.pme'' end,';
  if (length(v_corps) - length(replace(v_corps, v_avant, ''))) <> length(v_avant) then
    raise exception 'passage introuvable dans facturation.avertir_de_la_facture';
  end if;
  execute replace(v_corps, v_avant, v_apres);
end
$portes$;
drop function facturation.libelle_de_recharge(integer, text, date);

insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route,
                            effective_from, ton) values
  ('facture.questions.pme', 'app', 'fr', null, 'Questions à Malica réglées : facture {{numero}}',
   '{{ttc}} {{devise}} TTC, réglés en ligne.', null, null, date '2026-12-31', 'succes'),
  ('facture.questions.pme', 'app', 'en', null, 'Questions to Malica paid: invoice {{numero}}',
   '{{ttc}} {{devise}} incl. VAT, paid online.', null, null, date '2026-12-31', 'succes'),
  ('facture.questions.pme', 'app', 'ar', null, 'أسئلة ماليكا مدفوعة: الفاتورة {{numero}}',
   '{{ttc}} {{devise}} باعتبار كل الأداءات، دُفعت عبر الإنترنت.', null, null, date '2026-12-31', 'succes'),
  ('facture.questions.pme', 'email', 'fr', 'Malica Office — facture {{numero}} réglée',
   'Vos questions à Malica sont réglées',
   'Votre achat : {{ttc}} {{devise}} TTC, réglés en ligne. Vos questions sont à vous, sans date limite. '
   'Rien ne reste à payer. Référence du paiement : {{reference}}. La facture {{numero}} se télécharge en '
   'PDF dans vos réglages, rubrique Abonnement.',
   'Télécharger la facture', '/pme/abonnement', date '2026-12-31', 'succes'),
  ('facture.questions.pme', 'email', 'en', 'Malica Office — invoice {{numero}} paid',
   'Your questions to Malica are paid',
   'Your purchase: {{ttc}} {{devise}} incl. VAT, paid online. Your questions are yours, with no end date. '
   'Nothing is left to pay. Payment reference: {{reference}}. Invoice {{numero}} can be downloaded as a PDF '
   'from your settings, under Subscription.',
   'Download the invoice', '/pme/abonnement', date '2026-12-31', 'succes'),
  ('facture.questions.pme', 'email', 'ar', 'Malica Office — الفاتورة {{numero}} مدفوعة',
   'أسئلتكم إلى ماليكا مدفوعة',
   'شراؤكم: {{ttc}} {{devise}} باعتبار كل الأداءات، دُفعت عبر الإنترنت. الأسئلة لكم دون أجل. لم يبقَ شيء '
   'للدفع. مرجع الدفع: {{reference}}. تُنزَّل الفاتورة {{numero}} بصيغة PDF من إعداداتكم، قسم الاشتراك.',
   'تنزيل الفاتورة', '/pme/abonnement', date '2026-12-31', 'succes');
insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('facture.questions.pme', 'email', 'facture.questions.pme', date '2026-12-31');
insert into notif.codes_transactionnels (code, categorie)
  select 'facture.questions.pme', c.categorie from notif.codes_transactionnels c where c.code = 'facture.recharge.pme';
insert into notif.cartes_courriel (code, rang, genre, libelle_cle, valeur_cle)
  select 'facture.questions.pme', c.rang, c.genre, c.libelle_cle, c.valeur_cle
    from notif.cartes_courriel c where c.code = 'facture.recharge.pme';

-- ------------------------------------------------------------------ 5. le solde

/* Qui paie la question posée sur ce dossier, pour la personne de la session. Aucune ligne : elle n'y a pas droit. */
create function facturation.payeur_de_la_question(p_tenant uuid)
returns table (genre text, licence_id uuid, cabinet_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_cabinet boolean;
  v_id      uuid;
begin
  select o.kind = 'cabinet' into v_cabinet from identity.organizations o where o.id = p_tenant;
  if auth.uid() is null or v_cabinet is null then
    return;
  end if;
  if p_tenant in (select app.member_orgs()) then
    if v_cabinet then
      return query select 'comptabilite'::text, null::uuid, p_tenant;
    else
      return query select 'societe'::text, facturation.licence_de(p_tenant), null::uuid;
    end if;
    return;
  end if;
  if p_tenant in (select app.engaged_orgs()) then
    select e.cabinet_org_id into v_id
      from identity.engagements e
     where e.pme_org_id = p_tenant and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
       and e.cabinet_org_id in (select app.member_orgs())
     order by e.starts_on nulls last, e.id limit 1;
    if v_id is not null then
      return query select 'comptabilite'::text, null::uuid, v_id;
      return;
    end if;
  end if;
  if app.is_platform() then
    return query select 'plateforme'::text, null::uuid, null::uuid;
  end if;
end
$$;
revoke all on function facturation.payeur_de_la_question(uuid) from public, anon, authenticated;

/* Les questions qu'une licence reçoit ce mois : la meilleure de ses offres, la payée et celles qu'on lui donne. */
create function facturation.questions_de_l_offre(p_licence uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce(max((s.par_offre ->> x.offre)::integer), 0)
    from (select (plateforme.questions_en_vigueur()).par_offre as par_offre) s
    cross join lateral (
      select h.offre_code as offre from facturation.forfait_courant_v h
       where h.licence_id = p_licence and not facturation.essai_ouvert(p_licence)
      union all
      select g.offre_code from facturation.periodes_offertes_v g
       where g.licence_id = p_licence and g.capacite
         and g.du <= (select plateforme.jour_de_la_plateforme())
         and g.fin > (select plateforme.jour_de_la_plateforme())) x
$$;
revoke all on function facturation.questions_de_l_offre(uuid) from public, anon, authenticated;

/* D'où viennent les questions d'un payeur, dans l'ordre où elles se prennent, et ce qu'il en reste. */
create function facturation.sources_de_questions(p_licence uuid, p_cabinet uuid)
returns table (ordre integer, origine text, don_id uuid, recharge_id uuid, depuis timestamptz,
               nombre integer, utilisees integer, restantes integer)
language sql stable security definer set search_path = ''
as $$
  with mois as (select date_trunc('month', plateforme.jour_de_la_plateforme())::date as du),
  reglage as (select (r).essai, (r).comptabilite from (select plateforme.questions_en_vigueur() as r) x),
  incluses as (
    select 1 as ordre, 'comptabilite'::text as origine, g.comptabilite as nombre from reglage g where p_cabinet is not null
    union all
    select 1, 'essai', g.essai from reglage g
     where p_licence is not null and facturation.essai_ouvert(p_licence)
       and facturation.questions_de_l_offre(p_licence) = 0
    union all
    select 1, 'offre', facturation.questions_de_l_offre(p_licence)
     where p_licence is not null
       and not (facturation.essai_ouvert(p_licence) and facturation.questions_de_l_offre(p_licence) = 0)),
  sources as (
    select i.ordre, i.origine, null::uuid as don_id, null::uuid as recharge_id, null::timestamptz as depuis, i.nombre,
           (select count(*) from facturation.questions_comptees_v q
             where q.origine = i.origine
               and (q.licence_id = p_licence or q.cabinet_id = p_cabinet)
               -- L'essai se compte en tout, le reste au mois.
               and (i.origine = 'essai' or q.periode = (select m.du from mois m)))::integer as utilisees
      from incluses i
    union all
    select case when d.chaque_mois then 2 else 3 end, 'don', d.id, null, d.donne_le, d.nombre,
           (select count(*) from facturation.questions_comptees_v q
             where q.don_id = d.id
               and (not d.chaque_mois or q.periode = (select m.du from mois m)))::integer
      from facturation.questions_donnees d
     where (d.licence_id = p_licence or d.cabinet_id = p_cabinet)
       and not exists (select 1 from facturation.questions_donnees_arretees a where a.don_id = d.id)
    union all
    select 4, 'recharge', null, r.recharge_id, r.achetee_le::timestamptz, r.lectures, r.lectures - r.restantes
      from facturation.recharges_toutes_v r
     where r.licence_id = p_licence and r.nature = 'questions' and r.utilisable)
  select s.ordre, s.origine, s.don_id, s.recharge_id, s.depuis, s.nombre, s.utilisees,
         greatest(0, s.nombre - s.utilisees)
    from sources s
$$;
revoke all on function facturation.sources_de_questions(uuid, uuid) from public, anon, authenticated;

/* Le solde d'un payeur : ce qui reste, sur ce qu'il a eu ce mois (l'essai : en tout). */
create function facturation.solde_des_questions(p_licence uuid, p_cabinet uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with s as materialized (select * from facturation.sources_de_questions(p_licence, p_cabinet)),
  t as (
    select coalesce(sum(s.restantes), 0)::integer as restantes,
           coalesce(bool_or(s.origine = 'essai'), false) as essai,
           coalesce(max(s.nombre) filter (where s.origine = 'offre'), 0) as offre,
           coalesce(sum(s.nombre) filter (where s.origine in ('offre', 'comptabilite') or s.ordre = 2), 0)::integer
             as par_mois,
           coalesce(max(s.utilisees) filter (where s.origine = 'essai'), 0) as de_l_essai
      from s)
  select jsonb_build_object(
           'restantes', t.restantes,
           'sur', t.restantes + t.de_l_essai + (
             select count(*)::integer from facturation.questions_comptees_v q
              where (q.licence_id = p_licence or q.cabinet_id = p_cabinet) and (not t.essai or q.origine <> 'essai')
                and q.periode = date_trunc('month', plateforme.jour_de_la_plateforme())::date),
           'essai', t.essai,
           'parMois', t.par_mois,
           'reprise', case when t.par_mois > 0
                           then (date_trunc('month', plateforme.jour_de_la_plateforme()) + interval '1 month')::date end,
           'lots', p_licence is not null and not facturation.essai_ouvert(p_licence) and t.offre > 0
                   and jsonb_array_length((plateforme.questions_en_vigueur()).lots) > 0)
    from t
$$;
revoke all on function facturation.solde_des_questions(uuid, uuid) from public, anon, authenticated;

/* Le solde que l'écran montre. Aucun prix : l'application Android la lit aussi. */
create function public.questions_etat(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  p record;
begin
  select * into p from facturation.payeur_de_la_question(p_tenant);
  if p.genre is null then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  if p.genre = 'plateforme' then
    return jsonb_build_object('payeur', p.genre);
  end if;
  return facturation.solde_des_questions(p.licence_id, p.cabinet_id)
    || jsonb_build_object('payeur', p.genre, 'offres', case when p.genre = 'societe' then (
         select jsonb_agg(jsonb_build_object('libelle', o.libelle, 'questions', o.n) order by o.rang)
           from (select distinct on (x.code) x.libelle, x.rang,
                        (g.par_offre ->> x.code)::integer as n
                   from ref.offres x, (select (plateforme.questions_en_vigueur()).par_offre) g
                  where x.effective_from <= plateforme.jour_de_la_plateforme()
                  order by x.code, x.effective_from desc) o
          where o.n > 0) end);
end
$$;
revoke all on function public.questions_etat(uuid) from public, anon;
grant execute on function public.questions_etat(uuid) to authenticated;

-- ------------------------------------------------------------------ 6. réserver et clore

create function public.question_reserver(p_tenant uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  p       record;
  s       record;
  v_id    uuid;
  v_solde jsonb;
begin
  perform app.exiger_le_serveur();
  select * into p from facturation.payeur_de_la_question(p_tenant);
  if p.genre is null then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;

  if p.genre <> 'plateforme' then
    -- Deux questions simultanées ne prennent pas la même dernière : elles passent l'une après l'autre.
    perform pg_advisory_xact_lock(
      hashtextextended('facturation.questions:' || coalesce(p.licence_id, p.cabinet_id, p_tenant)::text, 0));
    if p.genre = 'societe' and not exists (
         select 1 from facturation.licences l where l.id = p.licence_id and l.statut = 'active') then
      raise exception 'refus.questions.licence_fermee' using errcode = 'check_violation';
    end if;
    select * into s from facturation.sources_de_questions(p.licence_id, p.cabinet_id) x
     where x.restantes > 0
     order by x.ordre, x.depuis nulls first, x.don_id, x.recharge_id limit 1;
    if s.origine is null then
      v_solde := facturation.solde_des_questions(p.licence_id, p.cabinet_id);
      if (v_solde ->> 'sur')::integer > 0 then
        raise exception 'refus.questions.epuisees' using errcode = 'check_violation';
      elsif p.genre = 'comptabilite' then
        raise exception 'refus.questions.fermees_comptabilite' using errcode = 'check_violation';
      else
        raise exception 'refus.questions.fermees_offre' using errcode = 'check_violation';
      end if;
    end if;
  end if;

  insert into facturation.questions
    (tenant_id, licence_id, cabinet_id, personne, periode, origine, don_id, recharge_id)
  values (p_tenant, p.licence_id, p.cabinet_id, auth.uid(),
          date_trunc('month', plateforme.jour_de_la_plateforme())::date,
          case when p.genre = 'plateforme' then 'plateforme' else s.origine end,
          case when p.genre <> 'plateforme' then s.don_id end,
          case when p.genre <> 'plateforme' then s.recharge_id end)
  returning id into v_id;
  return v_id;
end
$$;
revoke all on function public.question_reserver(uuid) from public, anon;
grant execute on function public.question_reserver(uuid) to authenticated;

/*
 * La fin d'une question, dite une seule fois. Une demande de précision ne compte pas, tant que le payeur
 * n'en a pas reçu ce mois autant qu'il a de questions : au-delà, elle compte comme une réponse.
 */
create function public.question_clore(p_question uuid, p_issue text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  q       facturation.questions;
  v_issue text := p_issue;
begin
  perform app.exiger_le_serveur();
  select x.* into q from facturation.questions x where x.id = p_question and x.personne = auth.uid();
  if q.id is null then
    raise exception 'refus.introuvable.question' using errcode = '42501';
  end if;
  if v_issue = 'precision' and q.origine <> 'plateforme' then
    -- Le même verrou que la réservation : deux précisions simultanées ne passent pas sous la même limite.
    perform pg_advisory_xact_lock(
      hashtextextended('facturation.questions:' || coalesce(q.licence_id, q.cabinet_id, q.tenant_id)::text, 0));
  end if;
  if v_issue = 'precision' and q.origine <> 'plateforme' and (
       select count(*) from facturation.questions x
         join facturation.questions_closes c on c.question_id = x.id and c.issue = 'precision'
        where x.periode = q.periode and (x.licence_id = q.licence_id or x.cabinet_id = q.cabinet_id))
     >= (facturation.solde_des_questions(q.licence_id, q.cabinet_id) ->> 'sur')::integer then
    v_issue := 'repondue';
  end if;
  insert into facturation.questions_closes (question_id, issue) values (q.id, v_issue)
  on conflict (question_id) do nothing;
end
$$;
revoke all on function public.question_clore(uuid, text) from public, anon;
grant execute on function public.question_clore(uuid, text) to authenticated;

-- ------------------------------------------------------------------ 7. acheter un lot

create function public.questions_lots(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_licence uuid := facturation.licence_de(p_tenant);
begin
  if v_licence is null or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'lots', case when (facturation.solde_des_questions(v_licence, null) ->> 'lots')::boolean
                 then (plateforme.questions_en_vigueur()).lots else '[]'::jsonb end,
    'miens', coalesce((
      select jsonb_agg(jsonb_build_object('recharge_id', r.recharge_id, 'questions', r.lectures,
                                          'restantes', r.restantes, 'payee', r.payee)
                       order by r.achetee_le, r.recharge_id)
        from facturation.recharges_toutes_v r
       where r.licence_id = v_licence and r.nature = 'questions' and not r.retiree and not r.annulee
         and r.restantes > 0), '[]'::jsonb));
end
$$;
revoke all on function public.questions_lots(uuid) from public, anon;
grant execute on function public.questions_lots(uuid) to authenticated;

create function public.questions_lot_acheter(p_questions integer, p_tenant uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_licence uuid := facturation.licence_de(p_tenant);
  v_jour    date := plateforme.jour_de_la_plateforme();
  v_prix    numeric;
  v_id      uuid;
begin
  if v_licence is null or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if not exists (select 1 from facturation.licences l where l.id = v_licence and l.statut = 'active') then
    raise exception 'refus.questions.licence_fermee' using errcode = 'check_violation';
  end if;
  if not (facturation.solde_des_questions(v_licence, null) ->> 'lots')::boolean then
    raise exception 'refus.questions.lots_fermes' using errcode = 'check_violation';
  end if;
  select (l ->> 'prix_ht')::numeric into v_prix
    from jsonb_array_elements((plateforme.questions_en_vigueur()).lots) l
   where (l ->> 'questions')::integer = p_questions;
  if v_prix is null then
    raise exception 'refus.recharge.palier_inconnu' using errcode = 'check_violation';
  end if;
  -- Payer d'avance : un lot ne s'achète que s'il peut se payer tout de suite.
  if not exists (select 1 from facturation.emetteurs e where e.valide_des <= v_jour) then
    raise exception 'refus.recharge.paiement_indisponible' using errcode = 'check_violation';
  end if;
  insert into facturation.recharges
    (licence_id, recharge_code, lectures, prix_ht, achetee_le, expire_le, origine, achetee_par, nature)
  values (v_licence, 'questions', p_questions, v_prix, v_jour, 'infinity', 'achat', auth.uid(), 'questions')
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (facturation.societe_facturee(v_licence), auth.uid(), 'recharge.achetee', 'facturation', 'recharges', v_id,
          jsonb_build_object('nature', 'questions', 'questions', p_questions, 'prix_ht', v_prix));
  return v_id;
end
$$;
revoke all on function public.questions_lot_acheter(integer, uuid) from public, anon;
grant execute on function public.questions_lot_acheter(integer, uuid) to authenticated;

-- ------------------------------------------------------------------ 8. la tour

/*
 * Ce que chaque question a coûté : les appels de sa personne, depuis elle jusqu'à la suivante. Les
 * lectures de pièces, les procès-verbaux et le résumé du jour n'en sont pas.
 */
create view facturation.questions_couts_v with (security_invoker = true) as
  select q.id as question_id, coalesce(sum(r.cost::numeric), 0) as cout
    from (select x.id, x.personne, x.posee_le,
                 least(x.posee_le + interval '15 minutes',
                       lead(x.posee_le) over (partition by x.personne order by x.posee_le, x.id)) as jusqu_a
            from facturation.questions x) q
    left join agents.agent_runs r
      on r.created_by = q.personne and r.created_at >= q.posee_le and r.created_at < q.jusqu_a
     and (r.agent like 'malica.assistant%' or r.agent like 'malica.conseil%' or r.agent = 'malica.corpus')
   group by q.id;
revoke all on facturation.questions_couts_v from public, anon, authenticated;

create function plateforme.questions_de_la_tour()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  g      plateforme.reglages_questions := plateforme.questions_en_vigueur();
  v_mois date := date_trunc('month', plateforme.jour_de_la_plateforme())::date;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'reglage', jsonb_build_object(
      'essai', g.essai, 'comptabilite', g.comptabilite, 'lots', g.lots,
      'offres', (select jsonb_agg(jsonb_build_object('code', o.code, 'libelle', o.libelle,
                                    'questions', coalesce((g.par_offre ->> o.code)::integer, 0)) order by o.rang)
                   from (select distinct on (x.code) x.code, x.libelle, x.rang from ref.offres x
                          where x.effective_from <= plateforme.jour_de_la_plateforme()
                          order by x.code, x.effective_from desc) o)),
    -- La moyenne mesurée sur trente jours ; le repère, tant qu'elle porte sur trop peu de réponses.
    'cout_par_question', (
      select case when count(*) >= 20 then round(avg(k.cout), 4) else g.cout_repere::numeric end::text
        from facturation.questions q
        join facturation.questions_closes c on c.question_id = q.id and c.issue = 'repondue'
        join facturation.questions_couts_v k on k.question_id = q.id
       where q.posee_le > now() - interval '30 days'),
    'dons', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id, 'nom', o.name, 'nombre', d.nombre, 'chaque_mois', d.chaque_mois, 'motif', d.motif,
               'donne_le', d.donne_le, 'utilisees', (
                 select count(*) from facturation.questions_comptees_v q
                  where q.don_id = d.id and (not d.chaque_mois or q.periode = v_mois)))
             order by d.donne_le desc, d.id)
        from facturation.questions_donnees d
        join identity.organizations o on o.id = d.tenant_id
       where not exists (select 1 from facturation.questions_donnees_arretees a where a.don_id = d.id)), '[]'::jsonb),
    'mois', (
      select jsonb_agg(jsonb_build_object('origine', f.famille, 'questions', coalesce(u.n, 0),
                                          'cout', coalesce(u.cout, 0)::text) order by f.rang)
        from (values (1, 'offre'), (2, 'recharge'), (3, 'don'), (4, 'comptabilite'), (5, 'plateforme')) f(rang, famille)
        left join (
          select case when q.origine = 'plateforme' then 'plateforme'
                      when q.cabinet_id is not null then 'comptabilite'
                      when q.origine = 'essai' then 'don' else q.origine end as famille,
                 count(*) filter (where c.id is not null) as n, round(sum(k.cout), 2) as cout
            from facturation.questions q
            join facturation.questions_couts_v k on k.question_id = q.id
            left join facturation.questions_comptees_v c on c.id = q.id
           where q.periode = v_mois
           group by 1) u on u.famille = f.famille
       where f.famille <> 'plateforme' or u.n > 0));
end
$$;
revoke all on function plateforme.questions_de_la_tour() from public, anon;
grant execute on function plateforme.questions_de_la_tour() to authenticated;

create function plateforme.questions_regler(
  p_par_offre jsonb, p_essai integer, p_comptabilite integer, p_lots jsonb, p_motif text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_essai is null or p_comptabilite is null or p_motif is null or btrim(p_motif) = ''
     or jsonb_typeof(p_par_offre) is distinct from 'object' or jsonb_typeof(p_lots) is distinct from 'array' then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  -- Un nombre entier pour chaque offre, et des lots tous différents, tous payants.
  if p_essai < 0 or p_comptabilite < 0
     or exists (select 1 from ref.offre_codes c
                 where coalesce(p_par_offre ->> c.code, '') !~ '^\d{1,6}$')
     or exists (select 1 from jsonb_object_keys(p_par_offre) k where k not in (select c.code from ref.offre_codes c))
     or exists (select 1 from jsonb_array_elements(p_lots) l
                 where coalesce(l ->> 'questions', '') !~ '^[1-9]\d{0,5}$'
                    or coalesce(l ->> 'prix_ht', '') !~ '^\d{1,9}(\.\d{1,3})?$')
     or exists (select 1 from jsonb_array_elements(p_lots) l where (l ->> 'prix_ht')::numeric <= 0)
     or (select count(*) <> count(distinct (l ->> 'questions')::integer) from jsonb_array_elements(p_lots) l) then
    raise exception 'refus.questions.reglage' using errcode = '22023';
  end if;
  insert into plateforme.reglages_questions
    (par_offre, essai, comptabilite, lots, cout_repere, motif, decide_par, decide_le)
  select p_par_offre, p_essai, p_comptabilite,
         coalesce((select jsonb_agg(jsonb_build_object('questions', (l ->> 'questions')::integer,
                                                       'prix_ht', l ->> 'prix_ht')
                                    order by (l ->> 'questions')::integer)
                     from jsonb_array_elements(p_lots) l), '[]'::jsonb),
         g.cout_repere, btrim(p_motif), auth.uid(), greatest(now(), g.decide_le + interval '1 millisecond')
    from plateforme.questions_en_vigueur() g;
end
$$;
revoke all on function plateforme.questions_regler(jsonb, integer, integer, jsonb, text) from public, anon;
grant execute on function plateforme.questions_regler(jsonb, integer, integer, jsonb, text) to authenticated;

/* Donner des questions à une société (abonnée ou à l'essai) ou à une comptabilité. */
create function plateforme.questions_donner(p_tenant uuid, p_nombre integer, p_chaque_mois boolean, p_motif text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_nombre is null or p_nombre <= 0 or p_chaque_mois is null or p_motif is null or btrim(p_motif) = '' then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  insert into facturation.questions_donnees (tenant_id, licence_id, cabinet_id, nombre, chaque_mois, motif, donne_par)
  select o.id, case when o.kind <> 'cabinet' then facturation.licence_de(o.id) end,
         case when o.kind = 'cabinet' then o.id end, p_nombre, p_chaque_mois, btrim(p_motif), auth.uid()
    from identity.organizations o
   where o.id = p_tenant and o.archived_at is null
     and (o.kind = 'cabinet' or facturation.licence_de(o.id) is not null)
  returning id into v_id;
  if v_id is null then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  return v_id;
end
$$;
revoke all on function plateforme.questions_donner(uuid, integer, boolean, text) from public, anon;
grant execute on function plateforme.questions_donner(uuid, integer, boolean, text) to authenticated;

create function plateforme.questions_don_arreter(p_don uuid, p_motif text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_motif is null or btrim(p_motif) = '' then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  insert into facturation.questions_donnees_arretees (don_id, motif, arrete_par)
  select d.id, btrim(p_motif), auth.uid() from facturation.questions_donnees d where d.id = p_don
  on conflict (don_id) do nothing;
end
$$;
revoke all on function plateforme.questions_don_arreter(uuid, text) from public, anon;
grant execute on function plateforme.questions_don_arreter(uuid, text) to authenticated;

commit;
