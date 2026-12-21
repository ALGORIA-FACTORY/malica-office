/**
 * Ce que la carte lue dit du matricule inscrit — le Socle compare, l'écran montre
 * (`matricule-de-la-fiche.tsx`). La forme de lecture vient du pack (`identite.formatDuMatricule`) :
 * aucun format n'est écrit ici (R4).
 */
import {
  lettreDeControle,
  memeMatricule,
  normaliserMatricule,
  type FormatDuMatricule,
} from "@malica/socle/matricule";

export type EtatDuMatricule =
  | { statut: "conforme"; proposition: null; lettre: boolean }
  | { statut: "different" | "absent"; proposition: string; lettre: boolean }
  | { statut: "illisible" | "partiel" | "cases"; proposition: null; lettre: false };

/**
 * Les cases du matricule relues une à une sur la carte (`carte_fiscale.v1`, `matricule_cases`) :
 * la clé et chaque groupe du format retenus, ou `null`.
 */
export interface CasesDuMatriculeLues {
  readonly cle: string | null;
  readonly groupes: readonly (string | null)[];
}

/**
 * Ce que la carte dit du matricule inscrit. `null` tant qu'aucune carte n'est lue (`lu`
 * indéfini) ou que la forme du pack n'est pas arrivée. `lu === null` : la lecture n'a pas
 * trouvé de matricule.
 */
export function etatDuMatricule(
  inscrit: string | null,
  lu: string | null | undefined,
  format: FormatDuMatricule | undefined,
  cases?: CasesDuMatriculeLues | null,
): EtatDuMatricule | null {
  if (lu === undefined || !format) return null;
  /*
   * Le numéro ne s'est pas composé, mais les autres cases de la carte (code TVA, catégorie,
   * établissement) disent la même chose que le matricule inscrit : décision du dirigeant (19
   * décembre 2026), l'écran le dit honnêtement, en orange, sans rien proposer — le numéro n'a
   * pas été lu, il n'est jamais complété ni déclaré conforme.
   */
  if (lu === null && cases && inscrit && casesConcordantes(inscrit, cases, format))
    return { statut: "cases", proposition: null, lettre: false };
  const n = normaliserMatricule(lu, format);
  if (n.forme === "illisible") return { statut: "illisible", proposition: null, lettre: false };
  if (n.forme !== "complete" || n.complet === null)
    return { statut: "partiel", proposition: null, lettre: false };
  const discordante = lettreDeControle(n, format) === "discordante";
  // Une lettre que le pack REFUSE ne se propose pas : la porte la refuserait.
  if (discordante && format.controle?.effet === "bloque")
    return { statut: "partiel", proposition: null, lettre: false };
  if (!inscrit) return { statut: "absent", proposition: n.complet, lettre: discordante };
  if (memeMatricule(inscrit, n.complet, format))
    return { statut: "conforme", proposition: null, lettre: discordante };
  return { statut: "different", proposition: n.complet, lettre: discordante };
}

/**
 * Les cases relues disent-elles la même chose que le matricule inscrit ? Chaque groupe du format
 * relu, et égal au groupe inscrit ; la clé, si elle a été relue, égale à la clé inscrite.
 */
function casesConcordantes(
  inscrit: string,
  cases: CasesDuMatriculeLues,
  format: FormatDuMatricule,
): boolean {
  const n = normaliserMatricule(inscrit, format);
  if (n.forme !== "complete" || !n.complet || n.cle === null) return false;
  const groupesInscrits = n.complet.split(format.separateur).slice(1);
  if (
    cases.groupes.length !== format.groupes.length ||
    groupesInscrits.length !== format.groupes.length
  )
    return false;
  if (cases.cle !== null && cases.cle !== n.cle) return false;
  return cases.groupes.every((g, i) => g !== null && g.toUpperCase() === groupesInscrits[i]);
}
