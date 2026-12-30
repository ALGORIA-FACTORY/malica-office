/**
 * Le banc des présentations (Lot 0 et Lot 1 du moteur, 14 décembre 2026) : un corpus FICTIF
 * de plans OCR (`outils/banc-des-presentations/generer.mjs`) donné à la chaîne de
 * production, sans OCR ni IA : fragments → `decouperEnMots` → `mesurerLaPiece` (jetons,
 * contexte lu en base, moteur WebAssembly). Il mesure, il ne change rien.
 *
 *   DATABASE_URL_ADMIN=… node --experimental-strip-types \
 *     apps/api/src/malica/lecture/banc-des-presentations.ts <corpus.json> <sortie.json>
 *
 * Puis `outils/banc-des-presentations/compter.mjs` (le rapport) et `comparer.mjs` (deux
 * sorties : décisions identiques à l'octet, nouveaux champs retirés, et le temps).
 */
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { resoudre, type SortieDuSudoku } from "@malica/sudoku";

import { ClientEnFile } from "../../client-en-file.ts";
import {
  JOUR_PAR_DEFAUT,
  mesurerLaPiece,
  poserLesBornesDuBanc,
  type PieceDuBanc,
} from "./banc-sans-ia.ts";
import { decouperEnMots } from "./mots.ts";
import { lireLesReglesDeLecture } from "./regles-de-lecture.ts";
import type { PageToken } from "./token-plan.ts";

/** Un fragment du plan : un texte et sa boîte, en coordonnées de page normalisées. */
export interface FragmentDuPlan {
  readonly texte: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

interface CasDuBanc {
  readonly id: string;
  readonly famille: string;
  readonly perturbation: string;
  readonly taux: number;
  readonly articles: number;
  readonly fragments: readonly FragmentDuPlan[];
  readonly concepts: Record<string, unknown>;
}

/** Les jetons d'une page, dans l'ordre de sortie d'un OCR : de haut en bas, puis de gauche à droite. */
export function jetonsDuPlan(fragments: readonly FragmentDuPlan[]): PageToken[] {
  const tokens: PageToken[] = [];
  const ordre = [...fragments].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  for (const f of ordre) tokens.push(...decouperEnMots(f.texte, f, 1, tokens.length));
  return tokens;
}

async function banc(corpus: string, sortie: string): Promise<void> {
  const cas = JSON.parse(readFileSync(corpus, "utf8")) as CasDuBanc[];
  const db = new pg.Pool({
    Client: ClientEnFile,
    connectionString: process.env["DATABASE_URL_ADMIN"],
    max: 2,
  });
  try {
    const { rows } = await db.query<{ id: string; currency: string }>(
      `select id, currency from ref_packs_v where jurisdiction = 'TN' and effective_from <= $1::date order by effective_from desc limit 1`,
      [JOUR_PAR_DEFAUT],
    );
    const pack = rows[0];
    if (!pack) throw new Error("aucun pack TN en base");
    const c = await db.connect();
    try {
      const regles = await lireLesReglesDeLecture(c, pack.id, JOUR_PAR_DEFAUT);
      poserLesBornesDuBanc(regles.cotes, regles.cotes);
    } finally {
      c.release();
    }
    const resultats = [];
    for (const k of cas) {
      const tokens = jetonsDuPlan(k.fragments);
      let appels = 0;
      const piece: PieceDuBanc = {
        corpus: "presentations",
        id: k.id,
        type: k.famille.startsWith("R") ? "ticket" : "facture",
        grille: "facture",
        rendu: k.perturbation,
        langue: "fr",
        gabarit: k.famille,
        devise: pack.currency,
        deviseDuDossier: pack.currency,
        jour: "2026-11-15",
        sens: null,
        dossier: null,
        concepts: k.concepts as never,
        confondus: { date_emission: "date_operation" },
        verite: "partielle",
        releve: () =>
          Promise.resolve({ tokens, lecteur: "plan fictif", millisecondes: 0 }) as never,
      };
      const t0 = performance.now();
      let retenue: SortieDuSudoku | null = null;
      const mesure = await mesurerLaPiece(
        db,
        pack.id,
        piece,
        undefined,
        (e) => {
          appels++;
          return resoudre(e);
        },
        false,
        (etat) => {
          retenue = etat.sortie;
        },
      );
      const ms = performance.now() - t0;
      resultats.push({
        ...k,
        fragments: undefined,
        concepts: undefined,
        ms,
        mesure,
        sortie: retenue,
        appels,
      });
      process.stderr.write(
        `${k.id} ${k.famille} ${k.perturbation} t${k.taux} ${mesure.issue} ${mesure.raison ?? ""}\n`,
      );
    }
    writeFileSync(sortie, JSON.stringify(resultats));
  } finally {
    await db.end();
  }
}

if (process.argv[1] === import.meta.filename) {
  const [corpus, sortie] = process.argv.slice(2);
  if (!corpus || !sortie)
    throw new Error("usage : banc-des-presentations.ts <corpus.json> <sortie.json>");
  await banc(corpus, sortie);
}
