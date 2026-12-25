-- Meeting minutes are recognised by the titles they commonly print (25 December 2026).
--
-- WHAT WAS WRONG : the titles of the minutes were stored in one wording only (« Procès-verbal de
-- l'assemblée générale ordinaire »). « PROCÈS-VERBAL / ASSEMBLÉE GÉNÉRALE ORDINAIRE » or
-- « PROCÈS-VERBAL DE RÉUNION / DE L'ASSEMBLÉE GÉNÉRALE ORDINAIRE » named no grid, and the smaller
-- heading « Feuille de présence », further down the page, gave the document its type.
--
-- WHAT THIS MIGRATION SETS : the usual wordings, for the ordinary meeting, the extraordinary one
-- and the board. The comparison already ignores case, accents and blanks (`grilleDuTitre`).
-- REPLAY (R11) : no clock.

begin;

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', o.code, f.debut || ' ' || o.organe,
       'pratique : titre imprimé en tête d''un procès-verbal (pièces fictives, 25 décembre 2026)',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (
   values
    -- le début du titre, et l'article que son organe prend
    ('Procès-verbal', ''), ('PV', ''),
    ('Procès-verbal', 'd'), ('PV', 'd'),
    ('Procès-verbal', 'de'), ('PV', 'de'),
    ('Procès-verbal de réunion', 'de'), ('PV de réunion', 'de'),
    ('Procès-verbal de la réunion', 'de'), ('PV de la réunion', 'de'),
    ('Procès-verbal des délibérations', 'de'), ('PV des délibérations', 'de'),
    ('Procès-verbal de délibération', 'de')
 ) as f (debut, article)
  join (
   values
    ('pv_ago', '', 'assemblée générale ordinaire'),
    ('pv_ago', 'd', 'd''assemblée générale ordinaire'),
    ('pv_ago', 'de', 'de l''assemblée générale ordinaire'),
    ('pv_age', '', 'assemblée générale extraordinaire'),
    ('pv_age', 'd', 'd''assemblée générale extraordinaire'),
    ('pv_age', 'de', 'de l''assemblée générale extraordinaire'),
    ('pv_conseil_administration', '', 'conseil d''administration'),
    ('pv_conseil_administration', 'd', 'de conseil d''administration'),
    ('pv_conseil_administration', 'de', 'du conseil d''administration')
 ) as o (code, article, organe) on o.article = f.article
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;

commit;
