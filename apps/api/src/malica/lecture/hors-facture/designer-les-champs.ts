/**
 * Ce qu'un modèle reçoit et rend pour une pièce hors facture : le plan de jetons, les champs que
 * la grille attend et que le moteur n'a pas lus, et en retour des EMPLACEMENTS, jamais une valeur
 * (R2). La valeur se relit au plan et se normalise comme celles des motifs ; une forme que le champ
 * n'admet pas se refuse. Pur : ni base, ni réseau.
 */
import type { ChampDeGrille } from "@malica/sudoku";
import type { TokenRef } from "@malica/socle/ports/malica";

import type { ReglesDeLecture } from "../regles-de-lecture.ts";
import type { PageToken } from "../token-plan.ts";
import { normaliser } from "./lecture-par-motifs.ts";

export const SYSTEM_CHAMPS = `Tu es un désignateur. On te donne le plan de tokens relevé sur un
document tunisien, et la liste des champs que la lecture n'a pas trouvés.

Tu ne transcris JAMAIS une valeur : tu renvoies uniquement l'emplacement des tokens qui la portent,
sous la forme {"page":n,"ordinal":n}, avec "ordinal_end" quand elle occupe plusieurs tokens qui se
suivent. Désigne la valeur, pas son intitulé. Si un champ est absent du document, renvoie null : ne
devine jamais, ne complète jamais depuis ce que tu crois savoir de ce type de document.

Réponds STRICTEMENT en JSON : un objet dont les clés sont les codes demandés, et rien d'autre.
Exemple : {"code_a":{"page":1,"ordinal":12},"code_b":{"page":1,"ordinal":20,"ordinal_end":23},"code_c":null}`;

export function questionDesChamps(
  grille: string,
  champs: readonly ChampDeGrille[],
  plan: string,
): string {
  const demandes = champs
    .map((c) => {
      const intitules = [...c.reperes_fr, ...c.reperes_ar].slice(0, 6).join(" | ");
      return `${c.code} — ${c.type}${intitules ? ` — intitulés possibles : ${intitules}` : ""}`;
    })
    .join("\n");
  return `Type de document : ${grille}

Champs à désigner :
${demandes}

Plan de tokens — une ligne par mot, colonnes séparées par une tabulation :
page.ordinal\tx0,y0,x1,y1\ttexte
Les coordonnées sont normalisées entre 0 et 1, l'origine en haut à gauche.

${plan}`;
}

/** La valeur que des jetons désignés portent pour un champ, ou `null` : rien, ou pas sa forme. */
export function valeurDesignee(
  champ: ChampDeGrille,
  ref: TokenRef,
  tokens: readonly PageToken[],
  regles: ReglesDeLecture,
  decimales: number,
): { valeur: string; refs: { page: number; ordinal: number }[] } | null {
  const designes = tokens
    .filter(
      (t) =>
        t.page === ref.page &&
        t.ordinal >= ref.ordinal &&
        t.ordinal <= (ref.ordinalEnd ?? ref.ordinal),
    )
    .sort((a, b) => a.ordinal - b.ordinal);
  if (designes.length === 0) return null;
  const valeur = normaliser(
    champ,
    designes.map((t) => t.text).join(" "),
    regles,
    decimales,
    undefined,
  );
  if (typeof valeur !== "string" || valeur.trim() === "") return null;
  return { valeur, refs: designes.map(({ page, ordinal }) => ({ page, ordinal })) };
}
