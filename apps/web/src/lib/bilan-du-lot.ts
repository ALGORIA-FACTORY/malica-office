/**
 * Où en est chaque pièce d'un lot : UN état, le même au bilan, à la reprise et à l'envoi.
 *
 * Écrans : la fin de « Ajouter des pièces » (étape 8) et les cartes « Reprendre » de l'accueil.
 * L'état se dérive de la base (lecture, visibilité, alerte) et de ce que la personne a confirmé ;
 * rien ne se calcule ici, et aucun mot n'est écrit : l'écran traduit (`MOT_AU_BILAN`).
 */
import { issueDeLecture } from "@malica/socle/issue-de-lecture";
import type { MessageKey } from "@malica/socle/messages";
import type { PieceLue } from "@malica/socle/ports/repositories";
import { statutPme } from "@malica/socle/statut-d-envoi";

import { partieVers, type DestinationDEnvoi } from "@/lib/envoi";

export type EtatAuBilan =
  | "a_lire"
  | "en_lecture"
  | "non_lue"
  | "a_verifier"
  | "sans_date"
  | "prete"
  | "restee"
  | "retour"
  | "envoyee"
  | "envoyee_sans_date"
  | "gardee";

/** Le mot de chaque état, et son ton (la couleur double toujours un mot). */
export const MOT_AU_BILAN: Record<EtatAuBilan, { mot: MessageKey; ton: "ok" | "am" | "ko" | "" }> =
  {
    a_lire: { mot: "pme.bilan.aLire", ton: "" },
    en_lecture: { mot: "pme.bilan.enLecture", ton: "" },
    non_lue: { mot: "pme.bilan.nonLue", ton: "ko" },
    a_verifier: { mot: "pme.bilan.aVerifier", ton: "am" },
    sans_date: { mot: "pme.bilan.sansDate", ton: "am" },
    prete: { mot: "pme.bilan.prete", ton: "ok" },
    restee: { mot: "pme.bilan.restee", ton: "am" },
    retour: { mot: "statut.pme.retour", ton: "am" },
    envoyee: { mot: "pme.bilan.envoyee", ton: "ok" },
    envoyee_sans_date: { mot: "pme.bilan.envoyeeSansDate", ton: "am" },
    gardee: { mot: "pme.bilan.gardee", ton: "" },
  };

/**
 * Une confirmation vaut pour UNE alerte d'UNE pièce : si la lecture dit autre chose ensuite
 * (l'écart devient un avoir), la personne confirme de nouveau.
 */
export const cleDeConfirmation = (p: Pick<PieceLue, "id" | "alerte">): string =>
  `${p.id}:${p.alerte?.code ?? ""}`;

/** Lue, au sens où il y a quelque chose à vérifier : « rien n'a été lu » n'en est pas. */
export function estLue(p: PieceLue): boolean {
  return issueDeLecture(p).kind === "lue" && p.alerte?.code !== "non_lue";
}

/** Rien ne la retient : lue, sans alerte, ou dont l'alerte a été confirmée d'un geste. */
export function peutPartir(p: PieceLue, confirmees: ReadonlySet<string>): boolean {
  if (!estLue(p)) return false;
  if (!p.alerte) return true;
  return p.alerte.niveau === "confirmer" && confirmees.has(cleDeConfirmation(p));
}

/** Déjà partie : chez la comptabilité, ou chez le propriétaire pour qui lui envoie. */
export function estPartie(p: PieceLue, destination: DestinationDEnvoi | null): boolean {
  return p.vis === "partage" || (destination !== null && partieVers(p, destination));
}

export function etatAuBilan(
  p: PieceLue,
  dit: {
    destination: DestinationDEnvoi | null;
    confirmees: ReadonlySet<string>;
    /** Les pièces que l'envoi vient de laisser. */
    restees: ReadonlySet<string>;
  },
): EtatAuBilan {
  // Rendue avec un motif : elle se règle sur sa fiche, où le motif est écrit, pas dans ce parcours.
  if (statutPme(p) === "retour") return "retour";
  if (estPartie(p, dit.destination)) return p.dateDocument ? "envoyee" : "envoyee_sans_date";
  if (p.gardeeLe) return "gardee";
  if (dit.restees.has(p.id)) return "restee";
  const k = issueDeLecture(p).kind;
  if (k === "a_lire") return "a_lire";
  if (k === "en_cours" || k === "attente") return "en_lecture";
  if (!estLue(p)) return "non_lue";
  if (!peutPartir(p, dit.confirmees)) return "a_verifier";
  return p.dateDocument ? "prete" : "sans_date";
}
