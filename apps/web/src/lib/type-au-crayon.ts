import { office } from "@/verticals/malica-office/composition";

/**
 * LE TYPE CHOISI AU CRAYON, après la lecture (écran facture et écrans par type). La réponse est
 * une précision nouvelle — jamais une modification de la lecture :
 *
 * - un type PRÉCIS (un chèque, une vignette) inscrit sa grille, et la base fait suivre le type ;
 * - sinon le type, s'il change, ou s'il n'était que déclaré ou lu : le redire le CONFIRME
 *   (12 décembre 2026 : rechoisir « Ventes » sur une vente déclarée et non lue ne faisait rien) ;
 *
 * - le côté (achat ou vente), quand le type choisi se range selon le côté (« Ventes → Avoir ») et
 *   qu'il change : quand le cabinet tient les livres, la base l'inscrit « à confirmer ».
 *
 * Puis la pièce se RELIT sous ce type par le moteur seul, sur le plan déjà relevé
 * (`malica.relireSousLeType`) : ni lecteur, ni modèle, ni lecture décomptée. Sans cela, une
 * pièce lue sous une autre grille gardait un écran vide, puisqu'une pièce ne se lit qu'une fois
 * (`piece_deja_lue`). La relecture part même quand le type ne change pas : confirmer un type
 * que le titre contredisait le fait primer, et une relecture qui avait échoué se rejoue.
 * Le jugement (`analyser`) reste à l'appelant.
 */
export async function poserLeType(
  pieceId: string,
  choix: ChoixDuType,
  actuel: TypeActuel,
): Promise<void> {
  await preciserLeType(pieceId, choix, actuel);
  await office().malica.relireSousLeType(pieceId);
}

interface ChoixDuType {
  readonly code: string;
  readonly grille?: string;
  readonly sens?: "facture_achat" | "facture_vente";
}

interface TypeActuel {
  readonly type: string | null | undefined;
  readonly sens: string | null | undefined;
  /** Le type actuel est CONFIRMÉ (`documentKindStatut`), et non seulement déclaré ou lu. */
  readonly confirme: boolean;
  /** Le type choisi se range selon le côté (`dossierSiVente` du référentiel). */
  readonly rangeSelonLeCote: boolean;
}

/** Le type seul, sans relecture : une pièce pas encore lue se lira sous lui. */
export async function preciserLeType(
  pieceId: string,
  choix: ChoixDuType,
  actuel: TypeActuel,
): Promise<void> {
  if (choix.grille) await office().capture.preciser(pieceId, "grille", choix.grille);
  else if (choix.code !== actuel.type || !actuel.confirme)
    await office().capture.preciser(pieceId, "document_kind", choix.code);
  if (choix.sens && actuel.rangeSelonLeCote && choix.sens !== actuel.sens)
    await office().capture.preciser(pieceId, "sens", choix.sens);
}
