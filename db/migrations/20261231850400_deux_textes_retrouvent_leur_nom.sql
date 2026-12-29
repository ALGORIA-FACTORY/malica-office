-- Deux textes du corpus retrouvent leur nom.
--
-- Le décret-loi de finances de novembre 2022 est rangé sous `DECRET_LOI_FINANCES_NOV-2022` ; son nom
-- était inscrit sous une clé sans l'année, qu'aucun article ne porte. Le recueil des textes non
-- incorporés n'avait pas de nom. Malica citait donc ces articles par leur seul code technique.
--
-- Le titre du recueil est celui de sa page de titre (DGELF, mis à jour au 1er avril 2017, PDF officiel
-- de finances.gov.tn), relu le 11 novembre 2026. Son nom arabe reste à relire dans une édition arabe.
-- Une ligne déjà juste n'est pas touchée.

begin;

update legal.corpus_noms
   set code = 'DECRET_LOI_FINANCES_NOV-2022'
 where code = 'DECRET_LOI_FINANCES_NOV'
   and not exists (select 1 from legal.corpus_noms where code = 'DECRET_LOI_FINANCES_NOV-2022');

update legal.corpus_noms
   set nom_fr = 'recueil des textes relatifs aux droits et taxes non incorporés dans les codes fiscaux'
 where code = 'RECUEIL' and nom_fr is null;

commit;
