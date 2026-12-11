/**
 * Le masque de saisie du matricule fiscal : la personne tape les chiffres et les lettres, les
 * séparateurs se posent seuls (décision du dirigeant, 11 décembre 2026 : « / » pré-affiché, moins
 * d'essais faux).
 *
 * Rien de tunisien n'est écrit ici (R4) : la forme vient du pack (`identite.formatDuMatricule`,
 * `ref.identifiant_formats`) — le nombre de chiffres du noyau, la lettre de contrôle, les groupes
 * qui la suivent et leur séparateur. Module pur : aucune base, aucun réseau.
 */
import type { FormatDuMatricule } from "@malica/socle/matricule";

/** Ce qu'une case du matricule attend. */
export type CaseDuMatricule = "chiffre" | "lettre";

/** Les cases du matricule, dans l'ordre, et le rang des cases qu'un séparateur précède. */
function casesDuMatricule(format: FormatDuMatricule): {
  cases: CaseDuMatricule[];
  coupures: Set<number>;
} {
  const cases: CaseDuMatricule[] = [
    ...Array.from({ length: format.noyau }, () => "chiffre" as const),
    // La lettre de contrôle suit le noyau, collée à lui.
    "lettre",
  ];
  const coupures = new Set<number>();
  for (const groupe of format.groupes) {
    coupures.add(cases.length);
    if (groupe === "lettre") cases.push("lettre");
    else for (let i = 0; i < groupe; i++) cases.push("chiffre");
  }
  return { cases, coupures };
}

const CONVIENT: Record<CaseDuMatricule, RegExp> = {
  chiffre: /^\p{Nd}$/u,
  lettre: /^\p{L}$/u,
};

export interface SaisieMasquee {
  /** Ce qui s'affiche et s'enregistre : les caractères posés, les séparateurs entre eux. */
  readonly texte: string;
  /** La case qui a refusé le caractère tapé, s'il y en a une. */
  readonly attendu: CaseDuMatricule | null;
  /** Toutes les cases sont remplies. */
  readonly complet: boolean;
}

/**
 * Pose une saisie (tapée ou collée) dans les cases : les blancs et les séparateurs tapés sont
 * ignorés, les lettres passent en capitales. Un caractère qui ne convient pas à sa case arrête la
 * pose, et la case le dit ; ce qui dépasse la dernière case est ignoré.
 */
export function masquer(saisie: string, format: FormatDuMatricule): SaisieMasquee {
  const { cases, coupures } = casesDuMatricule(format);
  const caracteres = [...saisie.toUpperCase()].filter((c) => /^[\p{L}\p{Nd}]$/u.test(c));
  let texte = "";
  let posees = 0;
  let attendu: CaseDuMatricule | null = null;
  for (const c of caracteres) {
    if (posees === cases.length) break;
    const attendue = cases[posees]!;
    if (!CONVIENT[attendue].test(c)) {
      attendu = attendue;
      break;
    }
    if (coupures.has(posees)) texte += format.separateur;
    texte += c;
    posees++;
  }
  return { texte, attendu, complet: posees === cases.length };
}

/**
 * Le gabarit affiché derrière la saisie : une marque par case, les séparateurs à leur place. La
 * saisie masquée en est toujours un début, caractère pour caractère.
 */
export function gabaritDuMatricule(format: FormatDuMatricule, marque = "_"): string {
  const { cases, coupures } = casesDuMatricule(format);
  return cases.map((_, i) => (coupures.has(i) ? format.separateur : "") + marque).join("");
}
