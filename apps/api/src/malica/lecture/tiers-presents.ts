/**
 * Les tiers du dossier dont un mot apparaît sur la pièce — les seuls que le désignateur reçoit.
 *
 * La liste des tiers sert à RECONNAÎTRE une raison sociale que le relevé a pu abîmer (« REAM
 * OPTI » pour « DREAM OPTIC »). Elle partait entière chez le fournisseur du modèle, jusqu'à trois
 * cents noms : le carnet d'adresses du dossier, à chaque facture. Un tiers absent de la pièce
 * n'aide à lire aucun de ses mots.
 *
 * La présélection se fait ici, sans modèle, et penche vers trop garder plutôt que trop peu : un
 * mot suffit, à une lettre près. Les mots des formes juridiques du pack (« société », « SARL »)
 * n'identifient personne et ne comptent pas.
 */
import { comparable } from "@malica/socle/mot-comparable";

import type { PageToken } from "./token-plan.ts";

/*
 * En deçà, un mot ne distingue rien (« de », « la », « et ») et une lettre d'écart le change en un
 * autre : il ne compte que s'il n'y a pas mieux dans le nom (« STB »), et à l'identique. Réglage
 * technique de la présélection, pas une règle métier (R4).
 */
const MOT_DISTINCTIF = 4;

const motsDe = (texte: string): string[] =>
  comparable(texte)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((m) => m !== "");

/** Au plus une lettre ajoutée, ôtée ou changée entre deux mots. */
export function aUneLettrePres(a: string, b: string): boolean {
  const [court, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length - court.length > 1) return false;
  let debut = 0;
  while (debut < court.length && court[debut] === long[debut]) debut += 1;
  const suite = court.length === long.length ? debut + 1 : debut;
  return court.slice(suite) === long.slice(debut + 1);
}

/** Les chiffres de tête d'un identifiant fiscal, ce que la pièce imprime sans séparateur. */
const chiffresDeTete = (identifiant: string | null | undefined): string =>
  /^\D*(\d+)/.exec(identifiant ?? "")?.[1] ?? "";

export function tiersPresents<
  T extends { raisonSociale: string; identifiantFiscal?: string | null },
>(
  tiers: readonly T[],
  tokens: ReadonlyArray<Pick<PageToken, "text">>,
  formesJuridiques: ReadonlySet<string>,
): T[] {
  const imprimes = new Set(tokens.flatMap((t) => motsDe(t.text)));
  const longs = [...imprimes].filter((m) => m.length >= MOT_DISTINCTIF - 1);
  const colle = tokens.map((t) => t.text.replace(/\s+/g, "")).join("");

  return tiers.filter((x) => {
    const tete = chiffresDeTete(x.identifiantFiscal);
    if (tete.length >= MOT_DISTINCTIF && colle.includes(tete)) return true;
    const nom = motsDe(x.raisonSociale).filter((m) => !formesJuridiques.has(m));
    const distinctifs = nom.filter((m) => m.length >= MOT_DISTINCTIF);
    if (distinctifs.length === 0) return nom.some((m) => imprimes.has(m));
    return distinctifs.some((m) => imprimes.has(m) || longs.some((i) => aUneLettrePres(m, i)));
  });
}
