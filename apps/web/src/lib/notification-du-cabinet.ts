/**
 * Ce qu'une notification du cabinet dit et où elle mène : partagé par la page des
 * notifications et la fenêtre de la cloche, pour que les deux disent la même chose.
 */
import { COMMERCE } from "@/capabilities/coque";
import type { MessageKey } from "@/i18n";
import { phraseDeLaDemande } from "@/lib/demande-sur-piece";
import { PHRASE_DU_GENRE_DU_CABINET } from "@/lib/phrase-du-genre-du-cabinet";
import type { Notification } from "@malica/socle/ports/repositories";

/** Un genre qui attend un geste du cabinet se lit en or. */
export const ATTEND_LE_CABINET = new Set([
  "piece.partagee",
  "ecriture.booked",
  "ecriture.proposed",
  "conseil.arbitrage",
  "mandat.refuse",
  // Un client qui attend une réponse attend sur un geste du cabinet.
  "piece.demande",
  // Une réponse du client sur une pièce retournée attend une lecture.
  "piece.reponse_client",
  // Renvoyée, ou rephotographiée : la pièce attend de nouveau le cabinet.
  "piece.renvoyee",
  "piece.remplacee",
  // Une retenue imprimée que le règlement n'a pas gardée : à la comptabilité d'en juger.
  "paiement.retenue_a_verifier",
  // Son relevé à régler. La base tranche ces avis dès que le relevé est payé.
  "releve.cabinet",
  "releve.bloque",
  "releve.suspension_proche",
  "releve.suspendu",
]);

/** Les genres qui mènent ailleurs qu'à une pièce : la file d'arbitrage, les mandats, les PV. */
const MENE_AU_CONSEIL = new Set(["conseil.arbitrage", "conseil.repondu", "conseil.decide"]);
const MENE_AUX_CLIENTS = new Set([
  "mandat.propose",
  "mandat.accepte",
  "mandat.refuse",
  "mandat.revoque",
  "mandat.succede",
  "mandat.lettre_au_confrere",
]);
const MENE_AUX_PV = new Set(["pv.envoye"]);
/** Sa facture Malica et son relevé : la page qui les liste s'ouvre sur eux, et propose de payer. */
const MENE_A_LA_FACTURE = new Set([
  "facture.emise.cabinet",
  "facture.reglee.cabinet",
  "paiement.recu.cabinet",
  "releve.cabinet",
  "releve.bloque",
  "releve.suspension_proche",
  "releve.suspendu",
]);

export function pieceDe(n: Notification): string | null {
  const p = n.payload;
  if (!p || typeof p !== "object") return null;
  const id =
    (p as Record<string, unknown>)["piece_id"] ?? (p as Record<string, unknown>)["pieceId"];
  return typeof id === "string" ? id : null;
}

/** Un champ texte du payload, ou `null`. */
export function texteDuPayload(n: Notification, cle: string): string | null {
  const p = n.payload;
  if (!p || typeof p !== "object") return null;
  const v = (p as Record<string, unknown>)[cle];
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

/** La phrase de la notification : l'objet d'une demande se dit, jamais « retour » pour tout. */
export function phraseDeLaNotification(n: Notification): MessageKey {
  return n.kind === "piece.demande"
    ? phraseDeLaDemande((n.payload ?? {}) as Record<string, unknown>)
    : (PHRASE_DU_GENRE_DU_CABINET[n.kind] ?? "cab.notif.kind.autre");
}

/** Là où la notification mène, hors d'une pièce : la file d'arbitrage, les mandats, les PV, sa facture Malica. */
export function ailleursDeLaNotification(
  n: Notification,
): "/cabinet/conseil" | "/cabinet/clients" | "/cabinet/pv" | "/cabinet/honoraires" | null {
  return MENE_AU_CONSEIL.has(n.kind)
    ? "/cabinet/conseil"
    : MENE_AUX_CLIENTS.has(n.kind)
      ? "/cabinet/clients"
      : MENE_AUX_PV.has(n.kind)
        ? "/cabinet/pv"
        : // La facture Malica n'existe pas dans l'application installée.
          COMMERCE && MENE_A_LA_FACTURE.has(n.kind)
          ? "/cabinet/honoraires"
          : null;
}
