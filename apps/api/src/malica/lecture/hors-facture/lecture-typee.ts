/**
 * La pièce typée : le moteur arithmétique, les phrases et les lignes, réunis.
 *
 * Pour un type hors facture (procès-verbal, relevé, quittance), la lecture est celle du moteur
 * (ce qu'il prouve par ses montants), COMPLÉTÉE par :
 *
 * - les phrases de la grille (`lecture-par-motifs.ts`) : une valeur lue derrière sa phrase est
 *   « conforme » ;
 * - les lignes d'un relevé (`lignes-de-releve.ts`) : prouvées une à une par le solde progressif ;
 * - les preuves de la grille, de forme SOMME, évaluées ici sur ce qui a été lu (total = parties,
 *   par rangée quand les parties sont d'une parcelle répétée, le total venant alors de l'en-tête) :
 *   ce qui se ferme devient « prouvé », ce qui ne se ferme pas « signalé » — jamais corrigé.
 *
 * Le moteur reste prioritaire : une valeur qu'il a prouvée n'est jamais remplacée par une phrase ;
 * une valeur qu'il n'a que lue derrière un repère et qu'une phrase contredit est signalée.
 * Aucun code de champ n'est écrit ici : tout vient de la grille (R3, R4). Aucun verdict comptable
 * ni réglementaire : une somme qui se ferme est une arithmétique, pas un jugement.
 */
import type { RefDeJeton, SortieDuSudoku, JetonDuSudoku } from "@malica/sudoku";

import type { ContexteDuSudoku } from "../sudoku.ts";
import { lireLesLignesDuReleve, type FermetureDuReleve } from "./lignes-de-releve.ts";
import { lireParLesMotifs, type ValeurRefusee } from "./lecture-par-motifs.ts";

interface ChampTypee {
  readonly valeur: string;
  readonly refs: readonly RefDeJeton[];
  readonly statut: "prouve" | "conforme" | "deduit" | "signale";
}

type RangeeTypee = Readonly<Record<string, ChampTypee>>;

export interface PieceTypee {
  readonly champs: Readonly<Record<string, ChampTypee>>;
  readonly rangees: readonly RangeeTypee[];
  readonly fermeture?: FermetureDuReleve;
  readonly refuses: readonly ValeurRefusee[];
}

interface Somme {
  readonly total: string;
  readonly parties: readonly {
    readonly code: string;
    readonly signe: 1 | -1;
    readonly facultative: boolean;
  }[];
}

/** Les preuves de la grille de forme somme, déjà traduites en expression. */
function sommesDeLaGrille(contexte: Pick<ContexteDuSudoku, "grille">): Somme[] {
  const sommes: Somme[] = [];
  for (const p of contexte.grille.preuves as readonly {
    statut?: string;
    variante?: string | null;
    expression?: unknown;
    partielle?: boolean;
  }[]) {
    const e = p.expression as
      { op?: string; total?: string; parties?: string[] } | null | undefined;
    if (!e || e.op !== "somme" || !e.total || !e.parties || p.statut === "a_traduire" || p.variante)
      continue;
    sommes.push({
      total: e.total,
      parties: e.parties.map((x) => {
        const signe: 1 | -1 = x.startsWith("-") ? -1 : 1;
        const code = x.replace(/^-/u, "").replace(/\?$/u, "");
        return { code, signe, facultative: x.endsWith("?") };
      }),
    });
  }
  return sommes;
}

const entier = (v: string | undefined): bigint | null =>
  v !== undefined && /^\d+$/u.test(v) ? BigInt(v) : null;

export function lireLaPieceTypee(
  sortie: SortieDuSudoku,
  jetons: readonly JetonDuSudoku[],
  contexte: ContexteDuSudoku,
  decimales: number,
): PieceTypee {
  const champs: Record<string, ChampTypee> = {};
  // 1. Le moteur d'abord : ce qu'il a lu ou prouvé n'est jamais remplacé.
  for (const [code, c] of Object.entries(sortie.champs)) {
    if (c.valeur === null || c.statut === "absent" || c.statut === "signale") continue;
    champs[code] = { valeur: c.valeur, refs: c.refs, statut: c.statut };
  }
  // 2. Les phrases de la grille complètent ce que le moteur n'a pas lu. Une phrase qui
  //    CONTREDIT une valeur que le moteur n'a fait que lire derrière un repère (`conforme`, pas
  //    prouvée) : aucune des deux ne s'affirme, le champ est signalé (audit OCR du 8 décembre
  //    2026, E-13 : la date de clôture lue comme date d'assemblée, la phrase de l'assemblée
  //    ignorée). Une valeur PROUVÉE par le moteur n'est jamais remplacée.
  const motifs = lireParLesMotifs(jetons, contexte, decimales);
  for (const [code, v] of Object.entries(motifs.champs)) {
    const lu = champs[code];
    if (!lu) champs[code] = { ...v, statut: "conforme" };
    else if (lu.statut === "conforme" && lu.valeur !== v.valeur)
      champs[code] = { ...lu, statut: "signale" };
  }

  // 3. Les rangées : les lignes d'un relevé (prouvées par le solde), sinon les rangées des phrases.
  const lignes = lireLesLignesDuReleve(jetons, contexte.grille, decimales);
  const rangees: Record<string, ChampTypee>[] =
    lignes.lignes.length > 0
      ? lignes.lignes.map((l) => {
          const r: Record<string, ChampTypee> = {};
          for (const [code, valeur] of Object.entries(l)) {
            if (code === "refs" || code === "statut" || typeof valeur !== "string") continue;
            const refs = l.refs[code];
            r[code] = {
              valeur,
              refs: refs ?? Object.values(l.refs).flat().slice(0, 1),
              statut: l.statut === "prouve" ? "prouve" : "signale",
            };
          }
          return r;
        })
      : motifs.rangees.map((r) =>
          Object.fromEntries(
            Object.entries(r).map(([code, v]) => [code, { ...v, statut: "conforme" as const }]),
          ),
        );

  // 4. Les sommes de la grille, évaluées sur ce qui a été lu.
  const dansLesRangees = new Set(rangees.flatMap((r) => Object.keys(r)));
  for (const s of sommesDeLaGrille(contexte)) {
    const codes = [s.total, ...s.parties.map((p) => p.code)];
    const parRangee = s.parties.some((p) => dansLesRangees.has(p.code));
    const cibles: Record<string, ChampTypee>[] = parRangee ? rangees : [champs];
    for (const cible of cibles) {
      const lu = (code: string) => cible[code] ?? champs[code];
      const total = entier(lu(s.total)?.valeur);
      const parties = s.parties.map((p) => ({ p, v: entier(lu(p.code)?.valeur) }));
      if (total === null || parties.some(({ p, v }) => v === null && !p.facultative)) continue;
      const calcule = parties.reduce((a, { p, v }) => a + (v ?? 0n) * BigInt(p.signe), 0n);
      const statut: ChampTypee["statut"] = calcule === total ? "prouve" : "signale";
      for (const code of codes) {
        const c = cible[code] ?? (parRangee ? undefined : champs[code]);
        if (!c || (c.statut === "prouve" && statut === "signale")) continue;
        // Une valeur de l'en-tête partagée par toutes les rangées ne se « prouve » que si toutes
        // se ferment : elle ne change donc pas de statut ici (la rangée porte la preuve).
        if (parRangee && cible !== undefined && !(code in cible)) continue;
        cible[code] = { ...c, statut };
      }
    }
  }
  return {
    champs,
    rangees,
    ...(lignes.fermeture.statut !== "absent" ? { fermeture: lignes.fermeture } : {}),
    refuses: motifs.refuses,
  };
}
