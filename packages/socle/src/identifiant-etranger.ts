/**
 * L'identifiant fiscal ÉTRANGER du client d'une vente (migration 20261231685000) : une référence à
 * part, jamais un matricule. Le moteur le rend quand aucun matricule du client n'est lu ; la
 * personne le dit au crayon (« PAYS:IDENTIFIANT »), et sa parole l'emporte. Un seul nom, pour la
 * lecture, le crayon et l'écran.
 */
export const REFERENCE_DE_L_IDENTIFIANT_ETRANGER = "identifiant_fiscal_client";

/** Le chemin du crayon : un champ de lecture (`app.est_un_champ_de_lecture`). */
export const CHAMP_DE_L_IDENTIFIANT_ETRANGER = `references.${REFERENCE_DE_L_IDENTIFIANT_ETRANGER}`;
