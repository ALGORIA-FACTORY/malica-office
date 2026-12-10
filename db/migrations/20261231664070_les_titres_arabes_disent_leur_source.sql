-- Les titres arabes disent leur source : vérifiée, ou à relire.
--
-- Demande du dirigeant (9 décembre 2026, 23 h 35 : « titres arabes à la perfection »). Chaque
-- forme arabe de `grille_du_titre` a été cherchée dans les sources tunisiennes le 9 décembre 2026
-- (Code des sociétés commerciales en arabe et états financiers publiés, cmf.tn ; fiches de
-- l'administration, idaraty.tn ; cahiers des charges publics, pm.gov.tn). Ce qui en ressort :
--   - VÉRIFIÉES : la source est écrite sur la forme ;
--   - VARIANTES attestées, AJOUTÉES : « بطاقة التعريف الجبائية » (féminin, idaraty.tn),
--     « العقد التأسيسي » (statuts, CSC art. 131), « تصريح ثلاثي للموظفين والأجور » (formulaire
--     CNSS, idaraty.tn), « مضمون السجل التجاري » (idaraty.tn), « وصل تسلم » (pm.gov.tn) ;
--   - NON TROUVÉES : gardées (aucune ne désigne une autre grille), marquées « à relire » sur pièces
--     réelles. INCERTAIN tant qu'un lecteur arabe ne les a pas vues sur une vraie pièce.
-- Les sites legislation.tn et finances.gov.tn n'ont pas pu être lus (robots.txt) : à recouper.
-- Aucune forme n'est retirée ; seule la source change, et des formes s'ajoutent.

update ref.formes_des_valeurs f
   set source = v.source
  from (values
    ('bilan', 'الموازنة', 'texte : CSC art. 13 (version arabe) ; états financiers publiés, cmf.tn (vu le 9 déc. 2026)'),
    ('etat_flux_tresorerie', 'جدول التدفقات النقدية', 'texte : états financiers publiés, cmf.tn (vu le 9 déc. 2026)'),
    ('etat_resultat', 'قائمة النتائج', 'texte : états financiers publiés, cmf.tn (vu le 9 déc. 2026)'),
    ('extrait_rne', 'مضمون من السجل الوطني للمؤسسات', 'pratique : fiche RNE, idaraty.tn (mise à jour 13 oct. 2026)'),
    ('pv_age', 'محضر الجلسة العامة الخارقة للعادة', 'texte : CSC art. 131 et 169 (version arabe), cmf.tn (vu le 9 déc. 2026)'),
    ('pv_age', 'محضر جلسة عامة خارقة للعادة', 'texte : CSC art. 131 et 169 (version arabe), cmf.tn (vu le 9 déc. 2026)'),
    ('pv_ago', 'محضر الجلسة العامة العادية', 'texte : CSC art. 126 et 169 (version arabe), cmf.tn (vu le 9 déc. 2026)'),
    ('pv_ago', 'محضر جلسة عامة عادية', 'texte : CSC art. 126 et 169 (version arabe), cmf.tn (vu le 9 déc. 2026)'),
    ('bulletin_paie', 'بطاقة خلاص', 'texte : Code du travail art. 139 à 149 « بطاقة الخلاص » (source secondaire, vu le 9 déc. 2026)'),
    ('bulletin_paie', 'بطاقة الخلاص', 'texte : Code du travail art. 139 à 149 « بطاقة الخلاص » (source secondaire, vu le 9 déc. 2026)'),
    ('bon_livraison', 'وصل تسليم', 'pratique : cahiers des charges publics, pm.gov.tn (vu le 9 déc. 2026)'),
    ('statuts', 'القانون الأساسي', 'pratique : fiche RNE, idaraty.tn (vu le 9 déc. 2026)')
  ) as v(code, forme, source)
 where f.domaine = 'grille_du_titre' and f.code = v.code and f.forme = v.forme;

update ref.formes_des_valeurs
   set source = 'pratique supposée : forme arabe non trouvée dans les sources consultées le 9 déc. 2026, à relire sur pièces réelles'
 where domaine = 'grille_du_titre'
   and forme ~ '[ء-ي]'
   and source not like 'texte :%'
   and source not like 'pratique : fiche%'
   and source not like 'pratique : cahiers%';

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', f.code, f.forme, f.source, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('carte_identification_fiscale', 'بطاقة التعريف الجبائية', 'pratique : fiche RNE, idaraty.tn (mise à jour 2 janv. 2026)'),
   ('statuts', 'العقد التأسيسي', 'texte : CSC art. 131 (version arabe), cmf.tn (vu le 9 déc. 2026)'),
   ('declaration_cnss_trimestrielle', 'تصريح ثلاثي للموظفين والأجور', 'pratique : formulaire CNSS, idaraty.tn (vu le 9 déc. 2026)'),
   ('extrait_rne', 'مضمون السجل التجاري', 'pratique : fiche de traduction de l''extrait RNE, idaraty.tn (mise à jour 13 oct. 2026)'),
   ('bon_reception', 'وصل تسلم', 'pratique : cahiers des charges publics, pm.gov.tn (vu le 9 déc. 2026)')
 ) as f(code, forme, source)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;
