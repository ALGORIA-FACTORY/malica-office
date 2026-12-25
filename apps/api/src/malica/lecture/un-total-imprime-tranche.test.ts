/**
 * Ce qui est imprimé sous un libellé tranche entre deux preuves, et contredit une preuve qui
 * l'ignore (revue du moteur, 25 décembre 2026). Pièces FICTIVES, vrai moteur, vraie grille.
 *
 * Il faut une base migrée (`DATABASE_URL_ADMIN`) et le moteur WASM construit.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { deviseDEssai } from "../../scan/devise-d-essai.ts";
import {
  GRILLE_DE_LA_LECTURE_CITEE,
  jetonsDuSudoku,
  lireLeContexteDuSudoku,
  resoudreLaPiece,
  type ContexteDuSudoku,
} from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";

const MOTEUR = moteurDisponible();
const BASE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-11-10";
const devise = deviseDEssai(3);

/** Un pied de facture : une rangée par libellé, son montant aligné à droite. */
function pied(rangees: ReadonlyArray<readonly [string, string, number?]>): PageToken[] {
  const mots: PageToken[] = [];
  const poser = (text: string, x0: number, y0: number, confidence?: number) =>
    mots.push({
      page: 1,
      ordinal: mots.length,
      text,
      x0,
      y0,
      x1: x0 + text.length * 0.008,
      y1: y0 + 0.015,
      ...(confidence === undefined ? {} : { confidence }),
    });
  rangees.forEach(([libelle, montant, confiance], k) => {
    const y = 0.5 + 0.03 * k;
    let x = 0.5;
    for (const m of libelle.split(" ")) {
      poser(m, x, y);
      x += (m.length + 1) * 0.008;
    }
    poser(montant, 0.9 - montant.length * 0.008, y, confiance);
  });
  return mots;
}

describe("un total imprimé sous son libellé tranche", { skip: !(MOTEUR && BASE) }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;

  before(async () => {
    pool = new pg.Pool({ connectionString: BASE });
    const { rows } = await pool.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN'
        and effective_from <= $1::date order by effective_from desc limit 1`,
      [JOUR],
    );
    const c = await pool.connect();
    try {
      contexte = await lireLeContexteDuSudoku(
        c,
        rows[0]!.id,
        GRILLE_DE_LA_LECTURE_CITEE,
        "TND",
        JOUR,
      );
    } finally {
      c.release();
    }
  });
  after(async () => {
    await pool.end();
  });

  const jouer = (plan: PageToken[], texteExact = false) =>
    resoudreLaPiece(
      jetonsDuSudoku(plan, devise, contexte, false, texteExact),
      contexte,
      undefined,
      undefined,
      undefined,
      texteExact,
    );

  it("un net à payer contradictoire signale la pièce et désigne l'écart", () => {
    const o = jouer(
      pied([
        ["Total HT", "300,000"],
        ["TVA 19 %", "57,000"],
        ["Total TTC", "357,000"],
        ["Net à payer", "957,000"],
      ]),
    );
    assert.equal(o.issue, "signalee", JSON.stringify(o));
    assert.ok(
      o.ecarts_de_libelle?.some((e) => e.genre === "contredit" && e.lu === "957000"),
      JSON.stringify(o.ecarts_de_libelle),
    );
    assert.ok(Object.values(o.champs).every((c) => c.statut !== "prouve"));
  });
});
