import { office } from "@/verticals/malica-office/composition";

/**
 * LE TYPE CHOISI AU CRAYON, après la lecture (écran facture et écrans par type). La réponse est
 * une précision nouvelle — jamais une modification de la lecture :
 *
 * - un type PRÉCIS (un chèque, une vignette) inscrit sa grille, et la base fait suivre le type ;
 * - sinon le type, s'il change.
 *
 * Puis la pièce se RELIT sous ce type par le moteur seul, sur le plan déjà relevé
 * (`malica.relireSousLeType`) : ni lecteur, ni modèle, ni lecture décomptée. Sans cela, une
 * pièce lue sous une autre grille gardait un écran vide, puisqu'une pièce ne se lit qu'une fois
 * (`piece_deja_lue`). La relecture part même quand le type ne change pas : confirmer un type
 * que le titre contredisait le fait primer, et une relecture qui avait échoué se rejoue.
 * Le jugement (`analyser`) reste à l'appelant, après ce qu'il précise d'autre (le sens).
 */
export async function poserLeType(
  pieceId: string,
  choix: { readonly code: string; readonly grille?: string },
  typeActuel: string | null | undefined,
): Promise<void> {
  if (choix.grille) await office().capture.preciser(pieceId, "grille", choix.grille);
  else if (choix.code !== typeActuel)
    await office().capture.preciser(pieceId, "document_kind", choix.code);
  await office().malica.relireSousLeType(pieceId);
}
