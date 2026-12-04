/**
 * L'état de la licence, tel que la base le tient (`facturation.licences.statut`, lu par
 * `mon_forfait`) : une seule vérité pour tous les écrans (re-test B-17 du 4 décembre 2026).
 *
 * La base n'accepte d'écriture que d'une licence `active` (`app.licence_active`) : ailleurs, aucun
 * écran ne propose d'ajouter une pièce ni de changer d'offre. Sans ligne (lecture en cours ou
 * société sans licence), on ne ferme rien : la garde et la base disent le reste.
 */
export function licenceOuverte(statut: string | null | undefined): boolean {
  return statut == null || statut === "active";
}

/** Résiliée : l'abonnement a pris fin ; les données restent (CGV, art. 8). */
export function licenceResiliee(statut: string | null | undefined): boolean {
  return statut === "resiliee";
}
