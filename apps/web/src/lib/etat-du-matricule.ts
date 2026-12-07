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
  | { statut: "illisible" | "partiel"; proposition: null; lettre: false };

/**
 * Ce que la carte dit du matricule inscrit. `null` tant qu'aucune carte n'est lue (`lu`
 * indéfini) ou que la forme du pack n'est pas arrivée. `lu === null` : la lecture n'a pas
 * trouvé de matricule.
 */
export function etatDuMatricule(
  inscrit: string | null,
  lu: string | null | undefined,
  format: FormatDuMatricule | undefined,
): EtatDuMatricule | null {
  if (lu === undefined || !format) return null;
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
