-- Un avoir motivé par un impayé se signale (NC 03 § 25, `ref.entry_controls` REVENU_NON_ANNULABLE).
--
-- Le contrôle existait en base et rien ne le lisait. Ces formes disent qu'un client n'a pas payé ;
-- `apps/api/src/scan/controles-d-ecriture.ts` les cherche dans le motif et les lignes d'un avoir de
-- vente. Il signale : la comptabilité garde le dernier mot.
--
-- _Gardé par_ apps/api/src/les-ventes-par-nature-et-les-avoirs-lies.test.ts.

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'defaut_de_recouvrement', 'impaye', f.forme,
       'pratique : mots d''un défaut de recouvrement (NC 03 § 25), à relire sur pièces réelles',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('impayé'), ('impayée'), ('impayés'), ('impayées'), ('non paiement'), ('non payé'), ('non payée'),
   ('défaut de paiement'), ('non recouvrement'), ('non recouvrable'), ('irrécouvrable'),
   ('irrécouvrables'), ('créance douteuse'), ('client douteux'), ('insolvable'), ('insolvabilité'),
   ('عدم الدفع'), ('عدم الخلاص'), ('غير خالصة'), ('غير قابلة للاستخلاص'), ('تعذر الاستخلاص')
 ) as f(forme)
 where p.jurisdiction = 'TN'
on conflict do nothing;
