/**
 * Ce qu'une pièce lue doit DIRE avant de partir — UNE règle, pour l'écran de vérification, pour
 * la liste et pour la file du cabinet.
 *
 * ================================================================== POURQUOI
 *
 * Audit du 1er décembre 2026 (OCR-34, CAB-42, OCR-26, OCR-23) : le bouton « C'est bon » ne posait
 * aucune condition. Un total non lu, un total que rien ne prouve, un avoir lu comme un achat,
 * une pièce dont rien n'a été lu et que l'écran disait « Lue » : une valeur fausse partait en
 * écriture sans qu'aucun écran ne l'ait dit, et le cabinet la recevait comme « prête ».
 *
 * Cette fonction est PURE et déterministe (R3) : elle lit ce que la base a jugé
 * (`capture.analyses`) et ce que la lecture a rendu ; elle ne calcule aucun montant et ne
 * tranche aucun verdict comptable. Le jugement reste celui du moteur ; elle ne fait que
 * l'empêcher de se taire.
 *
 * ====================================================================== NIVEAUX
 *
 * - `bloque` : il n'y a rien à confirmer (aucun total, aucune lecture, ou un type que ni le titre
 *   ni la personne n'a dit : lue sans grille). La personne corrige ou reprend la photo ;
 *   « C'est bon » ne s'offre pas.
 * - `confirmer` : une valeur existe mais rien ne la prouve (écart, calcul incomplet, aucune
 *   vérification possible, contrôle automatique en panne, information clé d'un type hors facture
 *   non lue)
 *   ou la pièce n'est pas une facture ordinaire (avoir) ou n'est pas au nom de la société. « C'est bon » ne part qu'après un
 *   geste explicite de la personne, qui a regardé la pièce.
 */

export type CodeAlerteDeLecture =
  | "type_non_reconnu"
  | "non_lue"
  | "lue_en_partie"
  | "valeur_a_verifier"
  | "total_absent"
  | "avoir"
  | "autre_societe"
  | "total_en_ecart"
  | "calcul_incomplet"
  | "total_non_verifie"
  | "non_controlee";

export type NiveauDAlerte = "bloque" | "confirmer";

export interface AlerteDeLecture {
  code: CodeAlerteDeLecture;
  niveau: NiveauDAlerte;
}

/** Ce que le dernier jugement de la dernière lecture a établi (`capture.analyses`). */
export interface JugementDeLecture {
  /** L'état de la normalisation des montants (`tranche`, `non_verifie`, `incoherent`…). */
  etat: string | null;
  /** Le contrôle de nature a reconnu un avoir (titre, ou marque imprimée hors du titre). */
  avoir: boolean;
}

/**
 * Ce que la dernière lecture d'un type hors facture a laissé sous sa grille : les faits que la
 * fiche de la pièce regarde pour dire son état. La liste et la fiche disent ainsi la même chose.
 */
export interface EtatDeLaGrille {
  /** Au moins une valeur a été lue, quelle qu'elle soit. */
  lu: boolean;
  /** L'écran du type a une information clé, et elle n'a pas été lue. */
  sansCle: boolean;
  /** Une valeur montrée est signalée par le moteur : à vérifier. */
  signale: boolean;
}

export interface FaitsDeLecture {
  /** Le montant que l'écran montre, ou `null`. */
  total: string | null;
  emetteur: string | null;
  dateDocument: string | null;
  /**
   * Une personne a donné le total elle-même (R7) : il l'emporte sur le calcul, et l'écran ne lui
   * redit pas que le moteur n'est pas d'accord. Un autre montant donné ne dit rien du total.
   */
  totalDitParLaPersonne: boolean;
  /**
   * La comptabilité a pris la pièce en charge : elle a le mot final sur ce qui a été lu et calculé.
   * Reste signalé ce qu'aucune valeur ne corrige : un avoir, ou une pièce d'une autre société.
   */
  priseEnCharge: boolean;
  /** `null` : aucune analyse n'existe pour cette pièce. */
  jugement: JugementDeLecture | null;
  /**
   * La pièce est d'un type hors facture dont la grille ne porte pas de total (relevé,
   * procès-verbal : `ref.grille_en_tete`, aucun rôle « total »). Elle n'a pas de total à confirmer :
   * ce qu'elle a lu (émetteur, date) suffit à ne pas la dire « non lue ». Absent : une facture.
   */
  typeSansTotal?: boolean;
  /** Ce que la lecture a laissé sous la grille d'un type hors facture. Absent : une facture. */
  grille?: EtatDeLaGrille;
  /**
   * La pièce nomme des parties et aucune n'est la société du dossier (`auNomDeLaSociete`, OCR-38).
   * Absent ou faux : rien à dire (titulaire reconnu, ou rien de lu à comparer).
   */
  autreSociete?: boolean;
  /**
   * La lecture n'a reconnu le type de la pièce ni à son titre ni à une déclaration, et la grille
   * facture n'y a trouvé aucune prise : la pièce est « lue sans grille » (pilote du 8 décembre
   * 2026). Elle bloque comme une pièce non lue (la garde ne se relâche pas), mais dit la vraie cause :
   * son type est à préciser.
   */
  typeNonReconnu?: boolean;
  /**
   * Le contrôle automatique n'a pas tourné sur la dernière lecture (`app.piece_non_controlee`) :
   * aucune valeur n'a été comparée aux autres. La personne qui a confirmé un total n'a pas confirmé
   * le reste : l'alerte tient jusqu'à une relecture contrôlée ou la prise en charge.
   */
  nonControlee?: boolean;
}

/** Les états de normalisation qui disent « le calcul contredit ce total, ou en admet plusieurs ». */
const ETATS_EN_ECART: ReadonlySet<string> = new Set(["incoherent", "ambigu"]);

/**
 * L'état qui dit « un montant n'a aucune lecture » : le calcul n'a pas pu se faire, il ne
 * contredit rien. Pilote du 12 décembre 2026 (ticket de pharmacie à deux taux, base illisible) :
 * il se disait « le total ne correspond pas au calcul », ce qui était faux, et la personne
 * cherchait une erreur que la pièce n'avait pas. Même niveau, la vraie cause.
 */
const ETAT_INCOMPLET = "illisible";

/** L'alerte la plus grave d'une pièce, ou `null` si rien ne doit se dire. */
export function alerteDeLecture(f: FaitsDeLecture): AlerteDeLecture | null {
  const autre: AlerteDeLecture = { code: "autre_societe", niveau: "confirmer" };
  const avoir: AlerteDeLecture | null =
    f.jugement && (f.jugement.avoir || f.jugement.etat === "avoir")
      ? { code: "avoir", niveau: "confirmer" }
      : null;
  const nonControlee: AlerteDeLecture | null = f.nonControlee
    ? { code: "non_controlee", niveau: "confirmer" }
    : null;
  if (f.priseEnCharge) return avoir ?? (f.autreSociete ? autre : null);
  // Avant « non lue » et « total absent » : la cause est connue, et ce n'est pas un total perdu.
  if (f.typeNonReconnu) return { code: "type_non_reconnu", niveau: "bloque" };
  if (f.total === null && f.emetteur === null && f.dateDocument === null && !f.grille?.lu)
    return { code: "non_lue", niveau: "bloque" };
  if (f.total === null) {
    if (f.typeSansTotal) {
      if (f.autreSociete) return autre;
      // Le même ordre que l'en-tête de la fiche : une valeur signalée, puis l'information clé absente.
      if (f.grille?.signale) return { code: "valeur_a_verifier", niveau: "confirmer" };
      if (f.grille?.sansCle) return { code: "lue_en_partie", niveau: "confirmer" };
      return nonControlee;
    }
    return { code: "total_absent", niveau: "bloque" };
  }
  const j = f.jugement;
  // Un avoir se dit même quand la personne a dit le total : c'est la NATURE qui est en cause.
  if (avoir) return avoir;
  // Le titulaire aussi : la personne a pu confirmer le total d'une pièce qui n'est pas à la société.
  if (f.autreSociete) return autre;
  if (!j || f.totalDitParLaPersonne) return nonControlee;
  if (j.etat !== null && ETATS_EN_ECART.has(j.etat))
    return { code: "total_en_ecart", niveau: "confirmer" };
  if (j.etat === ETAT_INCOMPLET) return { code: "calcul_incomplet", niveau: "confirmer" };
  if (j.etat === "non_verifie") return { code: "total_non_verifie", niveau: "confirmer" };
  return nonControlee;
}
