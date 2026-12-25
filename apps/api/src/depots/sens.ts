/**
 * Le sens d'une pièce que la personne a CONFIRMÉ (à la capture, ou corrigé après la
 * lecture). Il entre dans la lecture comme un fait connu : il place le dossier (client d'un
 * achat, émetteur d'une vente), et l'autre matricule est le tiers. Un sens seulement LU
 * (« a_confirmer ») n'est pas une déclaration.
 */

import { sensDecide, sensRetenuDeLaPiece } from "@malica/socle/sens-de-la-piece";

/** Les deux sens de facture que la personne peut déclarer (`capture_precision_persist`). */
const SENS_DECLARABLES = { facture_achat: "achat", facture_vente: "vente" } as const;

/**
 * Le sens de la pièce que la personne a confirmé ; rien tant qu'il n'est que lu.
 *
 * Un type qui ne fixe pas le côté (un avoir) le dit à part : `coteDit`, la dernière
 * précision `sens` (22 novembre 2026). Une proposition de la PME au cabinet
 * (`sens_propose`) n'en est pas une. La règle est celle du Socle (`sensRetenuDeLaPiece`).
 */
export function sensConfirme(
  kind: string | null,
  statut: string | null,
  coteDit: string | null = null,
): "achat" | "vente" | undefined {
  const decide = sensDecide(sensRetenuDeLaPiece({ type: kind, statut, coteDit }));
  return decide ? SENS_DECLARABLES[decide] : undefined;
}

/**
 * Le sens du type que la personne a déclaré à l'import (`capture.pieces.type_declare`),
 * resté à confirmer. Ce n'est pas une décision : la lecture le reçoit seulement si le moteur,
 * seul, ne prouve pas le sens (décision du CEO, 23 décembre 2026). Un type qui ne fixe pas
 * le côté (un avoir, un bon de livraison) vient avec le côté du dossier choisi (`cote_declare`) ;
 * un ticket ne dit rien.
 */
export function sensDeclareALImport(
  typeDeclare: string | null,
  coteDeclare: string | null = null,
): "achat" | "vente" | undefined {
  const declare = [typeDeclare, coteDeclare].find((x) => x !== null && x in SENS_DECLARABLES);
  return declare ? SENS_DECLARABLES[declare as keyof typeof SENS_DECLARABLES] : undefined;
}
