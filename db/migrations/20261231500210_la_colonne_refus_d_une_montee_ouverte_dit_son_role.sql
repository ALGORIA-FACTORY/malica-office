-- RS-8 : `facturation.montees_ouvertes.refus` n'est pas une redondance de la file à régulariser : on le dit.
--
-- Question posée. Quand `periode_payee_ouvrir` échoue, le refus s'écrit dans `montees_ouvertes.refus` ET (via
-- `a_regulariser_inscrire`) dans la file que la tour liste ; aucune fonction ni vue ne relit la colonne. Faut-il
-- la retirer, ou l'exposer à la tour ?
--
-- Relevé (grep des migrations, de l'API, du web et du socle, et des dépendances de la base) :
--   - AUCUNE fonction ne relit la valeur : les fonctions ne testent que l'EXISTENCE de la ligne
--     (`une_montee_payee_s_ouvre` : « déjà ouverte » ; `demandes_a_retirer`) ; ni vue, ni API, ni web ;
--     trois épreuves la lisent (`la-montee-se-paie-avant-de-s-ouvrir`, `la-facture-est-le-devis-fige`,
--     `la-montee-se-chiffre-comme-elle-se-facture`) ;
--   - elle n'est PAS entièrement doublée par la file : le paiement d'une demande remplacée écrit
--     `refus = 'demande_remplacee'` sans ligne à régulariser (`periode_payee_ouvrir` : l'argent devient un solde
--     créditeur, dont l'audit `paiement.trop_percu` redit le motif) ; les lignes `demande_perimee` écrites par
--     20261231392500 sont dans le même cas : hors de l'audit, la colonne est la seule trace de la raison ;
--   - elle porte la structure : `montee_ouverte_ou_refusee` exige `(forfait_id is null) <> (refus is null)` et
--     la clé primaire `montee_id` fait de la ligne le marqueur « cette montée a été traitée » ; `refus` est ce
--     qui distingue la montée refusée de la montée ouverte ;
--   - la file à régulariser est un état qui se CLÔT (`paiements_regularises`) ; `montees_ouvertes` est un
--     journal en ajout seul (`app.deny_mutation`) : la cause de l'échec au moment où il a eu lieu y reste, même
--     une fois la ligne régularisée ;
--   - la retirer exigerait de redéfinir le CHECK et les fonctions en vigueur qui l'écrivent
--     (`une_montee_payee_s_ouvre`, `periode_payee_ouvrir`), et de perdre la cause des lignes déjà écrites :
--     un risque, pour aucun gain ; rien ne casse à la garder.
--
-- Décision : on la GARDE, sans nouvelle exposition à la tour (la file à régulariser est sa source ; une seconde
-- lecture serait un doublon). Cette migration ne change aucune donnée ni aucune fonction : elle écrit la raison
-- dans le schéma, pour que la prochaine revue ne la retire pas par erreur.

begin;

comment on table facturation.montees_ouvertes is
  'Journal en ajout seul du traitement de chaque montée payée : une ligne = montée traitée, ouverte (forfait_id) ou refusée (refus). La file à régulariser (paiements_a_regulariser) est l''état à clore que lit la tour ; ce journal garde la cause au moment de l''échec.';

comment on column facturation.montees_ouvertes.refus is
  'Clé du refus à l''ouverture (ou demande_remplacee / demande_perimee). Aucune fonction ne relit sa valeur : seule l''existence de la ligne compte, et le CHECK montee_ouverte_ou_refusee en fait ce qui distingue la montée refusée de la montée ouverte. Trace durable de la cause ; pour une demande remplacée, aucune ligne à régulariser n''existe (seul l''audit paiement.trop_percu redit le motif). RS-8 : gardée à dessein, voir 20261231500210.';

commit;
