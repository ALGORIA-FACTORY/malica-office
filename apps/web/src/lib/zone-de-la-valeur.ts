/**
 * Où une valeur a été lue sur la pièce (maquette « Où la valeur a été lue », approuvée par le
 * dirigeant le 25 décembre 2026).
 *
 * Le comptable qui contrôle un montant le compare au papier : toucher la valeur éclaire sa zone.
 * Rien n'est déduit ici : une valeur sans citation n'a pas de zone, et l'écran ne lui en prête pas.
 */
import type { Citation, CorrectionDeLecture } from "@malica/socle/ports/repositories";
import type { ValeurDeLaVue } from "@malica/socle/vue-de-la-lecture";

import { valeurDuChamp } from "@/lib/champ-lisible";

/** La citation d'une valeur de la vue ; `null` : la lecture ne la situe pas. */
export function zoneDeLaValeur(x: ValeurDeLaVue, rang?: number): Citation | null {
  if (!x.citation) return null;
  const champ = x.champ ?? x.role;
  return {
    field: rang === undefined ? champ : `${champ}[${rang}]`,
    page: x.citation.page,
    bbox: x.citation.bbox,
    zone: null,
  };
}

/** La zone d'une ligne entière : la boîte qui contient ses valeurs, sur la page de la première. */
export function zoneDeLaLigne(rang: number, valeurs: readonly ValeurDeLaVue[]): Citation | null {
  const lues = valeurs.flatMap((x) => (x.citation ? [x.citation] : []));
  const page = lues[0]?.page;
  if (page === undefined) return null;
  const boites = lues.filter((c) => c.page === page).map((c) => c.bbox);
  return {
    field: `ligne[${rang}]`,
    page,
    bbox: {
      x0: Math.min(...boites.map((b) => b.x0)),
      y0: Math.min(...boites.map((b) => b.y0)),
      x1: Math.max(...boites.map((b) => b.x1)),
      y1: Math.max(...boites.map((b) => b.y1)),
    },
    zone: null,
  };
}

export interface ChampDeLaFacture {
  readonly champ: string;
  /** Le nom que la lecture donne à un droit (« Timbre fiscal ») ; sinon l'écran nomme le champ. */
  readonly nom: string | null;
  readonly valeur: string;
  /** La personne qui a saisi cette valeur à la place de la lecture. */
  readonly saisie: { readonly par: string | null } | null;
}

/** L'en-tête et le pied d'une facture, tels que lus ; la valeur saisie par une personne l'emporte. */
export function champsDeLaFacture(
  payload: unknown,
  corrections: readonly CorrectionDeLecture[],
): ChampDeLaFacture[] {
  const lu = (payload ?? {}) as {
    references?: Record<string, unknown>;
    other_charges?: ReadonlyArray<{ label?: string }>;
  };
  const droits = Array.isArray(lu.other_charges) ? lu.other_charges : [];
  const chemins = [
    ...Object.keys(lu.references ?? {}).map((cle) => ({ champ: `references.${cle}`, nom: null })),
    { champ: "document_date", nom: null },
    { champ: "totals.base_ht", nom: null },
    { champ: "totals.vat", nom: null },
    ...droits.map((d, i) => ({ champ: `other_charges[${i}].amount`, nom: d.label || null })),
    { champ: "totals.ttc", nom: null },
  ];
  return chemins.flatMap(({ champ, nom }) => {
    const corrigee = corrections.find((c) => c.champ === champ && !c.confirme);
    const valeur = corrigee?.valeur ?? valeurDuChamp(payload, champ);
    return valeur ? [{ champ, nom, valeur, saisie: corrigee ? { par: corrigee.par } : null }] : [];
  });
}
