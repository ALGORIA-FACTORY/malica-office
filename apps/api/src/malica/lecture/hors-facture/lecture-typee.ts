/**
 * La pièce typée : le moteur arithmétique, les phrases et les lignes, réunis.
 *
 * Pour un type hors facture (procès-verbal, relevé, quittance), la lecture est celle du moteur
 * (ce qu'il prouve par ses montants), COMPLÉTÉE par :
 *
 * - les phrases de la grille (`lecture-par-motifs.ts`) : une valeur lue derrière sa phrase est
 *   « conforme » ;
 * - le relevé bancaire, quand la grille en traduit les preuves (`op: releve`) : son solveur Rust
 *   (`packages/sudoku/src/releve.rs`) en lit les colonnes, les soldes, les reports et les lignes,
 *   et ne prouve que ce qui se ferme de bout en bout (décision du dirigeant, 19 décembre 2026) ;
 * - les preuves de la grille, de forme SOMME, évaluées ici sur ce qui a été lu (total = parties,
 *   par rangée quand les parties sont d'une parcelle répétée, le total venant alors de l'en-tête) :
 *   ce qui se ferme devient « prouvé », ce qui ne se ferme pas « signalé » — jamais corrigé ;
 * - la preuve « montant en lettres = montant en chiffres » (`op: lettres`), évaluée de même.
 *
 * Le moteur reste prioritaire : une valeur qu'il a prouvée n'est jamais remplacée par une phrase ;
 * une valeur qu'il n'a que lue derrière un repère et qu'une phrase contredit est signalée.
 * Une lecture TRONQUÉE (des pages non lues, `lecture.pages_max`) ne prouve rien : tout ce
 * qu'elle a lu s'affiche, signalé au plus.
 * Aucun code de champ n'est écrit ici : tout vient de la grille (R3, R4). Aucun verdict comptable
 * ni réglementaire : une somme qui se ferme est une arithmétique, pas un jugement.
 */
import {
  lireLeReleve,
  type JetonDuSudoku,
  type RefDeJeton,
  type SortieDuReleve,
  type SortieDuSudoku,
} from "@malica/sudoku";

import type { ContexteDuSudoku } from "../sudoku.ts";
import { lireParLesMotifs, type ValeurRefusee } from "./lecture-par-motifs.ts";

/** L'opération des preuves de grille que joue le solveur du relevé (`releve.rs`). */
export const OP_DU_RELEVE = "releve";

interface ChampTypee {
  readonly valeur: string;
  readonly refs: readonly RefDeJeton[];
  readonly statut: "prouve" | "conforme" | "deduit" | "signale";
}

type RangeeTypee = Readonly<Record<string, ChampTypee>>;

export interface PieceTypee {
  readonly champs: Readonly<Record<string, ChampTypee>>;
  readonly rangees: readonly RangeeTypee[];
  /** Ce que le solveur du relevé a fermé, ou pourquoi il ne l'a pas fait. */
  readonly releve?: Pick<SortieDuReleve, "statut" | "preuves" | "ecarts" | "raison">;
  /** Des pages n'ont pas été lues : rien n'est prouvé (`lecture_tronquee`). */
  readonly tronque?: boolean;
  /** Les jetons que le solveur du relevé demande de relire en grand (`a_relire`). */
  readonly aRelire?: readonly RefDeJeton[];
  readonly refuses: readonly ValeurRefusee[];
}

/** La structure du relevé que la grille traduit (P12, `regle: un_seul_sens`), ou nulle. */
function structureDuReleve(
  grille: ContexteDuSudoku["grille"],
): { readonly periode: { readonly debut?: string; readonly fin?: string } } | null {
  for (const p of grille.preuves as readonly { statut?: string; expression?: unknown }[]) {
    const e = p.expression as {
      op?: string;
      regle?: string;
      periode?: { debut?: string; fin?: string };
    } | null;
    if (p.statut === "a_traduire" || e?.op !== OP_DU_RELEVE || e.regle !== "un_seul_sens") continue;
    return { periode: e.periode ?? {} };
  }
  return null;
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

/** L'opération des preuves « le montant en lettres égale le montant en chiffres » (`lettres.rs`). */
const OP_DES_LETTRES = "lettres";

/** Les preuves `lettres` de la grille : le champ des lettres, et ceux qu'il doit égaler. */
function lettresDeLaGrille(
  contexte: Pick<ContexteDuSudoku, "grille">,
): { readonly champ: string; readonly egalA: readonly string[] }[] {
  return (contexte.grille.preuves as readonly { statut?: string; expression?: unknown }[]).flatMap(
    (p) => {
      const e = p.expression as
        { op?: string; champ?: string; egal_a?: string[] } | null | undefined;
      if (e?.op !== OP_DES_LETTRES || !e.champ || !e.egal_a) return [];
      if (p.statut === "a_traduire") return [];
      return [{ champ: e.champ, egalA: e.egal_a.map((x) => x.replace(/\?$/u, "")) }];
    },
  );
}

const entier = (v: string | undefined): bigint | null =>
  v !== undefined && /^\d+$/u.test(v) ? BigInt(v) : null;

export function lireLaPieceTypee(
  sortie: SortieDuSudoku,
  jetons: readonly JetonDuSudoku[],
  contexte: ContexteDuSudoku,
  decimales: number,
  options: { readonly tronque?: boolean } = {},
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
  //    Un texte libre dont un mot a pu être mal lu (`JetonDuSudoku.douteux`) n'a rien pour le
  //    prouver : il reste à vérifier, comme le moteur le fait de ses propres textes (`assurance`).
  const motifs = lireParLesMotifs(jetons, contexte, decimales);
  const textes = new Set(
    contexte.grille.champs.filter((c) => c.type === "texte").map((c) => c.code),
  );
  const douteux = new Set(jetons.filter((j) => j.douteux).map((j) => `${j.page}:${j.ordinal}`));
  const statutLu = (code: string, refs: readonly RefDeJeton[]): "conforme" | "signale" =>
    textes.has(code) && refs.some((r) => douteux.has(`${r.page}:${r.ordinal}`))
      ? "signale"
      : "conforme";
  for (const [code, v] of Object.entries(motifs.champs)) {
    const lu = champs[code];
    if (!lu) champs[code] = { ...v, statut: statutLu(code, v.refs) };
    else if (lu.statut === "conforme" && lu.valeur !== v.valeur)
      champs[code] = { ...lu, statut: "signale" };
  }

  // 3. Le relevé : son solveur lit l'en-tête (soldes, totaux, dates, banque) et les lignes. Ce
  //    qu'il PROUVE l'emporte sur une valeur seulement lue ; ce qu'il lit complète, et contredit
  //    une valeur lue autrement : le champ est alors signalé.
  const structure = structureDuReleve(contexte.grille);
  const releve =
    structure === null
      ? null
      : lireLeReleve({
          jetons,
          grille: contexte.grille,
          pack: contexte.pack,
          ...(options.tronque ? { tronque: true } : {}),
          periode: {
            debut: structure.periode.debut
              ? (champs[structure.periode.debut]?.valeur ?? null)
              : null,
            fin: structure.periode.fin ? (champs[structure.periode.fin]?.valeur ?? null) : null,
          },
          ...(contexte.releve ?? {}),
        });
  for (const [code, v] of Object.entries(releve?.champs ?? {})) {
    const lu = champs[code];
    if (!lu || (v.statut === "prouve" && lu.statut !== "prouve")) champs[code] = v;
    else if (lu.statut !== "prouve" && lu.valeur !== v.valeur)
      champs[code] = { ...lu, statut: "signale" };
  }

  // Les rangées : les lignes du relevé, sinon les rangées des phrases.
  const rangees: Record<string, ChampTypee>[] =
    releve !== null && releve.lignes.length > 0
      ? releve.lignes.map((l) => ({ ...l }))
      : motifs.rangees.map((r) =>
          Object.fromEntries(
            Object.entries(r).map(([code, v]) => [code, { ...v, statut: statutLu(code, v.refs) }]),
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
  // 5. Le montant en lettres et le montant en chiffres : deux écritures de la même somme. Le
  //    moteur ne les compare que sur une pièce dont les chiffres se ferment ; une quittance qui
  //    n'imprime qu'un montant n'a pas d'autre preuve que ses lettres. Égaux : prouvés tous deux.
  //    Différents : signalés, sauf ce que le moteur a prouvé.
  for (const { champ, egalA } of lettresDeLaGrille(contexte)) {
    const lettres = entier(champs[champ]?.valeur);
    const lus = egalA.filter((code) => entier(champs[code]?.valeur) !== null);
    if (lettres === null || lus.length === 0) continue;
    const egaux = lus.filter((code) => entier(champs[code]?.valeur) === lettres);
    const statut: ChampTypee["statut"] = egaux.length > 0 ? "prouve" : "signale";
    for (const code of [champ, ...(egaux.length > 0 ? egaux : lus)]) {
      const c = champs[code]!;
      if (c.statut !== "prouve") champs[code] = { ...c, statut };
    }
  }
  // 6. Une lecture tronquée ne prouve rien : ce qu'elle a lu s'affiche, signalé.
  if (options.tronque) {
    for (const cible of [champs, ...rangees])
      for (const [code, c] of Object.entries(cible))
        if (c.statut === "prouve") cible[code] = { ...c, statut: "signale" };
  }
  return {
    champs,
    rangees,
    ...(releve !== null && releve.statut !== "absent"
      ? {
          releve: {
            statut: releve.statut,
            preuves: releve.preuves,
            ecarts: releve.ecarts,
            ...(releve.raison ? { raison: releve.raison } : {}),
          },
        }
      : {}),
    ...(options.tronque ? { tronque: true } : {}),
    ...(releve?.a_relire?.length ? { aRelire: releve.a_relire } : {}),
    refuses: motifs.refuses,
  };
}

const RANG_DU_RELEVE: Readonly<Record<string, number>> = { prouve: 2, signale: 1 };

/**
 * La relecture d'un relevé est-elle meilleure ? Le relevé doit se fermer MIEUX (absent, puis
 * signalé, puis prouvé), et aucun champ que la lecture d'avant prouvait ne change de valeur.
 */
export function releveMieuxLu(avant: PieceTypee, apres: PieceTypee): boolean {
  const rang = (p: PieceTypee) => RANG_DU_RELEVE[p.releve?.statut ?? "absent"] ?? 0;
  if (rang(apres) <= rang(avant)) return false;
  return Object.entries(avant.champs).every(
    ([code, c]) => c.statut !== "prouve" || apres.champs[code]?.valeur === c.valeur,
  );
}

/**
 * Les jetons du plan que le solveur du relevé demande de relire (`aRelire`), sur une seule page
 * (la première nommée) et au plus `plafond` : leurs indices dans le plan. `null` : rien à relire.
 */
export function jetonsDuReleveARelire(
  tokens: readonly { readonly page: number; readonly ordinal: number }[],
  lue: PieceTypee,
  plafond: number,
): { readonly page: number; readonly indices: readonly number[] } | null {
  const refs = lue.aRelire ?? [];
  const page = refs[0]?.page;
  if (page === undefined) return null;
  const indices = refs
    .filter((r) => r.page === page)
    .map((r) => tokens.findIndex((t) => t.page === r.page && t.ordinal === r.ordinal))
    .filter((i) => i >= 0)
    .slice(0, plafond);
  return indices.length > 0 ? { page, indices } : null;
}

/** Un lecteur de relecture : le plan, les jetons nommés relus par lui ; `null` s'il n'a rien lu. */
export type LecteurDeJetons<T> = (indices: readonly number[]) => Promise<readonly T[] | null>;

/**
 * LA RELECTURE DES JETONS D'UN RELEVÉ, lecteur après lecteur (R2, 24 décembre 2026). Les lecteurs
 * passent dans l'ordre (le second lecteur en grand, puis le modèle de vision) sur les MÊMES
 * jetons du plan d'avant ; le premier dont le plan fait un relevé mieux lu (`releveMieuxLu`) est
 * gardé. Un lecteur qui ne change rien, ou ne ferme pas mieux le relevé, passe la main au
 * suivant : aucun ne décide seul, la fermeture décide. `null` : aucun plan gardé.
 */
export async function relireLesJetonsDuReleve<T extends { readonly text: string }>(
  tokens: readonly T[],
  indices: readonly number[],
  avant: PieceTypee,
  lire: (plan: readonly T[]) => Promise<PieceTypee>,
  lecteurs: readonly LecteurDeJetons<T>[],
): Promise<{
  readonly tokens: readonly T[];
  readonly changees: number;
  readonly lecteur: number;
} | null> {
  for (const [lecteur, relire] of lecteurs.entries()) {
    const relus = await relire(indices);
    if (!relus) continue;
    const changees = relus.filter((t, i) => t !== tokens[i]).length;
    if (changees === 0) continue;
    if (releveMieuxLu(avant, await lire(relus))) return { tokens: relus, changees, lecteur };
  }
  return null;
}
