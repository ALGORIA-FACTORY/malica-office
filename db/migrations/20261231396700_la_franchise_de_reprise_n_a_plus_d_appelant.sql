-- La franchise de reprise n'a plus d'appelant (lot P4, règle simple du 28 novembre 2026, R6, D4).
--
-- La comptabilité prend un client en charge à la FRONTIÈRE de sa période payée : aucune franchise,
-- aucune garde de forfait. `acces_repondre`, `acces_changer_offre` et `acces_descente_repondre`
-- (migration 20261231396500) n'écrivent plus `franchise_ht` ni `franchise_jusqu_au`, et rien d'autre
-- ne calculait cette franchise. La fonction est supprimée ; les colonnes restent, lues par les vues
-- `periodes_v` et `prix_du_cycle` pour les lignes d'avant la règle (aucune réécriture d'histoire).
--
-- Reste à supprimer par les lots qui en ont la charge, une fois `forfait_dit_ce_qui_reste_du` revu :
-- `facturation.ecart_de_montee` (appelée par ce déclencheur) et les colonnes de franchise.

begin;

drop function facturation.franchise_de_reprise(uuid, numeric, numeric, date);

commit;
