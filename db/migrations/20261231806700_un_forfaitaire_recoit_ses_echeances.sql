-- ======================================================================
--  Un forfaitaire reçoit ses échéances à lui (30 décembre 2026).
--
--  Il dépose ses retenues et son FOPROLOS au trimestre. Le calendrier lui donnait les dates du mois,
--  et trois déclarations qu'il ne doit pas : la TVA, la TCL et la TFP.
--
--  - Retenues et FOPROLOS au trimestre : notes communes 15/2011 et 27/2016 ; code de l'IRPP et de
--    l'IS, art. 52-IV ; loi n° 77-54, art. 3 (complété par l'art. 57-8 du décret-loi n° 2022-79).
--  - Ni TVA ni TCL : l'impôt forfaitaire libère de l'une et comprend l'autre (code de l'IRPP et de
--    l'IS, art. 44 quater ; code de la fiscalité locale, art. 39-IV).
--  - Pas de TFP : note commune 5/2015.
--
--  Le régime de l'article 62-III ter (registre simplifié) déclare tout au trimestre, TVA comprise,
--  sur un seul imprimé. Malica prépare la TVA au mois : ses lignes sortent du calendrier au lieu d'y
--  paraître actives sans jamais donner d'échéance. Les dates du mois, plus proches, restent.
--
--  REJEU (R11) : aucune horloge n'écrit dans `ref`.
-- ======================================================================

begin;

alter table ref.fiscal_obligations
  add column regime_exclu text,
  add column non_suivie   text check (btrim(non_suivie) <> '');
comment on column ref.fiscal_obligations.regime_exclu is
  'Vise tous les régimes d''imposition sauf celui-là.';
comment on column ref.fiscal_obligations.non_suivie is
  'Pourquoi Malica ne la suit pas : elle ne paraît alors dans aucun calendrier. Vide : suivie.';

update ref.fiscal_obligations
   set forme_juridique = 'physique', regime = 'forfaitaire',
       echeance_regle = '15 premiers jours du mois suivant chaque trimestre civil ; pour le transport '
         || 'de personnes, chaque semestre (janvier et juillet)'
 where jurisdiction = 'TN' and code = 'RS_FORF_TRIM';

insert into ref.fiscal_obligations
  (jurisdiction, code, libelle, periodicite, echeance_jour, echeance_regle, forme_juridique, regime,
   texte_source, article, valid_from, document_type)
select o.jurisdiction, 'FOPROLOS_FORF_TRIM', f.libelle, o.periodicite, o.echeance_jour,
       o.echeance_regle, o.forme_juridique, o.regime, f.texte_source, f.article, o.valid_from,
       o.document_type
  from ref.fiscal_obligations o
  join ref.fiscal_obligations f on f.jurisdiction = o.jurisdiction and f.code = 'FOPROLOS_PP'
 where o.jurisdiction = 'TN' and o.code = 'RS_FORF_TRIM';

insert into ref.labels (ns, key, locale, value)
select l.ns, 'FOPROLOS_FORF_TRIM', l.locale, l.value
  from ref.labels l
 where l.ns in ('fiscal_obligation', 'fiscal_obligation_court') and l.key = 'FOPROLOS_PP';

update ref.fiscal_obligations
   set regime_exclu = 'forfaitaire'
 where jurisdiction = 'TN' and code in ('TVA_PP', 'TCL_PP', 'TFP_PP');

update ref.fiscal_obligations o
   set non_suivie = v.raison
  from (values
    ('TCL_TRIM', 'Régime de l''article 62-III ter : un seul imprimé au trimestre, TVA comprise, et Malica prépare la TVA au mois.'),
    ('TFP_TRIM', 'Régime de l''article 62-III ter : un seul imprimé au trimestre, TVA comprise, et Malica prépare la TVA au mois.'),
    ('RS_TAXI_SEM', 'La fiche ne dit pas le transport de personnes : la règle du trimestre le rappelle.')
  ) v(code, raison)
 where o.jurisdiction = 'TN' and o.code = v.code;

CREATE OR REPLACE FUNCTION app.obligations_derivables(p_juridiction text, p_du date, p_au date)
 RETURNS TABLE(code text, libelle text, periodicite text, echeance_jour integer, echeance_mois smallint[], mois_apres_cloture smallint[], regle text, texte_source text, article text, forme_juridique text, mode_depot text, regime text, seuil numeric, report_jour_ouvrable boolean, exercice_decale boolean, categories_irpp text[], obligation ref.fiscal_obligations)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
     and o.non_suivie is null
     and (o.periodicite in ('mensuelle', 'trimestrielle')
          or o.echeance_mois is not null or o.mois_apres_cloture is not null
          or delai.valeur_num is not null)
     and o.valid_from <= p_au
     and (o.valid_to is null or o.valid_to > p_du)
$function$;

CREATE OR REPLACE FUNCTION app.obligations_du_dossier(p_dossier uuid, p_du date, p_au date)
 RETURNS TABLE(code text, etat text, manque text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
           (d.obligation).regime_exclu, (d.obligation).regime_si_physique, (d.obligation).imposition_societe,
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
       -- La règle générale vaut tant que la fiche ne dit pas le régime qui en dispense.
       and (r.regime_exclu is null or f.regime is distinct from r.regime_exclu)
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
$function$;

CREATE OR REPLACE FUNCTION plateforme.calendrier_lire(p_juridiction text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'regle', (select jsonb_build_object('joursRepos', c.jours_repos,
                                        'reportJourOuvrable', c.report_jour_ouvrable,
                                        'source', c.source)
                from ref.calendrier_juridiction c where c.jurisdiction = p_juridiction),
    'joursFeries', (select coalesce(jsonb_agg(jsonb_build_object(
                       'id', f.id, 'mois', f.mois, 'jour', f.jour, 'le', f.le,
                       'libelle', f.libelle, 'source', f.source)
                       order by coalesce(f.le, make_date(2000, f.mois, f.jour)) nulls last, f.libelle),
                     '[]'::jsonb)
                      from ref.jours_feries f
                     where f.jurisdiction = p_juridiction and f.valid_to is null
                       and (f.le is null or f.le >= date_trunc('year', current_date)::date)),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', r.id, 'code', r.obligation_code,
                   'libelle', (select o.libelle from ref.fiscal_obligations o
                                where o.jurisdiction = r.jurisdiction and o.code = r.obligation_code
                                order by o.valid_from desc limit 1),
                   'periode', r.periode, 'nouvelleDate', r.nouvelle_date,
                   'motif', r.motif, 'source', r.source)
                   order by r.nouvelle_date desc), '[]'::jsonb)
                  from ref.reports_echeance r
                 where r.jurisdiction = p_juridiction and r.retire_le is null),
    'obligations', (select coalesce(jsonb_agg(distinct jsonb_build_object(
                       'code', o.code, 'libelle', o.libelle, 'periodicite', o.periodicite)), '[]'::jsonb)
                      from ref.fiscal_obligations o
                     where o.jurisdiction = p_juridiction and o.echeance_jour is not null
                       and o.non_suivie is null
                       and o.periodicite in ('mensuelle', 'trimestrielle', 'annuelle')
                       and (o.valid_to is null or o.valid_to > current_date)));
end
$function$;

commit;
