-- La zone que le moteur signale se relit en grand, une fois allumée (livrée éteinte).
--
-- Une remise globale imprimée sans total brut ne se prouve pas : le moteur désigne la zone à relire
-- (`demande_relecture_fhd`), et rien ne lisait sa demande. Elle s'inscrit désormais au parcours de la
-- pièce. À 1, le second lecteur LOCAL relit la zone et la rangée au-dessus à `lecture.cote_de_relecture`,
-- dans la limite de `lecture.relecture_cases_max` ; rien ne sort du serveur. À 0, rien ne se relit.
--
-- _Gardé par_ apps/api/src/malica/lecture/relecture-haute-definition.test.ts.

insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, 'lecture.relecture_haute_definition', 0,
       'Convention technique de lecture (25 décembre 2026) — 1 : la zone que le moteur signale est '
       'relue en grand par le second lecteur local, et gardée seulement si elle prouve les lignes '
       'sans rien perdre ; 0 : la demande s''inscrit au parcours, rien ne se relit',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN';
