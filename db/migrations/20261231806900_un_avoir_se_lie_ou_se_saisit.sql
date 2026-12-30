-- Un avoir se lie à sa facture, ou la comptabilité le saisit (30 décembre 2026).
--
-- Le réglage « Traitement d'un avoir » proposait un troisième choix, l'avoir libre, que rien
-- n'appliquait : l'avoir restait à saisir, exactement comme avec « refusé par le Socle ». Le choix
-- s'en va. Une décision qui le portait ne vaut plus (`app.decisions_en_vigueur` ne rend que ce que le
-- référentiel connaît) : le réglage par défaut reprend, l'avoir lié à sa facture (code de la TVA,
-- art. 9, point 5). La décision reste dans l'historique.
--
-- REJEU (R11) : supprimer deux fois ne change rien.

begin;

delete from ref.labels
 where ns = 'reglage_comptable_option' and key = 'avoirs.traitement:libre';
delete from ref.reglages_comptables_options
 where reglage = 'avoirs.traitement' and code = 'libre';

commit;
