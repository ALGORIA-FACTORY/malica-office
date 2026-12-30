/**
 * La zone que le moteur signale se relit en grand (`relecture-haute-definition.ts`).
 *
 * La pièce est celle du moteur (`le_pied_synthetique_du_lot_7.json`, fictive) : trois lignes, un
 * total brut, une remise globale. Son total brut est lu de travers : le moteur prouve les totaux, pas
 * les lignes, et désigne la rangée de la remise. Le second lecteur est simulé, le reste est réel.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../client-en-file.ts";
import { deviseDEssai } from "../../scan/devise-d-essai.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";

import { jetonsDeLaZone } from "./relecture-haute-definition.ts";
import {
  creerLeSudoku,
  GRILLE_DE_LA_LECTURE_CITEE,
  lireLeContexteDuSudoku,
  type ContexteDuSudoku,
  type ContexteDuSudokuBranche,
} from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";
import type { Releve } from "./vision.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-12-15";

const jeton = (ordinal: number, x0: number, y0: number, text = "x"): PageToken => ({
  page: 1,
  ordinal,
  text,
  x0,
  y0,
  x1: x0 + 0.05,
  y1: y0 + 0.02,
});

describe("les jetons de la zone signalée", () => {
  const plan = [
    jeton(0, 0.1, 0.1),
    jeton(1, 0.1, 0.2),
    jeton(2, 0.5, 0.2),
    jeton(3, 0.1, 0.3),
    jeton(4, 0.5, 0.3),
    jeton(5, 0.1, 0.4),
  ];
  const demande = {
    motif: "remise_sans_total_brut" as const,
    zone: [
      { page: 1, ordinal: 3 },
      { page: 1, ordinal: 4 },
    ],
  };
  it("la zone, puis la rangée juste au-dessus, rien d'autre", () => {
    assert.deepEqual(jetonsDeLaZone(plan, demande, 12), [3, 4, 1, 2]);
  });
  it("jamais plus que le budget, la zone d'abord", () => {
    assert.deepEqual(jetonsDeLaZone(plan, demande, 3), [3, 4, 1]);
    assert.deepEqual(jetonsDeLaZone(plan, demande, 0), []);
  });
  it("une zone absente du plan ne relit rien", () => {
    assert.deepEqual(jetonsDeLaZone(plan, { ...demande, zone: [{ page: 2, ordinal: 3 }] }, 12), []);
  });
});

describe(
  "la zone signalée, de la demande à la relecture",
  { skip: !(BASE && moteurDisponible()) },
  () => {
    let contexte: ContexteDuSudoku;
    let pool: pg.Pool;

    before(async () => {
      pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
      const { rows } = await pool.query<{ id: string }>(
        `select id from ref_packs_v where jurisdiction = 'TN'
        and effective_from <= $1::date order by effective_from desc limit 1`,
        [JOUR],
      );
      const db = await pool.connect();
      try {
        contexte = await lireLeContexteDuSudoku(
          db,
          rows[0]!.id,
          GRILLE_DE_LA_LECTURE_CITEE,
          "TND",
          JOUR,
        );
      } finally {
        db.release();
      }
    });
    after(async () => {
      await pool.end();
    });

    const { cas } = JSON.parse(
      readFileSync(
        new URL(
          "../../../../../packages/sudoku/tests/donnees/le_pied_synthetique_du_lot_7.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as {
      cas: Array<{
        id: string;
        entree: { jetons: Array<Omit<PageToken, "text"> & { texte: string }> };
      }>;
    };
    const juste: PageToken[] = cas
      .find((c) => c.id === "L7-remise-globale-lisible")!
      .entree.jetons.map(({ page, ordinal, texte, x0, y0, x1, y1 }) => ({
        page,
        ordinal,
        text: texte,
        x0,
        y0,
        x1,
        y1,
        confidence: 0.99,
      }));
    const brut = juste.findIndex((t) => t.text === "brut");
    /** « Total brut 225,000 », lu de travers par le premier lecteur. */
    const lue = juste.map((t, i) =>
      i === brut
        ? { ...t, text: "br", confidence: 0.4 }
        : i === brut + 1
          ? { ...t, text: "22S,O", confidence: 0.4 }
          : t,
    );

    const relire = async (allumee: boolean, enGrand: (t: PageToken) => string) => {
      const appels: number[] = [];
      const sudoku = creerLeSudoku(
        {
          async rpc<T>(_depot: string, methode: string): Promise<T> {
            return (
              methode === "contexteSudoku"
                ? ({
                    ...contexte,
                    relectureHauteDefinition: allumee,
                    mode: "designe",
                    relectureDesCellules: true,
                    zonesParIa: 0,
                  } satisfies ContexteDuSudokuBranche)
                : undefined
            ) as T;
          },
          contenu: () => Promise.reject(new Error("hors base")),
        },
        {
          pieceId: "p",
          dossierId: "d",
          packId: "k",
          recueLe: JOUR,
          dates: REGLES_DE_LECTURE_D_ESSAI.dates,
          devise: deviseDEssai(3),
          dossier: { matricule: null, raisonSociale: "ESSAI" },
          tiers: [],
        },
        async (_image, boites) => {
          appels.push(boites.length);
          return boites.map((b) => {
            const t = juste.find((j) => j.x0 === b[0] && j.y0 === b[1])!;
            return { texte: enGrand(t), confiance: 0.99 };
          });
        },
      );
      const r = await sudoku.relireLesCellules(lue, {
        tokens: lue,
        marques: [],
        pages: [{ page: 1, dataUrl: "data:image/png;base64,AA==", cote: 1600 }],
        source: "essai",
        lecteur: "paddle",
        paddleTente: true,
        tokensIn: null,
        tokensOut: null,
      } as unknown as Releve);
      return { r, appels };
    };

    it("allumée par la base", () => {
      assert.equal(contexte.relectureHauteDefinition, true);
    });

    it("éteinte : la demande se dit, et le plan reste celui du premier lecteur", async () => {
      const { r } = await relire(false, (t) => t.text);
      assert.equal(r.hauteDefinition?.motif, "remise_sans_total_brut");
      assert.equal(r.hauteDefinition?.suite, "non_relue");
    });

    it("allumée : le total brut se relit, et les lignes se prouvent", async () => {
      const { r } = await relire(true, (t) => t.text);
      assert.equal(r.hauteDefinition?.suite, "retenue");
      assert.equal(r.issue, "retenue");
      assert.equal(r.tokens[brut + 1]!.text, "225,000");
    });

    it("allumée, une relecture qui ne prouve rien ne change pas le plan", async () => {
      const { r } = await relire(true, (t) => (t.text === "225,000" ? "226,000" : t.text));
      assert.equal(r.hauteDefinition?.suite, "sans_gain");
      assert.equal(r.tokens[brut + 1]!.text, "22S,O");
    });
  },
);
