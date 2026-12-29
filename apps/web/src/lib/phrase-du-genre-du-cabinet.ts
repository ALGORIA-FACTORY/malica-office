import type { MessageKey } from "@/i18n";

/**
 * Le genre de la base → la phrase de la personne. Un genre inconnu prend une
 * phrase générique : l'écran ne montre jamais un code.
 */
export const PHRASE_DU_GENRE_DU_CABINET: Record<string, MessageKey> = {
  "piece.partagee": "cab.notif.kind.piece.partagee",
  "piece.captured": "cab.notif.kind.piece.captured",
  "piece.read": "cab.notif.kind.piece.read",
  "piece.validee": "cab.notif.kind.piece.validee",
  "piece.retournee": "cab.notif.kind.piece.retournee",
  "piece.precisee": "cab.notif.kind.piece.precisee",
  "piece.vis_changed": "cab.notif.kind.piece.vis_changed",
  "piece.articles_projected": "cab.notif.kind.piece.articles_projected",
  "ecriture.proposed": "cab.notif.kind.ecriture.proposed",
  "ecriture.booked": "cab.notif.kind.ecriture.booked",
  "ecriture.validee": "cab.notif.kind.ecriture.validee",
  "ecriture.retournee": "cab.notif.kind.ecriture.retournee",
  "conseil.arbitrage": "cab.notif.kind.conseil.arbitrage",
  "conseil.repondu": "cab.notif.kind.conseil.repondu",
  "conseil.decide": "cab.notif.kind.conseil.decide",
  "mandat.propose": "cab.notif.kind.mandat.propose",
  "mandat.accepte": "cab.notif.kind.mandat.accepte",
  "mandat.refuse": "cab.notif.kind.mandat.refuse",
  // Recette du 20 octobre 2026 : la révocation n'arrivait pas chez le cabinet.
  "mandat.revoque": "cab.notif.kind.mandat.revoque",
  // Changement de comptabilité (7.3) : l'ancienne prévenue, la nouvelle invitée
  // à informer son confrère.
  "mandat.succede": "cab.notif.kind.mandat.succede",
  "mandat.lettre_au_confrere": "cab.notif.kind.mandat.lettre_au_confrere",
  "pv.envoye": "cab.notif.kind.pv.envoye",
  // Le client demande le retour ou l'effacement d'une pièce transmise. Sans
  // ces deux entrées, la demande arrivait sous une phrase générique et
  // n'était pas signalée comme attendant un geste : le canal de retour était
  // muet des deux côtés.
  "piece.demande": "cab.notif.kind.piece.demande",
  "piece.demande_tranchee": "cab.notif.kind.piece.demande_tranchee",
  // ANO-037 : les genres que la base pose et qu'aucune phrase ne disait.
  "piece.a_valider": "cab.notif.kind.piece.a_valider",
  "piece.a_revalider": "cab.notif.kind.piece.a_revalider",
  "acces.propose": "cab.notif.kind.acces.propose",
  "acces.accepte": "cab.notif.kind.acces.accepte",
  "acces.repris": "cab.notif.kind.acces.repris",
  "acces.descente_acceptee": "cab.notif.kind.acces.descente_acceptee",
  "acces.descente_refusee": "cab.notif.kind.acces.descente_refusee",
  "acces.refuse": "cab.notif.kind.acces.refuse",
  // Recette du 27 novembre 2026 (UX-23) : la montée, l'arrêt et la demande de descente n'avaient pas de phrase.
  "acces.monte": "cab.notif.kind.acces.monte",
  "acces.arrete": "cab.notif.kind.acces.arrete",
  "acces.descente_demandee": "cab.notif.kind.acces.descente_demandee",
  // Un client sous mandat résilie, garde ou perd son abonnement.
  "abonnement.resiliation_programmee.cabinet": "cab.notif.kind.abonnement.resiliation_programmee",
  "abonnement.resiliation_annulee.cabinet": "cab.notif.kind.abonnement.resiliation_annulee",
  "abonnement.resilie.cabinet": "cab.notif.kind.abonnement.resilie",
  "paiement.retenue_a_verifier": "cab.notif.kind.paiement.retenue_a_verifier",
  "facture.emise": "cab.notif.kind.facture.emise",
  // Un avoir, et l'argent rendu au cabinet : les mêmes phrases que chez la société.
  "facture.avoir.cabinet": "notif.kind.facture.avoir",
  "paiement.rembourse.cabinet": "notif.kind.paiement.rembourse",
  // Ce que Malica Office facture à la comptabilité : son relevé, sa facture, ses tarifs.
  "facture.emise.cabinet": "cab.notif.kind.facture.emise.cabinet",
  "facture.reglee.cabinet": "cab.notif.kind.facture.reglee.cabinet",
  "paiement.recu.cabinet": "cab.notif.kind.paiement.recu.cabinet",
  "releve.cabinet": "cab.notif.kind.releve.cabinet",
  "releve.bloque": "cab.notif.kind.releve.bloque",
  "releve.suspension_proche": "cab.notif.kind.releve.suspension_proche",
  "releve.suspendu": "cab.notif.kind.releve.suspendu",
  "grille.changement": "cab.notif.kind.grille.changement",
  // Le circuit siège → propriétaire : le cabinet est l'auteur ou le siège.
  "piece.recue_du_siege": "cab.notif.kind.piece.recue_du_siege",
  "piece.retournee_par_le_proprietaire": "cab.notif.kind.piece.retournee_par_le_proprietaire",
  "piece.supprimee_par_le_proprietaire": "cab.notif.kind.piece.supprimee_par_le_proprietaire",
  // Retours du cabinet (25 octobre 2026) : la relance, et la réponse du client.
  "piece.confirmation_demandee": "cab.notif.kind.piece.confirmation_demandee",
  "piece.reponse_client": "cab.notif.kind.piece.reponse_client",
  // « Malica sans blocage » (28 octobre 2026) : chaque choix du client sur une
  // pièce retournée arrive au cabinet.
  "piece.renvoyee": "cab.notif.kind.piece.renvoyee",
  "piece.remplacee": "cab.notif.kind.piece.remplacee",
  "piece.gardee": "cab.notif.kind.piece.gardee",
  "piece.supprimee": "cab.notif.kind.piece.supprimee",
  "piece.archivee": "cab.notif.kind.piece.archivee",
};
