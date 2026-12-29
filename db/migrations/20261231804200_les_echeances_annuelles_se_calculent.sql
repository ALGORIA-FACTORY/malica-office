-- ======================================================================
--  Les échéances annuelles se calculent (29 décembre 2026).
--
--  Le calendrier de la comptabilité montrait « actives » des obligations annuelles que rien ne
--  dérivait. Elles donnent maintenant une échéance à chaque dossier qu'elles visent, et à lui seul.
--
--  - Deux familles de dates : comptée depuis la clôture de l'exercice, ou fixée au calendrier civil.
--  - Une personne physique n'a qu'une déclaration annuelle : celle de sa catégorie de revenus.
--  - Une seule sélection (`app.obligations_du_dossier`) sert la dérivation et le calendrier. Quand
--    la fiche ne sait pas répondre à une condition, l'obligation est « à préciser », jamais active.
--  - L'assemblée et le registre des entreprises gardent leur date légale : aucun report de week-end.
--  - Une échéance propre à la comptabilité se pose jusqu'au 31 ; dans un mois plus court, elle tombe
--    le dernier jour.
--
--  Les règles sont des défauts à valider, chacune avec son texte.
--
--  REJEU (R11) : aucune horloge n'écrit dans `ref`.
-- ======================================================================

begin;

-- --- 1. Ce que porte une obligation --------------------------------------------------------------

alter table ref.fiscal_obligations
  add column mois_apres_cloture  smallint[],
  add column delai_parametre     text,
  add column echeance_mois       smallint[],
  add column categories_irpp     text[],
  add column imposition_societe  text check (imposition_societe in ('is', 'transparence')),
  add column formes_societe      text[],
  add column forme_inconnue_suivie boolean not null default false,
  add column regime_si_physique  text,
  add column exercice_decale     boolean,
  add column exige_commissaire   boolean not null default false,
  add column exige_prix_de_transfert boolean not null default false,
  add column exige_option_forfait boolean not null default false,
  add column seuil_parametre     text,
  add column report_jour_ouvrable boolean not null default true,
  add column statut              text not null default 'defaut_a_valider'
    check (statut in ('defaut_a_valider', 'arrete'));

comment on column ref.fiscal_obligations.mois_apres_cloture is
  'Date comptée depuis la clôture : combien de mois après le mois de clôture. Plusieurs : acomptes.';
comment on column ref.fiscal_obligations.delai_parametre is
  'Le même délai, quand il est déjà un paramètre (ref.fiscal_parameters.code, en mois).';
comment on column ref.fiscal_obligations.echeance_mois is
  'Date civile fixe : le ou les mois de l''année qui suit l''année déclarée.';
comment on column ref.fiscal_obligations.categories_irpp is
  'Personne physique : les catégories de revenus visées (ref.categories_irpp).';
comment on column ref.fiscal_obligations.imposition_societe is
  'Personne morale : visée seulement si elle paie l''impôt ainsi.';
comment on column ref.fiscal_obligations.formes_societe is
  'Personne morale : les formes visées (ref.formes_juridiques).';
comment on column ref.fiscal_obligations.forme_inconnue_suivie is
  'Vrai : quand la fiche ne dit pas la forme de la société, cette obligation se suit quand même.';
comment on column ref.fiscal_obligations.regime_si_physique is
  'Vise toute personne morale, et une personne physique à ce seul régime.';
comment on column ref.fiscal_obligations.exercice_decale is
  'Vrai : pour un exercice qui ne suit pas l''année civile. Faux : cède alors à celle qui le porte.';
comment on column ref.fiscal_obligations.seuil_parametre is
  'Le seuil à montrer (ref.fiscal_parameters.code).';
comment on column ref.fiscal_obligations.report_jour_ouvrable is
  'Faux : la date légale tient, même un jour chômé.';

-- --- 2. Les règles -------------------------------------------------------------------------------

-- Déclarations de l'impôt des personnes physiques : une seule par an, selon la catégorie.
update ref.fiscal_obligations o
   set forme_juridique = 'physique', echeance_mois = v.mois, categories_irpp = v.categories,
       exercice_decale = v.decale,
       echeance_regle = v.regle || ' ; la liasse fiscale se dépose le même jour'
  from (values
    ('IRPP_RCM', array[2]::smallint[], array['capitaux_foncier'], null::boolean, 'jusqu''au 25 février'),
    ('IRPP_COMM', array[4]::smallint[], array['commerce'], false, 'jusqu''au 25 avril'),
    ('IRPP_SERV', array[5]::smallint[], array['services_industrie_bnc', 'plusieurs'], false, 'jusqu''au 25 mai'),
    ('IRPP_ARTIS', array[7]::smallint[], array['artisanat'], false, 'jusqu''au 25 juillet'),
    ('IRPP_AGRI', array[8]::smallint[], array['agriculture_peche'], false, 'jusqu''au 25 août'),
    ('IRPP_SAL', array[12]::smallint[], array['salaires_pensions'], null, 'jusqu''au 5 décembre')
  ) v (code, mois, categories, decale, regle)
 where o.jurisdiction = 'TN' and o.code = v.code;

update ref.fiscal_obligations
   set regime = 'reel', exercice_decale = true, echeance_jour = 25,
       mois_apres_cloture = array[3]::smallint[],
       categories_irpp = array['commerce', 'services_industrie_bnc', 'plusieurs', 'artisanat',
                               'agriculture_peche'],
       article = 'art. 60-I-1-e, 2e phrase',
       echeance_regle = '25e jour du 3e mois qui suit la clôture de l''exercice ; date prudente : '
         || 'le texte peut aussi se lire à la date fixe de l''activité, et aucun retard ne se dit avant elle'
 where jurisdiction = 'TN' and code = 'IRPP_NONCAL';

-- Déclarations des sociétés.
update ref.fiscal_obligations
   set imposition_societe = 'is', mois_apres_cloture = array[3]::smallint[],
       echeance_regle = '25e jour du 3e mois qui suit la clôture (25 mars pour un exercice civil), '
         || 'même sans bénéfice ; la liasse fiscale se dépose le même jour'
 where jurisdiction = 'TN' and code = 'IS_PM';
update ref.fiscal_obligations
   set forme_juridique = 'morale', periodicite = 'annuelle', imposition_societe = 'is',
       exige_commissaire = true, echeance_jour = 25, mois_apres_cloture = array[6]::smallint[],
       echeance_regle = 'dans les 15 jours de l''approbation des comptes, et au plus tard le 25e jour '
         || 'du 6e mois qui suit la clôture'
 where jurisdiction = 'TN' and code = 'IS_PM_PROV';
update ref.fiscal_obligations
   set mode_depot = null, exige_prix_de_transfert = true, echeance_jour = 25,
       mois_apres_cloture = array[3]::smallint[], seuil_parametre = 'PRIX_TRANSFERT_SEUIL_CA',
       echeance_regle = '25e jour du 3e mois qui suit la clôture, par voie électronique, si le chiffre '
         || 'd''affaires hors taxes atteint le seuil et si l''entreprise est liée à une entreprise à l''étranger'
 where jurisdiction = 'TN' and code = 'PRIX_TRANSFERT';
update ref.fiscal_obligations
   set echeance_mois = array[4]::smallint[],
       echeance_regle = 'jusqu''au 30 avril de chaque année, quelle que soit la clôture, si des sommes '
         || 'soumises à retenue ont été payées'
 where jurisdiction = 'TN' and code = 'DECL_EMPLOYEUR';

-- Acomptes et tranches.
update ref.fiscal_obligations
   set periodicite = 'acomptes', imposition_societe = 'is',
       mois_apres_cloture = array[6, 9, 12]::smallint[]
 where jurisdiction = 'TN' and code = 'ACOMPTE_PM';
update ref.fiscal_obligations
   set periodicite = 'acomptes', regime = 'reel', mois_apres_cloture = array[6, 9, 12]::smallint[],
       categories_irpp = array['commerce', 'services_industrie_bnc', 'plusieurs']
 where jurisdiction = 'TN' and code = 'ACOMPTE_PP';
update ref.fiscal_obligations
   set periodicite = 'tranches', forme_juridique = 'physique', exige_option_forfait = true,
       echeance_mois = array[4, 10]::smallint[]
 where jurisdiction = 'TN' and code = 'FORFAIT_OPT';

insert into ref.fiscal_obligations
  (jurisdiction, code, libelle, periodicite, echeance_jour, echeance_regle, forme_juridique, regime,
   texte_source, article, valid_from, mois_apres_cloture, delai_parametre, categories_irpp,
   imposition_societe, formes_societe, forme_inconnue_suivie, regime_si_physique,
   report_jour_ouvrable)
values
  ('TN', 'ACOMPTE_PP_ARTISANS', 'Acomptes provisionnels des artisans (2 acomptes)', 'acomptes', 25,
   '25 premiers jours des 9e et 12e mois suivant la clôture : les artisans sont dispensés du premier acompte',
   'physique', 'reel', 'Code IRPP/IS', 'art. 51-IV tiret 1', date '2026-01-01',
   array[9, 12]::smallint[], null, array['artisanat'], null, null, false, null, true),
  ('TN', 'AVANCE_SOC_PERSONNES', 'Déclaration du résultat et avance des sociétés de personnes',
   'annuelle', 25, '25e jour du 3e mois qui suit la clôture de l''exercice', 'morale', null,
   'Code IRPP/IS', 'art. 51 bis-III et 59-III', date '2026-01-01', array[3]::smallint[], null, null,
   'transparence', null, false, null, true),
  ('TN', 'AGO_COMPTES', 'Assemblée générale : approbation des comptes', 'annuelle', 31,
   'dans les six mois de la clôture ; trois mois pour une SUARL', 'morale', null,
   'Code des sociétés commerciales', 'art. 128 (SARL) et 275 (SA)', date '2026-01-01', null,
   'CSC_AGO_DELAI_APRES_CLOTURE', null, null, array['SARL', 'SA'], true, null, false),
  ('TN', 'AGO_COMPTES_SUARL', 'Approbation des comptes par l''associé unique', 'annuelle', 31,
   'dans les trois mois de la clôture', 'morale', null, 'Code des sociétés commerciales', 'art. 153',
   date '2026-01-01', null, 'CSC_SUARL_APPROBATION_DELAI', null, null, array['SUARL'], false, null,
   false),
  ('TN', 'RNE_ETATS_FINANCIERS', 'Dépôt des états financiers au registre des entreprises',
   'annuelle', 31, 'au plus tard à la fin du 7e mois qui suit la clôture', null, null,
   'Loi n° 2018-52 du 29 octobre 2018', 'art. 32', date '2026-01-01', array[7]::smallint[], null,
   null, null, null, false, 'reel', false);

insert into ref.labels (ns, key, locale, value) values
  ('fiscal_obligation', 'ACOMPTE_PP_ARTISANS', 'fr', 'Acomptes provisionnels des artisans (2 acomptes)'),
  ('fiscal_obligation', 'ACOMPTE_PP_ARTISANS', 'en', 'Craftspeople''s provisional instalments (2 instalments)'),
  ('fiscal_obligation', 'ACOMPTE_PP_ARTISANS', 'ar', 'التسبقات الاحتياطية للحرفيين (قسطان)'),
  ('fiscal_obligation', 'AVANCE_SOC_PERSONNES', 'fr', 'Déclaration du résultat et avance des sociétés de personnes'),
  ('fiscal_obligation', 'AVANCE_SOC_PERSONNES', 'en', 'Partnerships'' annual return and advance payment'),
  ('fiscal_obligation', 'AVANCE_SOC_PERSONNES', 'ar', 'تصريح شركات الأشخاص بالنتيجة ودفع التسبقة'),
  ('fiscal_obligation', 'AGO_COMPTES', 'fr', 'Assemblée générale : approbation des comptes'),
  ('fiscal_obligation', 'AGO_COMPTES', 'en', 'General meeting: approval of the accounts'),
  ('fiscal_obligation', 'AGO_COMPTES', 'ar', 'الجلسة العامة: المصادقة على الحسابات'),
  ('fiscal_obligation', 'AGO_COMPTES_SUARL', 'fr', 'Approbation des comptes par l’associé unique'),
  ('fiscal_obligation', 'AGO_COMPTES_SUARL', 'en', 'Approval of the accounts by the sole partner'),
  ('fiscal_obligation', 'AGO_COMPTES_SUARL', 'ar', 'مصادقة الشريك الوحيد على الحسابات'),
  ('fiscal_obligation', 'RNE_ETATS_FINANCIERS', 'fr', 'Dépôt des états financiers au registre des entreprises'),
  ('fiscal_obligation', 'RNE_ETATS_FINANCIERS', 'en', 'Filing of the financial statements with the business register'),
  ('fiscal_obligation', 'RNE_ETATS_FINANCIERS', 'ar', 'إيداع القوائم المالية بالسجل الوطني للمؤسسات');

alter table ref.fiscal_obligations
  add constraint fiscal_obligations_une_famille_de_dates check (
    num_nonnulls(mois_apres_cloture, delai_parametre, echeance_mois)
      = case when periodicite in ('annuelle', 'acomptes', 'tranches') and echeance_jour is not null
             then 1 else 0 end),
  add constraint fiscal_obligations_mois_du_calendrier check (
    cardinality(echeance_mois) > 0 and 1 <= all (echeance_mois) and 12 >= all (echeance_mois)),
  add constraint fiscal_obligations_mois_apres_cloture check (
    cardinality(mois_apres_cloture) > 0 and 1 <= all (mois_apres_cloture));

update ref.calendrier_juridiction
   set source = 'DGI : dépôt admis le premier jour ouvrable suivant un dernier jour chômé — '
             || 'pratique constante de la DGI, sans article'
 where jurisdiction = 'TN';

-- --- 3. La sélection, une seule ------------------------------------------------------------------

create function app.jour_du_mois(p_mois date, p_jour integer) returns date
language sql
immutable parallel safe
set search_path = ''
as $$
  -- Le jour voulu, ou le dernier du mois quand il est plus court.
  select least(date_trunc('month', p_mois)::date + (p_jour - 1),
               (date_trunc('month', p_mois) + interval '1 month' - interval '1 day')::date)
$$;
comment on function app.jour_du_mois(date, integer) is
  'Le jour p_jour du mois de p_mois ; son dernier jour quand le mois est plus court.';

create function app.obligations_derivables(p_juridiction text, p_du date, p_au date)
returns table (
  code text, libelle text, periodicite text, echeance_jour integer, echeance_mois smallint[],
  mois_apres_cloture smallint[], regle text, texte_source text, article text,
  forme_juridique text, mode_depot text, regime text, seuil numeric,
  report_jour_ouvrable boolean, exercice_decale boolean, categories_irpp text[],
  obligation ref.fiscal_obligations)
language sql
stable security definer
set search_path = ''
as $$
  select o.code, o.libelle, o.periodicite, o.echeance_jour, o.echeance_mois,
         coalesce(o.mois_apres_cloture,
                  case when delai.valeur_num is not null then array[delai.valeur_num::smallint] end),
         o.echeance_regle, o.texte_source, o.article,
         o.forme_juridique, o.mode_depot, o.regime, seuil.valeur_num,
         o.report_jour_ouvrable, o.exercice_decale, o.categories_irpp, o
    from ref.fiscal_obligations o
    left join lateral (
      select p.valeur_num from ref.fiscal_parameters p
       where p.jurisdiction = o.jurisdiction and p.code = o.delai_parametre
         and p.valid_from <= p_au and (p.valid_to is null or p.valid_to > p_du)
       order by p.valid_from desc limit 1) delai on true
    left join lateral (
      select p.valeur_num from ref.fiscal_parameters p
       where p.jurisdiction = o.jurisdiction and p.code = o.seuil_parametre
         and p.valid_from <= p_au and (p.valid_to is null or p.valid_to > p_du)
       order by p.valid_from desc limit 1) seuil on true
   where o.jurisdiction = p_juridiction
     and o.echeance_jour is not null
     and (o.periodicite in ('mensuelle', 'trimestrielle')
          or o.echeance_mois is not null or o.mois_apres_cloture is not null
          or delai.valeur_num is not null)
     and o.valid_from <= p_au
     and (o.valid_to is null or o.valid_to > p_du)
$$;
comment on function app.obligations_derivables(text, date, date) is
  'Les obligations d''une juridiction dont la date se calcule, sur une période : délais et seuils lus '
  'dans les paramètres.';

create function app.obligations_du_dossier(p_dossier uuid, p_du date, p_au date)
returns table (code text, etat text, manque text[])
language sql
stable security definer
set search_path = ''
as $$
  with fiche as (
    select o.jurisdiction, f.forme_juridique as forme, f.mode_depot as mode,
           f.regime_imposition as regime, f.regime_tva, f.categorie_irpp as categorie,
           f.forme_societe as societe, f.commissaire_aux_comptes as commissaire,
           f.prix_de_transfert, f.option_forfait, f.cloture_exercice as cloture,
           -- L'exercice civil se clôt la veille du premier jour de l'an.
           case when app.cloture_existe(f.cloture_exercice)
                then extract(doy from app.jour_du_mois(
                       make_date(2000, split_part(f.cloture_exercice, '-', 1)::int, 1),
                       split_part(f.cloture_exercice, '-', 2)::int) + 1) <> 1 end as decale,
           -- Sans réponse, la forme de la société décide ; sans forme, l'impôt sur les sociétés.
           coalesce(f.imposition_societe,
                    (select j.imposition_par_defaut
                       from ref.formes_juridiques j
                       join ref.jurisdiction_packs p on p.id = j.pack_version_id
                      where p.jurisdiction = o.jurisdiction and j.code = f.forme_societe
                      order by p.effective_from desc, j.valid_from desc limit 1),
                    case when f.forme_juridique = 'morale' and f.forme_societe is null
                         then 'is' end) as imposition
      from identity.organizations o
      left join lateral (
        select x.* from identity.fiches_fiscales x
         where x.tenant_id = o.id and x.valid_to is null
         order by x.valid_from desc limit 1) f on true
     where o.id = p_dossier
  ),
  regles as (
    select d.*, split_part(d.code, '_', 1) as famille,
           (d.obligation).regime_si_physique, (d.obligation).imposition_societe,
           (d.obligation).formes_societe, (d.obligation).forme_inconnue_suivie,
           (d.obligation).exige_commissaire, (d.obligation).exige_prix_de_transfert,
           (d.obligation).exige_option_forfait, (d.obligation).exige_assujettissement_tva,
           (case when d.forme_juridique is not null then 2 else 0 end
            + case when d.mode_depot is not null then 1 else 0 end
            + case when d.regime is not null then 4 else 0 end) as precision
      from fiche f
      cross join lateral app.obligations_derivables(f.jurisdiction, p_du, p_au) d
  ),
  -- Une condition fausse écarte l'obligation ; une condition que la fiche ne sait pas la laisse, et
  -- dit ce qui manque.
  possibles as (
    select r.code, r.famille, r.precision,
           array_remove(array[
             case when f.forme is null then 'forme' end,
             case when f.mode is null then 'mode' end,
             case when f.regime is null
                       and (r.regime is not null
                            or (r.regime_si_physique is not null and f.forme = 'physique'))
                  then 'regime' end,
             case when r.categories_irpp is not null and f.categorie is null then 'categorie' end,
             case when r.imposition_societe is not null and f.imposition is null then 'imposition' end,
             case when r.formes_societe is not null and f.societe is null
                       and not r.forme_inconnue_suivie then 'societe' end,
             case when r.exige_commissaire and f.commissaire is null then 'commissaire' end,
             case when r.exige_prix_de_transfert and f.prix_de_transfert is null
                  then 'prixDeTransfert' end,
             case when r.exige_option_forfait and f.option_forfait is null then 'optionForfait' end,
             case when r.mois_apres_cloture is not null and f.cloture is null then 'cloture' end
           ], null) as manque
      from fiche f
      cross join regles r
     where (r.forme_juridique is null or f.forme is null or r.forme_juridique = f.forme)
       and (r.mode_depot is null or f.mode is null or r.mode_depot = f.mode)
       and (r.regime is null or f.regime is null or r.regime = f.regime)
       and (r.regime_si_physique is null or f.regime is null or f.forme is distinct from 'physique'
            or r.regime_si_physique = f.regime)
       and (r.categories_irpp is null or f.categorie is null or f.categorie = any (r.categories_irpp))
       and (r.imposition_societe is null or f.imposition is null
            or r.imposition_societe = f.imposition)
       and (r.formes_societe is null or f.societe is null or f.societe = any (r.formes_societe))
       and (not r.exige_commissaire or coalesce(f.commissaire, true))
       and (not r.exige_prix_de_transfert or coalesce(f.prix_de_transfert, true))
       and (not r.exige_option_forfait or coalesce(f.option_forfait, true))
       -- Une obligation de TVA ne vise pas un dossier non assujetti (ANO-LIVE-007).
       and (not r.exige_assujettissement_tva or coalesce(f.regime_tva, '') <> 'non_assujetti')
       and (r.exercice_decale is distinct from true or coalesce(f.decale, false))
       and (r.exercice_decale is distinct from false or not coalesce(f.decale, false)
            or not exists (select 1 from regles n
                            where n.exercice_decale and n.regime = f.regime))
  )
  -- Dans une même famille, la règle la plus précise l'emporte.
  select p.code, case when p.manque = '{}' then 'retenue' else 'a_preciser' end, p.manque
    from possibles p
   where p.precision >= coalesce((select max(q.precision) from possibles q
                                   where q.famille = p.famille and q.manque = '{}'), 0)
$$;
comment on function app.obligations_du_dossier(uuid, date, date) is
  'Les obligations qui visent un dossier d''après sa fiche : retenue, ou a_preciser avec les champs '
  'de la fiche qui manquent. Seule sélection : la dérivation et le calendrier la lisent.';

revoke all on function app.jour_du_mois(date, integer) from public, anon;
revoke all on function app.obligations_derivables(text, date, date) from public, anon;
revoke all on function app.obligations_du_dossier(uuid, date, date) from public, anon;

-- --- 4. La dérivation ----------------------------------------------------------------------------

alter table schedule.echeances add column retard_des date;
comment on column schedule.echeances.retard_des is
  'Avant ce jour, l''échéance n''est pas en retard même passée : une date prudente. Vide : due_date.';

create or replace function public.echeances_deriver(
  p_tenant uuid,
  p_jusqua date default (plateforme.jour_de_la_plateforme() + interval '4 months')::date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_juridiction text;
  v_fiche       record;
  v_pack        uuid;
  v_cabinet     uuid;
  v_jour        date := plateforme.jour_de_la_plateforme();
  v_depuis      date := date_trunc('month', plateforme.jour_de_la_plateforme())::date;
  -- L'annuel et les acomptes se voient un an à l'avance ; le mensuel et le trimestriel, jusqu'à la
  -- date demandée.
  v_annuel      date := greatest(p_jusqua, (plateforme.jour_de_la_plateforme() + interval '1 year')::date);
  v_n           int  := 0;
  v_ob          record;
  v_date        record;
  v_echeance    date;
  v_origine     text;
  v_motif       text;
  v_source      text;
  v_rep         record;
  v_codes       text[] := '{}';
  v_posees      text[] := '{}';
  v_manque      text[];
begin
  if not (p_tenant in (select app.member_orgs())
          or p_tenant in (select app.engaged_orgs())
          or app.is_platform()) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;

  select jurisdiction into v_juridiction from identity.organizations where id = p_tenant;

  select forme_juridique, mode_depot, secteur, regime_tva, categorie_irpp, debut_activite
    into v_fiche
    from identity.fiches_fiscales
   where tenant_id = p_tenant and valid_to is null
   order by valid_from desc
   limit 1;
  if not found then
    return jsonb_build_object('generees', 0, 'raison', 'fiche.absente');
  end if;
  if v_fiche.forme_juridique is null or v_fiche.mode_depot is null then
    return jsonb_build_object('generees', 0, 'raison', 'fiche.incomplete');
  end if;

  select id into v_pack
    from ref.jurisdiction_packs
   where jurisdiction = v_juridiction
     and effective_from <= v_jour
     and (effective_to is null or effective_to > v_jour)
   order by effective_from desc
   limit 1;
  if v_pack is null then
    return jsonb_build_object('generees', 0, 'raison', 'pack.absent');
  end if;

  -- Le cabinet qui tient ce dossier, s'il y en a un.
  select cabinet_org_id into v_cabinet
    from identity.engagements
   where pme_org_id = p_tenant and status = 'actif'
     and starts_on <= v_jour and (ends_on is null or ends_on >= v_jour)
   order by starts_on desc
   limit 1;

  select array_agg(distinct m) into v_manque
    from app.obligations_du_dossier(p_tenant, v_depuis, v_annuel) s, unnest(s.manque) m;

  for v_ob in
    select d.code, d.libelle, d.periodicite, d.echeance_jour, d.echeance_mois,
           d.mois_apres_cloture, d.report_jour_ouvrable, d.exercice_decale, d.categories_irpp,
           false as propre
      from app.obligations_du_dossier(p_tenant, v_depuis, v_annuel) s
      join app.obligations_derivables(v_juridiction, v_depuis, v_annuel) d on d.code = s.code
     where s.etat = 'retenue'
    union all
    select 'CAB:' || p.id::text, p.libelle, p.periodicite, p.echeance_jour,
           array[p.echeance_mois]::smallint[], null, true, null, null, true
      from collab.obligations_propres p
     where v_cabinet is not null and p.tenant_id = v_cabinet and p.active
       and (p.secteur = '*' or p.secteur = v_fiche.secteur)
  loop
    v_codes := v_codes || v_ob.code;
    for v_date in
      select x.periode, x.legale, x.retard_des
        from (
          select to_char(m - interval '1 month', 'YYYY-MM') as periode,
                 app.jour_du_mois(m::date, v_ob.echeance_jour) as legale,
                 null::date as retard_des, p_jusqua as horizon
            from generate_series(v_depuis::timestamp, p_jusqua, interval '1 month') m
           where v_ob.periodicite = 'mensuelle'
          union all
          select to_char(m - interval '1 month', 'YYYY') || '-T'
                   || extract(quarter from m - interval '1 month')::text,
                 app.jour_du_mois(m::date, v_ob.echeance_jour), null, p_jusqua
            from generate_series(v_depuis::timestamp, p_jusqua, interval '1 month') m
           where v_ob.periodicite = 'trimestrielle' and extract(month from m)::int % 3 = 1
          union all
          -- Date civile : l'année déclarée précède celle de l'échéance. Une activité qui a commencé
          -- depuis n'a rien à déclarer pour elle.
          select case when v_ob.propre then to_char(m, 'YYYY')
                      when cardinality(v_ob.echeance_mois) > 1 then to_char(m, 'YYYY-MM')
                      else to_char(m - interval '1 year', 'YYYY') end,
                 app.jour_du_mois(m::date, v_ob.echeance_jour), null, v_annuel
            from generate_series(v_depuis::timestamp, v_annuel, interval '1 month') m
           where v_ob.periodicite not in ('mensuelle', 'trimestrielle')
             and extract(month from m)::int = any (v_ob.echeance_mois)
             and (v_ob.propre or v_fiche.debut_activite is null
                  or v_fiche.debut_activite < date_trunc('year', m))
          union all
          -- Comptée depuis la clôture : rien ne se rattache à une clôture d'avant l'activité.
          select case when cardinality(v_ob.mois_apres_cloture) > 1 then to_char(l.legale, 'YYYY-MM')
                      else a::text end,
                 l.legale,
                 -- Une date prudente ne se dit pas en retard avant la date fixe de la catégorie.
                 (select app.jour_ouvrable(v_juridiction, app.jour_du_mois(
                           make_date(a + 1, c.echeance_mois[1], 1), c.echeance_jour))
                    from app.obligations_derivables(v_juridiction, v_depuis, v_annuel) c
                   where v_ob.exercice_decale and c.exercice_decale = false
                     and v_fiche.categorie_irpp = any (c.categories_irpp)
                   limit 1),
                 v_annuel
            from generate_series(extract(year from v_depuis)::int - 2,
                                 extract(year from v_annuel)::int) a
            cross join lateral (select app.cloture_de_l_exercice(p_tenant, a) as fin) k
            cross join lateral unnest(v_ob.mois_apres_cloture) n
            cross join lateral (
              select app.jour_du_mois((date_trunc('month', k.fin) + make_interval(months => n))::date,
                                      v_ob.echeance_jour) as legale) l
           where v_ob.mois_apres_cloture is not null
             and (v_fiche.debut_activite is null or k.fin >= v_fiche.debut_activite)
        ) x
       -- La fenêtre se juge sur la date LÉGALE : un report qui pousse l'échéance au-delà de
       -- l'horizon doit quand même mettre la ligne à jour.
       where x.legale between v_depuis and x.horizon
         -- Le cabinet a-t-il écarté cette obligation pour cet exercice et ce secteur ?
         and not exists (
           select 1 from collab.obligations_cabinet r
            where r.tenant_id = v_cabinet and r.obligation_code = v_ob.code
              and r.exercice = extract(year from x.legale)::int
              and (r.secteur = '*' or r.secteur = v_fiche.secteur)
              and r.active = false)
         -- Le même impôt déjà fait pour cette période sous l'autre forme, l'autre mode de dépôt ou
         -- l'autre catégorie de revenus (la fiche a changé depuis) : il ne se redemande pas.
         and not exists (
           select 1 from schedule.echeances f
             join ref.fiscal_obligations o on o.jurisdiction = v_juridiction and o.code = f.kind
            where f.tenant_id = p_tenant and f.period = x.periode and f.status = 'fait'
              and split_part(f.kind, '_', 1) = split_part(v_ob.code, '_', 1)
              and (o.mode_depot <> v_fiche.mode_depot
                   or o.forme_juridique <> v_fiche.forme_juridique
                   or (o.code <> v_ob.code and o.categories_irpp is not null
                       and v_ob.categories_irpp is not null)))
    loop
      -- La date retenue : report du cabinet, sinon d'ALGORIA, sinon le premier jour ouvrable à
      -- partir de la date légale, quand cette obligation l'admet.
      v_echeance := null;
      v_motif := null;
      v_source := null;
      select r.nouvelle_date, r.motif, r.source into v_rep
        from collab.reports_echeance_cabinet r
       where v_cabinet is not null and r.tenant_id = v_cabinet
         and r.obligation_code = v_ob.code and r.periode = v_date.periode and r.retire_le is null;
      if found then
        v_echeance := v_rep.nouvelle_date;
        v_origine  := 'report_cabinet';
        v_motif    := v_rep.motif;
        v_source   := v_rep.source;
      else
        select r.nouvelle_date, r.motif, r.source into v_rep
          from ref.reports_echeance r
         where r.jurisdiction = v_juridiction
           and r.obligation_code = v_ob.code and r.periode = v_date.periode and r.retire_le is null;
        if found then
          v_echeance := v_rep.nouvelle_date;
          v_origine  := 'report_algoria';
          v_motif    := v_rep.motif;
          v_source   := v_rep.source;
        else
          v_echeance := case when v_ob.report_jour_ouvrable
                             then app.jour_ouvrable(v_juridiction, v_date.legale)
                             else v_date.legale end;
          v_origine  := case when v_echeance = v_date.legale then 'loi' else 'jour_ouvrable' end;
        end if;
      end if;

      insert into schedule.echeances
        (tenant_id, kind, label, period, due_date, pack_version_id,
         date_legale, date_origine, report_motif, report_source, retard_des)
      values (p_tenant, v_ob.code, v_ob.libelle, v_date.periode, v_echeance, v_pack,
              v_date.legale, v_origine, v_motif, v_source, v_date.retard_des)
      on conflict (tenant_id, kind, period) do update
        set due_date        = excluded.due_date,
            label           = excluded.label,
            pack_version_id = excluded.pack_version_id,
            date_legale     = excluded.date_legale,
            date_origine    = excluded.date_origine,
            report_motif    = excluded.report_motif,
            report_source   = excluded.report_source,
            retard_des      = excluded.retard_des
        where schedule.echeances.status <> 'fait';
      v_posees := v_posees || (v_ob.code || '|' || v_date.periode);
      v_n := v_n + 1;
    end loop;
  end loop;

  -- Ce que la fiche ne retient plus (le dépôt passe du papier à l'électronique, la clôture ou la
  -- catégorie change) sort du calendrier, sauf ce qui est fait ou porte un dépôt.
  delete from schedule.echeances s
   using app.obligations_derivables(v_juridiction, v_depuis, v_annuel) o
   where s.tenant_id = p_tenant and s.status <> 'fait' and o.code = s.kind
     and coalesce(s.date_legale, s.due_date) >= v_depuis
     and (s.kind <> all (v_codes)
          or (o.periodicite not in ('mensuelle', 'trimestrielle')
              and coalesce(s.date_legale, s.due_date) <= v_annuel
              and s.kind || '|' || s.period <> all (v_posees)))
     and not app.echeance_a_un_depot(s.id);

  -- Une obligation de TVA d'un dossier devenu (ou déclaré) non assujetti sort
  -- du calendrier, sauf ce qui est fait (ANO-LIVE-007).
  if coalesce(v_fiche.regime_tva, '') = 'non_assujetti' then
    delete from schedule.echeances s
     where s.tenant_id = p_tenant and s.status <> 'fait'
       and exists (select 1 from ref.fiscal_obligations o
                    where o.jurisdiction = v_juridiction and o.code = s.kind
                      and o.exige_assujettissement_tva)
       and not app.echeance_a_un_depot(s.id);
  end if;

  -- Ce que le cabinet a écarté depuis sort du calendrier, sauf ce qui est fait.
  delete from schedule.echeances s
   where s.tenant_id = p_tenant and s.status <> 'fait'
     and coalesce(s.date_legale, s.due_date) >= v_depuis
     and exists (
       select 1 from collab.obligations_cabinet r
        where r.tenant_id = v_cabinet and r.obligation_code = s.kind
          and r.exercice = extract(year from coalesce(s.date_legale, s.due_date))::int
          and (r.secteur = '*' or r.secteur = v_fiche.secteur)
          and r.active = false)
     and not app.echeance_a_un_depot(s.id);

  update schedule.echeances set status = 'en_retard'
   where tenant_id = p_tenant and status = 'a_venir' and greatest(due_date, retard_des) < v_jour;
  update schedule.echeances set status = 'a_venir'
   where tenant_id = p_tenant and status = 'en_retard' and greatest(due_date, retard_des) >= v_jour;

  return jsonb_build_object('generees', v_n, 'raison',
    case when 'cloture' = any (v_manque) then 'fiche.cloture_absente'
         when 'categorie' = any (v_manque) then 'fiche.categorie_irpp_absente' end);
end
$$;

-- --- 5. Le calendrier de la comptabilité ---------------------------------------------------------

create or replace function public.cabinet_calendrier_lire(
  p_cabinet uuid, p_exercice integer, p_secteur text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_juridiction text;
  v_resultat    jsonb;
begin
  if p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;
  select jurisdiction into v_juridiction from identity.organizations where id = p_cabinet;

  with mandats as (
    select e.pme_org_id, f.secteur
      from identity.engagements e
      left join lateral (
        select x.secteur
          from identity.fiches_fiscales x
         where x.tenant_id = e.pme_org_id and x.valid_to is null
         order by x.valid_from desc limit 1) f on true
     where e.cabinet_org_id = p_cabinet and e.status = 'actif'
       and e.starts_on <= current_date and (e.ends_on is null or e.ends_on >= current_date)
       and (p_secteur = '*' or f.secteur = p_secteur)
  ),
  vises as (
    select s.code, s.etat, s.manque
      from mandats m
      cross join lateral app.obligations_du_dossier(
        m.pme_org_id, make_date(p_exercice, 1, 1), make_date(p_exercice, 12, 31)) s
  ),
  du_pack as (
    select o.code, o.libelle, o.periodicite, o.echeance_jour, o.echeance_mois,
           o.mois_apres_cloture, o.regle, o.texte_source, o.article, o.seuil, false as propre,
           '*'::text as secteur,
           o.forme_juridique, o.mode_depot, o.regime,
           (select count(*) from vises v where v.code = o.code and v.etat = 'retenue') as mandats,
           (select count(*) from vises v where v.code = o.code and v.etat = 'a_preciser') as a_preciser,
           (select coalesce(jsonb_agg(distinct m), '[]'::jsonb)
              from vises v, unnest(v.manque) m where v.code = o.code) as manque
      from app.obligations_derivables(
             v_juridiction, make_date(p_exercice, 1, 1), make_date(p_exercice, 12, 31)) o
  ),
  propres as (
    select 'CAB:' || p.id::text as code, p.libelle, p.periodicite, p.echeance_jour,
           case when p.echeance_mois is not null then array[p.echeance_mois]::smallint[] end,
           null::smallint[], p.regle, null::text as texte_source, null::text as article,
           null::numeric as seuil, true as propre,
           p.secteur,
           null::text as forme_juridique, null::text as mode_depot, null::text as regime,
           (select count(*) from mandats m
             where p.secteur = '*' or m.secteur = p.secteur) as mandats,
           0::bigint as a_preciser, '[]'::jsonb as manque
      from collab.obligations_propres p
     where p.tenant_id = p_cabinet and p.active
       and (p.secteur = '*' or p.secteur = p_secteur)
  ),
  toutes as (
    select * from du_pack union all select * from propres
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', t.code,
           'libelle', t.libelle,
           'periodicite', t.periodicite,
           'echeanceJour', t.echeance_jour,
           'echeanceMois', t.echeance_mois,
           'moisApresCloture', t.mois_apres_cloture,
           'regle', t.regle,
           'texteSource', t.texte_source,
           'article', t.article,
           'seuil', t.seuil,
           'propre', t.propre,
           'secteur', t.secteur,
           'formeJuridique', t.forme_juridique,
           'modeDepot', t.mode_depot,
           'regime', t.regime,
           'mandats', t.mandats,
           'aPreciser', t.a_preciser,
           'manque', t.manque,
           'active', coalesce(r.active, true),
           'rappelJours', coalesce(r.rappel_jours,
             (select column_default::integer from information_schema.columns
               where table_schema = 'collab' and table_name = 'obligations_cabinet'
                 and column_name = 'rappel_jours')),
           'regle_par_le_cabinet', r.tenant_id is not null)
           order by t.propre, t.periodicite, t.libelle, t.forme_juridique, t.mode_depot), '[]'::jsonb)
    into v_resultat
    from toutes t
    left join collab.obligations_cabinet r
      on r.tenant_id = p_cabinet and r.obligation_code = t.code
     and r.exercice = p_exercice and r.secteur = p_secteur;

  return v_resultat;
end $$;

-- --- 6. Une échéance propre à la comptabilité, jusqu'au dernier jour du mois ---------------------

alter table collab.obligations_propres
  drop constraint obligations_propres_echeance_jour_check,
  add constraint obligations_propres_echeance_jour_check check (echeance_jour between 1 and 31);

create or replace function public.cabinet_obligation_propre_creer(
  p_cabinet uuid, p_libelle text, p_periodicite text, p_jour integer, p_mois integer,
  p_regle text, p_secteur text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;
  if nullif(btrim(p_libelle), '') is null or nullif(btrim(p_regle), '') is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_jour is null or p_jour not between 1 and 31 then
    raise exception 'refus.obligation.jour_hors_bornes' using errcode = '22023';
  end if;
  if (p_periodicite = 'annuelle') and (p_mois is null or p_mois not between 1 and 12) then
    raise exception 'refus.obligation.mois_a_dire' using errcode = '22023';
  end if;
  insert into collab.obligations_propres (tenant_id, libelle, periodicite, echeance_jour, echeance_mois, regle, secteur)
  values (p_cabinet, btrim(p_libelle), p_periodicite, p_jour, p_mois, btrim(p_regle), coalesce(nullif(btrim(p_secteur), ''), '*'))
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'cabinet.obligation_propre', 'collab', 'obligations_propres', v_id,
          jsonb_build_object('libelle', p_libelle, 'periodicite', p_periodicite, 'jour', p_jour,
                             'mois', p_mois, 'secteur', p_secteur));
  return jsonb_build_object('id', v_id);
end $$;

commit;
