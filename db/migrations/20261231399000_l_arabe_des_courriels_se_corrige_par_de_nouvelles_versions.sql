-- ======================================================================
--  L'arabe des notifications et des courriels se corrige — par de NOUVELLES
--  versions datées (R7), jamais par une réécriture (1er décembre 2026).
--
--  Origine : une recherche du 1er décembre 2026 sur l'arabe de Malica Office.
--  Ces corrections restent à relire par un locuteur et, pour la paire HT/TTC,
--  par l'expert-comptable (MAP) : elles ne sont pas validées.
--
--  1. Un jeton d'accord. Un nombre arabe commande la forme de son nom (deux : le
--     duel ; de trois à dix : le pluriel ; de onze à quatre-vingt-dix-neuf :
--     l'accusatif singulier ; cent : le singulier). `{{jours_compte}}` se rend
--     « 3 أيام », « 20 يومًا » ; `notif.noms_comptes` porte les quatre formes de
--     chaque nom, `notif.nom_compte` choisit. C'est la grammaire du module du
--     montant en lettres (`@malica/socle/montant-ecrit-en-lettres`) : une épreuve
--     compare les deux nombre par nombre.
--  2. Les gabarits et les libellés arabes en vigueur reçoivent une version datée
--     du 2026-12-01, texte corrigé ; les versions antérieures restent, car elles
--     prouvent ce qui est parti.
--  3. Les libellés d'interface (`ref.labels`), eux, se corrigent directement.
--
--  R11 : les dates sont des littéraux ; le texte est en base, le code n'en porte aucun.
-- ======================================================================

begin;

-- --- 1. Le jeton d'accord ------------------------------------------------------

create table notif.noms_comptes (
  jeton          text not null check (jeton ~ '^[a-z][a-z0-9_]*$'),
  locale         text not null check (locale = 'ar'),
  singulier      text not null check (btrim(singulier) <> ''),
  duel           text not null check (btrim(duel) <> ''),
  pluriel        text not null check (btrim(pluriel) <> ''),
  accusatif      text not null check (btrim(accusatif) <> ''),
  effective_from date not null,
  primary key (jeton, locale, effective_from)
);
alter table notif.noms_comptes enable row level security;
revoke all on notif.noms_comptes from public, anon, authenticated;
comment on table notif.noms_comptes is
  'Le nom que compte un jeton numérique (jours, pièces, places, sociétés), en arabe : quatre formes. '
  'Sert `{{<jeton>_compte}}` (notif.jetons_lisibles). Une correction est une ligne datée.';

insert into notif.noms_comptes (jeton, locale, singulier, duel, pluriel, accusatif, effective_from) values
  ('jours',          'ar', 'يوم',   'يومان',   'أيام',  'يومًا',   date '2026-12-01'),
  ('en_attente',     'ar', 'وثيقة', 'وثيقتان', 'وثائق', 'وثيقةً',  date '2026-12-01'),
  ('offre_places',   'ar', 'مقعد',  'مقعدان',  'مقاعد', 'مقعدًا',  date '2026-12-01'),
  ('offre_societes', 'ar', 'شركة',  'شركتان',  'شركات', 'شركةً',   date '2026-12-01');

-- Le nom compté par n, en chiffres : zéro, le pluriel ; un, « nom واحد » ; deux, le duel ;
-- de trois à dix (deux derniers chiffres), le pluriel ; de onze à quatre-vingt-dix-neuf,
-- l'accusatif ; sinon le singulier (cent, mille…).
create function notif.nom_compte(p_n bigint, p_singulier text, p_duel text, p_pluriel text, p_accusatif text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_n < 0 then null
    when p_n = 0 then '0 ' || p_pluriel
    when p_n = 1 then p_singulier || ' واحد'
    when p_n = 2 then p_duel
    when p_n % 100 between 3 and 10 then p_n::text || ' ' || p_pluriel
    when p_n % 100 >= 11 then p_n::text || ' ' || p_accusatif
    else p_n::text || ' ' || p_singulier
  end
$$;
revoke all on function notif.nom_compte(bigint, text, text, text, text) from public, anon, authenticated;
grant execute on function notif.nom_compte(bigint, text, text, text, text) to malica_api;

-- `notif.jetons_lisibles` (repris de 20261229110000) : en arabe, chaque jeton numérique dont
-- le nom est connu reçoit son pendant accordé, `<jeton>_compte`. Rien d'autre ne change.
create or replace function notif.jetons_lisibles(p_jetons jsonb, p_tenant uuid, p_locale text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v   jsonb := coalesce(p_jetons, '{}'::jsonb);
  k   text;
  o   ref.offres;
  v_devise text;
  n   record;
begin
  -- Une date JJ/MM/AAAA se dit aussi en toutes lettres : `{{cle_longue}}` (« 9 janvier »).
  for k in select jsonb_object_keys(coalesce(p_jetons, '{}'::jsonb)) loop
    if (p_jetons ->> k) ~ '^\d{2}/\d{2}/\d{4}$' then
      v := v || jsonb_build_object(
        k || '_longue', notif.date_longue(to_date(p_jetons ->> k, 'DD/MM/YYYY'), p_locale));
    end if;
  end loop;

  -- Une offre se dit par son nom ; son code reste à côté (`offre_code`).
  foreach k in array array['offre', 'avant', 'offre_couverte'] loop
    if v ? k then
      o := ref.offre_a(v ->> k, current_date);
      if o.code is not null then
        v := v || jsonb_build_object(k, o.libelle, k || '_code', o.code);
        if k = 'offre' then
          v := v || jsonb_build_object(
            'offre_lectures', o.lectures_par_organisation,
            'offre_places', o.sieges_inclus,
            'offre_societes', o.organisations_incluses,
            'offre_prix', to_char(o.prix_mensuel_ht, 'FM999G999G990D000'));
        end if;
      end if;
    end if;
  end loop;

  -- La devise de facturation en vigueur, s'il y en a une (R4) ; sinon le jeton manque.
  if v ? 'offre' and not v ? 'offre_devise' then
    begin
      select f.devise into v_devise from facturation.fiscalite_en_vigueur(current_date) f;
    exception when others then
      v_devise := null;
    end;
    if v_devise is not null then
      v := v || jsonb_build_object('offre_devise', v_devise);
    end if;
  end if;

  -- La société de l'événement, par son nom.
  if p_tenant is not null and not v ? 'societe' then
    v := v || jsonb_build_object('societe',
           (select o2.name from identity.organizations o2 where o2.id = p_tenant));
  end if;

  -- Un nombre et son nom, accordés (arabe) : `{{jours_compte}}`, `{{en_attente_compte}}`…
  for n in
    select distinct on (c.jeton) c.jeton, c.singulier, c.duel, c.pluriel, c.accusatif
      from notif.noms_comptes c
     where c.locale = p_locale and c.effective_from <= current_date
     order by c.jeton, c.effective_from desc
  loop
    if (v ->> n.jeton) ~ '^\d+$' then
      v := v || jsonb_build_object(
        n.jeton || '_compte',
        notif.nom_compte((v ->> n.jeton)::bigint, n.singulier, n.duel, n.pluriel, n.accusatif));
    end if;
  end loop;
  return jsonb_strip_nulls(v);
end
$$;

-- --- 2. Les corrections, dites une fois -----------------------------------------
-- Chaque règle s'applique, dans l'ordre, au texte arabe en vigueur. `exige` : la règle doit
-- trouver son texte au moins une fois (une faute de frappe ne passe pas en silence).
-- Les règles sans `exige` sont des harmonisations qui peuvent ne rien trouver.

create temporary table regles_ar (
  rang    integer primary key,
  code    text,      -- null : tout code
  ancien  text not null,
  nouveau text not null,
  regex   boolean not null default false,
  exige   boolean not null default true,
  trouve  integer not null default 0
) on commit drop;

insert into regles_ar (rang, code, ancien, nouveau, regex, exige) values
  -- Fautes de langue
  (10, 'acces.propose',            'تبقى القرار', 'يبقى القرار', false, true),
  (20, 'impaye.avis_de_suspension','إيقاف في {{date_suspension_longue}}', 'إيقاف الخدمة يوم {{date_suspension_longue}}', false, true),
  (21, 'impaye.avis_de_suspension','سأوقف الخدمة في ', 'سأوقف الخدمة يوم ', false, true),
  (22, 'impaye.avis_de_suspension','في {{date_suspension_longue}} أوقف', 'يوم {{date_suspension_longue}} سأوقف', false, true),
  (23, 'impaye.avis_de_suspension','في {{date_suspension}} أوقف', 'يوم {{date_suspension}} سأوقف', false, true),
  (30, 'impaye.rappel',            'كان أجلها {{echeance_longue}}', 'كان أجلها يوم {{echeance_longue}}', false, true),
  (31, 'impaye.rappel',            'كان أجلها {{echeance}}', 'كان أجلها يوم {{echeance}}', false, true),
  (32, 'impaye.rappel',            'أواصل القراءة', 'أواصل قراءة وثائقكم', false, true),
  (40, 'facture.emise.pme',        'يُدفع قبل', 'تُدفع قبل', false, true),
  (50, 'facture.emise.cabinet',    'في فاتورة واحدة: {{abonnements}} اشتراك(ات)،', 'في فاتورة واحدة، عدد الاشتراكات: {{abonnements}}،', false, true),
  (51, 'facture.emise.cabinet',    ' — {{abonnements}} اشتراك(ات) لحرفائكم، {{periode}}.', ' — لحرفائكم، {{periode}}، عدد الاشتراكات: {{abonnements}}.', false, true),
  (52, 'apercu.facture.emise.cabinet', 'مقابل {{abonnements}} اشتراك(ات)، تُدفع', 'مقابل عدد الاشتراكات: {{abonnements}}، تُدفع', false, true),
  (60, 'donnee.payeePar',          'تدفعها', 'الجهة الدافعة', false, true),
  -- Accord des nombres (jetons accordés, §1)
  (70, null,                       '{{jours}} يومًا', '{{jours_compte}}', false, true),
  (71, 'impaye.suspension',        '{{en_attente}} وثيقة في الانتظار', '{{en_attente_compte}} في الانتظار', false, true),
  (72, 'apercu.acces.monte',       '{{offre_places}} مقاعد و{{offre_societes}} شركات', '{{offre_places_compte}} و{{offre_societes_compte}}', false, true),
  -- Une seule paire HT/TTC (PROPOSÉE, à confirmer par l'expert-comptable)
  (80, null, 'دون احتساب الأداء على القيمة المضافة', 'دون اعتبار الأداءات', false, false),
  (81, null, 'دون احتساب الأداءات', 'دون اعتبار الأداءات', false, false),
  (82, null, 'دون احتساب الأداء', 'دون اعتبار الأداءات', false, true),
  (83, null, 'دون الأداء(?!ات)', 'دون اعتبار الأداءات', true, false),
  (84, null, 'دون أداءات', 'دون اعتبار الأداءات', false, false),
  (85, null, 'دون أداء', 'دون اعتبار الأداءات', false, false),
  (86, null, 'بكل الأداءات', 'باعتبار كل الأداءات', false, false),
  (87, null, 'شامل الأداءات', 'باعتبار كل الأداءات', false, false),
  (88, null, 'شامل الأداء', 'باعتبار كل الأداءات', false, true),
  -- حرفاء (pas عملاء)
  (90, null, 'العملاء', 'الحرفاء', false, true),
  (91, null, 'عملاء', 'حرفاء', false, false),
  (92, null, 'العميل', 'الحريف', false, true),
  (93, null, 'عميل', 'حريف', false, false),
  -- فورًا
  (95, null, 'فورا(?!ً)', 'فورًا', true, false),
  (96, null, 'فوراً', 'فورًا', false, false);

create function pg_temp.corriger(p_code text, p_texte text) returns text
language plpgsql
as $$
declare
  r record;
  v text := p_texte;
  w text;
begin
  if v is null then return null; end if;
  for r in select * from regles_ar where code is null or code = p_code order by rang loop
    w := case when r.regex then regexp_replace(v, r.ancien, r.nouveau, 'g')
              else replace(v, r.ancien, r.nouveau) end;
    if w <> v then
      update regles_ar set trouve = trouve + 1 where rang = r.rang;
      v := w;
    end if;
  end loop;
  return v;
end
$$;

-- Les gabarits arabes en vigueur au 1er décembre 2026 : une nouvelle version si le texte change.
insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, ton, effective_from)
select g.code, g.canal, 'ar',
       pg_temp.corriger(g.code, g.sujet), pg_temp.corriger(g.code, g.titre),
       pg_temp.corriger(g.code, g.corps), pg_temp.corriger(g.code, g.action_libelle),
       g.action_route, g.ton, date '2026-12-01'
  from (select distinct on (x.code, x.canal) x.*
          from notif.gabarits x
         where x.locale = 'ar' and x.effective_from < date '2026-12-01'
         order by x.code, x.canal, x.effective_from desc) g
 where (pg_temp.corriger(g.code, g.sujet), pg_temp.corriger(g.code, g.titre),
        pg_temp.corriger(g.code, g.corps), pg_temp.corriger(g.code, g.action_libelle))
       is distinct from (g.sujet, g.titre, g.corps, g.action_libelle);

-- Les libellés de courriel arabes en vigueur : de même.
insert into notif.libelles_courriel (cle, locale, texte, effective_from)
select l.cle, 'ar', pg_temp.corriger(l.cle, l.texte), date '2026-12-01'
  from (select distinct on (x.cle) x.*
          from notif.libelles_courriel x
         where x.locale = 'ar' and x.effective_from < date '2026-12-01'
         order by x.cle, x.effective_from desc) l
 where pg_temp.corriger(l.cle, l.texte) <> l.texte;

do $$
declare
  r record;
begin
  for r in select rang, ancien from regles_ar where exige and trouve = 0 loop
    raise exception 'regle arabe % sans effet : « % »', r.rang, r.ancien;
  end loop;
end
$$;

-- --- 3. Les libellés d'interface de la base, corrigés directement -----------------

update ref.labels set value = 'Flouci'
 where ns = 'prestataire_paiement' and key = 'flouci' and locale = 'ar';
update ref.labels set value = replace(value, 'العميل', 'الحريف')
 where ns = 'rejet_motif' and key = 'retrait_accorde' and locale = 'ar';
update ref.labels set value = replace(value, 'فورا', 'فورًا')
 where ns = 'reglage_sujet_pratique' and key = 'lecture' and locale = 'ar';
update ref.labels set value = 'الأساس دون اعتبار الأداءات'
 where ns = 'mention' and key = 'BASE_HT' and locale = 'ar' and value = 'الأساس دون أداء';
update ref.labels set value = 'المبلغ باعتبار كل الأداءات'
 where ns in ('mention_d_impression', 'export_bibliotheque') and key = 'montant' and locale = 'ar'
   and value = 'المبلغ شامل الأداءات';

commit;
