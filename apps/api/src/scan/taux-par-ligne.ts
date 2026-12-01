/**
 * Retrouver le taux de TVA des lignes qui n'en portent pas — fonction pure.
 *
 * ================================================================= POURQUOI
 *
 * Recette du 27 novembre 2026, ligne OCR-44 : un achat manuscrit à plusieurs
 * taux, lu à 100 % juste (quatre lignes, HT, TVA, timbre, TTC), est sorti
 * « Les montants de cette pièce ne se recoupent pas ». Aucune ligne ne portait
 * de code de TVA, et la normalisation concluait « taux inconnu » : une fausse
 * alerte sur une pièce correcte.
 *
 * Une ligne seule retrouve déjà son taux (`analyse.ts`, « le taux que la
 * facture prouve »). Plusieurs lignes le peuvent aussi, à la même condition :
 * la facture imprime sa TVA ET son total, et UN SEUL partage des taux du
 * paramétrage entre les lignes sans code fait tenir les deux.
 *
 * ============================================================ CE QUI LA RETIENT
 *
 *   — la TVA imprimée vaut Σ arrondi(base × taux), à la tolérance d'arrondi du
 *     paramétrage (le calcul même de `normaliserMontants`) ;
 *   — et la facture ENTIÈRE tient sous ce partage (le total, les droits, la
 *     retenue : `verifier`, la normalisation complète) ;
 *   — et aucun autre partage ne tient. Deux codes de même taux (EXO et EXPORT,
 *     à 0 %) font deux partages : l'imputation comptable diffère, rien ne
 *     tranche, la pièce est refusée plutôt que devinée.
 *
 * Rien ici n'est une valeur du métier : les taux et la tolérance viennent du
 * paramétrage daté, par l'appelant. Les deux garde-fous de volume ne sont pas
 * des règles fiscales — ils bornent le calcul, et au-delà la pièce reste « à
 * préciser » comme avant.
 */
import { tvaDeBase } from "./normaliser-montants.ts";

/** Au-delà, la répartition n'est plus une preuve mais une loterie : on s'arrête. */
const REPARTITIONS_MAX = 32;
/** Borne du calcul : le nombre de sommes partielles distinctes retenues en même temps. */
const SOMMES_PARTIELLES_MAX = 50_000;

export interface EntreeDesTauxParLigne {
  /** Le code lu de chaque ligne ; absent, vide ou inconnu du paramétrage : à retrouver. */
  codes: ReadonlyArray<string | null | undefined>;
  /** La base imprimée de chaque ligne, en unités mineures ; null : elle ne se lit pas. */
  bases: ReadonlyArray<number | null>;
  /** La TVA imprimée, en unités mineures ; null : elle ne se lit pas. */
  tva: number | null;
  /** Les taux en vigueur, par code (« TVA19 » → « 0.190000 »). */
  taux: ReadonlyMap<string, string>;
  /** L'écart d'arrondi admis sur la TVA, en unités mineures. */
  tolerance: number;
}

export type TauxParLigne<N> =
  /** Rien à retrouver, ou rien à calculer : le chemin d'avant s'applique. */
  | { issue: "sans_objet" }
  /** Aucun partage ne tient la TVA et la facture entière. */
  | { issue: "aucun" }
  /** Plusieurs partages tiennent : on ne choisit pas. */
  | { issue: "plusieurs"; nombre: number }
  /** Un seul : le code de chaque ligne, et la normalisation qu'il donne. */
  | { issue: "un"; codes: string[]; normalisation: N };

/**
 * Cherche le partage des taux entre les lignes sans code. `verifier` rejoue la
 * normalisation COMPLÈTE de la facture pour un partage donné, et dit s'il la
 * fait tenir sans rien déduire de plus (une pièce ne porte jamais deux
 * valeurs déduites).
 */
export function retrouverLesTauxDesLignes<N>(
  e: EntreeDesTauxParLigne,
  verifier: (codes: string[]) => N | null,
): TauxParLigne<N> {
  const inconnues = e.codes.flatMap((c, i) => (c && e.taux.has(c) ? [] : [i]));
  if (inconnues.length === 0 || e.tva === null) return { issue: "sans_objet" };
  if (inconnues.some((i) => e.bases[i] === null || e.bases[i] === undefined))
    return { issue: "sans_objet" };

  const codesDuParametrage = [...e.taux.keys()];
  // La TVA des lignes au code connu est acquise.
  let fixe = 0;
  for (let i = 0; i < e.codes.length; i++) {
    const code = e.codes[i];
    if (code && e.taux.has(code)) {
      const base = e.bases[i];
      if (base === null || base === undefined) return { issue: "sans_objet" };
      fixe += tvaDeBase(base, e.taux.get(code)!);
    }
  }

  // Sommes partielles : somme de TVA → les partages (une liste de codes) qui y mènent.
  const plafond = e.tva - fixe + e.tolerance;
  let etats = new Map<number, string[][]>([[0, [[]]]]);
  for (const i of inconnues) {
    const base = e.bases[i]!;
    const suivants = new Map<number, string[][]>();
    for (const [somme, partages] of etats) {
      for (const code of codesDuParametrage) {
        const s = somme + tvaDeBase(base, e.taux.get(code)!);
        if (s > plafond) continue;
        const liste = suivants.get(s) ?? [];
        for (const p of partages) {
          if (liste.length >= REPARTITIONS_MAX) return { issue: "plusieurs", nombre: liste.length };
          liste.push([...p, code]);
        }
        suivants.set(s, liste);
      }
    }
    if (suivants.size > SOMMES_PARTIELLES_MAX) return { issue: "sans_objet" };
    etats = suivants;
  }

  const candidats: string[][] = [];
  for (const [somme, partages] of etats) {
    if (Math.abs(fixe + somme - e.tva) <= e.tolerance) candidats.push(...partages);
  }
  const tenus: Array<{ codes: string[]; normalisation: N }> = [];
  for (const partage of candidats) {
    const codes = e.codes.map((c, i) => {
      const k = inconnues.indexOf(i);
      return k >= 0 ? partage[k]! : c!;
    });
    const normalisation = verifier(codes);
    if (normalisation !== null) tenus.push({ codes, normalisation });
  }
  if (tenus.length === 0) return { issue: "aucun" };
  if (tenus.length > 1) return { issue: "plusieurs", nombre: tenus.length };
  return { issue: "un", ...tenus[0]! };
}
