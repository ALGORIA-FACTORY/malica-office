/**
 * Une facture n'est prouvée que si ses lignes font un de ses totaux.
 *
 * Son pied se fermait (HT + TVA + timbre = TTC) et la pièce sortait « prouvée », même quand une
 * ligne du tableau n'avait pas été lue, ou aucune. Chaque montant prouvé le reste ; la pièce, elle,
 * est signalée, et la comptabilité lit pourquoi. Une pièce dont la grille n'attend aucune ligne
 * (ticket, avoir, service public) n'est pas concernée : son type le dit, en base.
 *
 *   node --experimental-strip-types --test \
 *     src/malica/lecture/une-facture-prouvee-a-toutes-ses-lignes.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";
import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../client-en-file.ts";
import { deviseDEssai } from "../../scan/devise-d-essai.ts";
import { contexteDeLaGrille, DOSSIER_FICTIF } from "./hors-facture/jeu.ts";
import { planDUneFacture } from "./hors-facture/pieces-juridiques.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { creerLeSudoku, type ContexteDuSudokuBranche } from "./sudoku.ts";
import type { VisionRead } from "./vision.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

const TABLEAU = {
  x: [0.08, 0.45, 0.62, 0.95],
  entete: ["Désignation", "Qté", "P.U. HT", "Montant HT"],
} as const;

/** 3 000,000 HT, 570,000 de TVA, 1,000 de timbre. */
const PIED = [
  ["Total HT", "3000,000"],
  ["TVA 19%", "570,000"],
  ["Timbre fiscal", "1,000"],
  ["Total TTC", "3571,000"],
] as const;
const PAPIER = ["Papier A4", "10", "120,000", "1200,000"];
const TONER = ["Toner noir", "4", "450,000", "1800,000"];

describe(
  "une facture n'est prouvée qu'avec ses lignes",
  {
    skip: !(moteurDisponible() && BASE),
  },
  () => {
    let pool: pg.Pool;
    before(() => {
      pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    });
    after(async () => pool.end());

    const lire = async (
      f: Partial<Parameters<typeof planDUneFacture>[0]>,
      choix: { readonly typeDeclare?: string; readonly grilleChoisie?: string } = {},
    ) => {
      const sudoku = creerLeSudoku(
        {
          async rpc<T>(_d: string, methode: string, args: unknown[] = []): Promise<T> {
            if (methode !== "contexteSudoku") return undefined as T;
            const { contexte } = await contexteDeLaGrille(pool, String(args[2]), String(args[4]));
            return {
              ...contexte,
              mode: "designe",
              relectureDesCellules: false,
              zonesParIa: 0,
            } satisfies ContexteDuSudokuBranche as T;
          },
          async contenu(): Promise<never> {
            throw new Error("hors base");
          },
        },
        {
          pieceId: "p",
          dossierId: "d",
          packId: (await contexteDeLaGrille(pool, "facture")).packId,
          recueLe: "2026-03-12",
          dates: REGLES_DE_LECTURE_D_ESSAI.dates,
          devise: deviseDEssai(3),
          dossier: DOSSIER_FICTIF,
          tiers: [],
          ...choix,
        },
      );
      const rendue = await sudoku.lire({
        tokens: planDUneFacture({ ...TABLEAU, rangees: [PAPIER, TONER], totaux: PIED, ...f }),
        lecteur: "pdf-text",
        selection: {
          document_date: null,
          lines: [],
          articles: [],
          other_charges: [],
          references: {},
          totals: { base_ht: null, vat: null, ttc: null },
        },
      } as unknown as VisionRead);
      const lus = sudoku.champsAInscrire(rendue);
      return {
        grille: lus?.grille,
        issue: lus?.issue,
        constats: sudoku.constats(rendue).map((c) => [c.code, c.detail]),
        statutDu: (champ: string) => lus?.champs.find((c) => c.champ === champ)?.statut,
        designe: rendue.selection.totals.ttc !== null,
        trace: sudoku.verdict(rendue)?.issue,
        lignes: (lus?.champs ?? []).flatMap((c) =>
          c.champ === "montant_ligne_ht" ? [c.valeur] : [],
        ),
      };
    };
    const estProuvee = (r: Awaited<ReturnType<typeof lire>>) => {
      assert.deepEqual([r.issue, r.trace, r.constats], ["prouvee", "prouvee", []]);
      assert.equal(r.designe, true);
    };
    const estSignalee = (r: Awaited<ReturnType<typeof lire>>, code: string, detail: string) => {
      assert.deepEqual([r.issue, r.trace, r.constats], ["signalee", "signalee", [[code, detail]]]);
      // ce que le pied prouve reste prouvé, et sert toujours
      assert.deepEqual([r.statutDu("total_ht"), r.statutDu("total_ttc")], ["prouve", "prouve"]);
      assert.equal(r.designe, true);
    };

    it("toutes ses lignes lues : prouvée", async () => {
      estProuvee(await lire({}));
    });

    it("une ligne illisible : la pièce est signalée et dit l'écart, ses totaux restent prouvés", async () => {
      const r = await lire({ rangees: [PAPIER, ["Toner noir", "", "", "l8OO"]] });
      estSignalee(r, "LIGNES_EN_ECART", "1200.000 ≠ 3000.000");
      assert.deepEqual(r.lignes, ["1200000"], "la ligne lue reste montrée");
    });

    it("aucune ligne lue : la pièce le dit", async () => {
      estSignalee(await lire({ entete: [], rangees: [] }), "LIGNES_NON_LUES", "3000.000");
    });

    it("des lignes en TTC font le total TTC, timbre à part", async () => {
      estProuvee(
        await lire({
          entete: ["Désignation", "Qté", "P.U. TTC", "Montant TTC"],
          rangees: [
            ["Papier A4", "10", "142,800", "1428,000"],
            ["Toner noir", "4", "535,500", "2142,000"],
          ],
        }),
      );
    });

    it("une remise globale : les lignes font le total avant remise", async () => {
      estProuvee(
        await lire({
          totaux: [
            ["Total brut HT", "3000,000"],
            ["Remise 10%", "300,000"],
            ["Total HT", "2700,000"],
            ["TVA 19%", "513,000"],
            ["Timbre fiscal", "1,000"],
            ["Total TTC", "3214,000"],
          ],
        }),
      );
    });

    it("la FODEC dans la base de la TVA : les lignes font le total HT", async () => {
      estProuvee(
        await lire({
          totaux: [
            ["Total HT", "3000,000"],
            ["FODEC 1%", "30,000"],
            ["TVA 19%", "575,700"],
            ["Timbre fiscal", "1,000"],
            ["Total TTC", "3606,700"],
          ],
        }),
      );
    });

    it("un port sans quantité ni prix, et une ligne offerte, sont des lignes", async () => {
      const r = await lire({
        rangees: [
          ["Papier A4", "10", "120,000", "1200,000"],
          ["Toner noir", "4", "445,000", "1780,000"],
          ["Stylo offert", "2", "0,000", "0,000"],
          ["Frais de livraison", "", "", "20,000"],
        ],
      });
      estProuvee(r);
      assert.ok(r.lignes.includes("20000"));
    });

    it("un sous-total reporté n'est pas une ligne", async () => {
      const r = await lire({ rangees: [PAPIER, ["À reporter", "", "", "1200,000"], TONER] });
      estProuvee(r);
      assert.deepEqual(r.lignes, ["1200000", "1800000"]);
    });

    it("l'arrondi d'une facture imprimée à deux décimales ne fait pas un écart", async () => {
      // 1,5 × 66,67 = 100,005 : chaque ligne s'imprime 100,01, et leur vraie somme 200,01.
      estProuvee(
        await lire({
          rangees: [
            ["Câble souple", "1,5", "66,67", "100,01"],
            ["Câble rigide", "1,5", "66,67", "100,01"],
          ],
          totaux: [
            ["Total HT", "200,01"],
            ["TVA 19%", "38,00"],
            ["Timbre fiscal", "1,00"],
            ["Total TTC", "239,01"],
          ],
        }),
      );
    });

    // Le type de la pièce, titre ou déclaration, désigne sa grille ; elle dit si des lignes sont
    // attendues. Aucune liste de types n'est écrite dans le code.
    for (const [quoi, titre, choix] of [
      ["un avoir", "AVOIR", {}],
      ["un ticket de caisse", "TICKET DE CAISSE", {}],
      [
        "une facture de service public choisie au crayon",
        "FACTURE",
        { grilleChoisie: "facture_service_public" },
      ],
      ["un ticket déclaré par la personne", "", { typeDeclare: "ticket_caisse" }],
    ] as const)
      it(`${quoi} sans tableau ne réclame aucune ligne`, async () => {
        const r = await lire({ titre, entete: [], rangees: [] }, choix);
        assert.notEqual(r.grille, "facture");
        assert.deepEqual(r.constats, []);
      });
  },
);
