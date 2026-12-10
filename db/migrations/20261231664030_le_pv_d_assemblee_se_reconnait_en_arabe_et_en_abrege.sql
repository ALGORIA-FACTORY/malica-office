-- Le procès-verbal d'une assemblée se reconnaît aussi à son titre arabe et à son titre abrégé.
--
-- Constat (dirigeant, 9 décembre 2026, 21 h 08 : « comment je peux identifier un PV d'AGE ? ») :
-- le PV d'AGE et le PV d'AGO n'étaient désignés que par deux formes françaises chacun
-- (`20261231420100`). Un PV titré en arabe, « PV de l'AGE » ou « Procès-verbal de la réunion de
-- l'assemblée générale extraordinaire » ne désignait rien : la pièce retombait sur le dossier
-- choisi à la capture.
--
-- Formes ajoutées (pratique : titre imprimé en tête de la pièce) :
--   - abrégées : « PV de l'assemblée générale … », « PV de l'AGE / l'AGO », « Procès-verbal de
--     l'AGE / l'AGO » ;
--   - longues : « Procès-verbal de la réunion de l'assemblée générale … » ;
--   - arabes : les termes du Code des sociétés commerciales, ceux que la grille lit déjà dans le
--     corps (`reperes_ar` de `type_assemblee`, `20261105110000`), avec et sans article.
--     À RELIRE sur des PV arabes réels par un relecteur arabe (INCERTAIN tant que non relu).
--
-- Même garde que les formes existantes : un titre est une ligne de la PREMIÈRE page qui commence
-- par la forme ; la forme la plus longue l'emporte ; deux grilles à égalité ne désignent rien.
-- Additif : que des formes, lues par `ref_valeurs_des_domaines_v`.

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', f.code, f.forme,
       'pratique : titre imprimé en tête de la pièce (formes arabes à relire sur pièces réelles)',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('pv_age', 'PV de l''assemblée générale extraordinaire'),
   ('pv_age', 'PV de l''AGE'),
   ('pv_age', 'Procès-verbal de l''AGE'),
   ('pv_age', 'Procès-verbal de la réunion de l''assemblée générale extraordinaire'),
   ('pv_age', 'محضر الجلسة العامة الخارقة للعادة'),
   ('pv_age', 'محضر جلسة عامة خارقة للعادة'),
   ('pv_ago', 'PV de l''assemblée générale ordinaire'),
   ('pv_ago', 'PV de l''AGO'),
   ('pv_ago', 'Procès-verbal de l''AGO'),
   ('pv_ago', 'Procès-verbal de la réunion de l''assemblée générale ordinaire'),
   ('pv_ago', 'محضر الجلسة العامة العادية'),
   ('pv_ago', 'محضر جلسة عامة عادية')
 ) as f(code, forme)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;
