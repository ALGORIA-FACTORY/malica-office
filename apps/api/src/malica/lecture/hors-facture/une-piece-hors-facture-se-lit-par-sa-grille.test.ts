/**
 * Une pièce hors facture se lit par la grille de son titre, dans le sudoku de production (OCR-26,
 * OCR-27, OCR-38) : le procès-verbal, le relevé, la quittance ne passent plus par la grille
 * « facture » ; ce qu'ils disent s'inscrit sous la grille de leur type, sans désigner de montants
 * de facture.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/une-piece-hors-facture-se-lit-par-sa-grille.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../../client-en-file.ts";
import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../../scan/referentiel-d-essai.ts";
import {
  creerLeSudoku,
  lireLeContexteDuSudoku,
  type ChampsLusAInscrire,
  type ContexteDuSudokuBranche,
} from "../sudoku.ts";
import type { VisionRead } from "../vision.ts";
import { chargerLePlan, DOSSIER_FICTIF, type NomDePlan } from "./jeu.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-06-30";

describe(
  "la lecture de production d'une pièce hors facture",
  {
    skip: !(BASE && moteurDisponible()),
  },
  () => {
    let pool: pg.Pool;
    let packId: string;
    before(async () => {
      pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
      const { rows } = await pool.query<{ id: string }>(
        `select id from ref_packs_v where jurisdiction = 'TN'
        and effective_from <= $1::date order by effective_from desc limit 1`,
        [JOUR],
      );
      packId = rows[0]!.id;
    });
    after(async () => {
      await pool.end();
    });

    async function lire(
      plan: NomDePlan,
      modifier?: (p: ReturnType<typeof chargerLePlan>) => ReturnType<typeof chargerLePlan>,
      typeDeclare?: string,
      /** La grille que la base ne rend pas : la lecture tombe après avoir reconnu le type. */
      grilleEnPanne?: string,
    ) {
      const inscrits: ChampsLusAInscrire[] = [];
      const grillesLues: string[] = [];
      const sudoku = creerLeSudoku(
        {
          async rpc<T>(_d: string, methode: string, args: unknown[] = []): Promise<T> {
            if (methode === "contexteSudoku") {
              if (args[2] === grilleEnPanne) throw new Error("la grille ne se lit pas");
              const c = await pool.connect();
              try {
                grillesLues.push(String(args[2]));
                const contexte = await lireLeContexteDuSudoku(
                  c,
                  packId,
                  String(args[2]),
                  "TND",
                  String(args[4]),
                );
                return {
                  ...contexte,
                  mode: "observe",
                  relectureDesCellules: false,
                  zonesParIa: 0,
                } satisfies ContexteDuSudokuBranche as T;
              } finally {
                c.release();
              }
            }
            if (methode === "inscrireChampsLus") inscrits.push((args as [ChampsLusAInscrire])[0]);
            return undefined as T;
          },
          async contenu(): Promise<never> {
            throw new Error("hors base");
          },
        },
        {
          pieceId: "p",
          dossierId: "d",
          packId,
          recueLe: JOUR,
          dates: REGLES_DE_LECTURE_D_ESSAI.dates,
          devise: deviseDEssai(3),
          dossier: {
            matricule: DOSSIER_FICTIF.matricule,
            raisonSociale: DOSSIER_FICTIF.raisonSociale,
          },
          tiers: [],
          ...(typeDeclare ? { typeDeclare } : {}),
        },
      );
      const lecture = {
        tokens: modifier ? modifier(chargerLePlan(plan)) : chargerLePlan(plan),
        lecteur: "pdf-text",
        selection: { document_date: null },
      } as unknown as VisionRead;
      const rendue = await sudoku.lire(lecture);
      const champs = sudoku.champsAInscrire(rendue);
      if (champs) inscrits.push(champs);
      return { rendue, lecture, inscrits, grillesLues, sudoku };
    }

    it("un PV d'AGO : inscrit sous pv_ago, les résolutions en rangs, rien de facture désigné", async () => {
      const r = await lire("pv-ago");
      assert.equal(r.rendue, r.lecture, "aucune désignation de facture");
      assert.equal(r.sudoku.prouvee(r.rendue), false);
      assert.equal(r.inscrits.length, 1);
      const i = r.inscrits[0]!;
      assert.equal(i.grille, "pv_ago");
      assert.equal(i.issue, "prouvee");
      const v = (champ: string, rang: number | null = null) =>
        i.champs.find((c) => c.champ === champ && c.rang === rang);
      assert.equal(v("date_assemblee")?.valeur, "2026-06-23");
      assert.equal(v("date_assemblee")?.statut, "conforme");
      assert.ok((v("date_assemblee")?.citations.length ?? 0) > 0, "la date cite ses jetons");
      assert.equal(v("votes_pour", 3)?.valeur, "2000");
      assert.equal(v("votes_pour", 3)?.statut, "prouve");
      assert.equal(i.champs.filter((c) => c.champ === "resolution_numero").length, 4);
    });

    it("un vote écrit par un modèle de vision : signalé, jamais prouvé, et la pièce avec lui", async () => {
      const juste = (await lire("pv-ago")).inscrits[0]!;
      const vote = juste.champs.find((c) => c.champ === "votes_pour" && c.rang === 3)!;
      const cite = vote.citations[0] as { page: number; ordinal: number };
      for (const [ou, marque] of [
        ["le plan de la lecture", { luPar: "un-modele", confidence: 0 }],
        ["le plan gardé en base, qui ne nomme pas l'auteur", { confidence: 0 }],
      ] as const) {
        const i = (
          await lire("pv-ago", (p) =>
            p.map((t) =>
              t.page === cite.page && t.ordinal === cite.ordinal ? { ...t, ...marque } : t,
            ),
          )
        ).inscrits[0]!;
        const v = i.champs.find((c) => c.champ === "votes_pour" && c.rang === 3);
        assert.equal(v?.valeur, "2000", `${ou} : la valeur se montre`);
        assert.equal(v?.statut, "signale", ou);
        assert.equal(i.issue, "signalee", ou);
        assert.ok(
          i.champs.some((c) => c.statut === "prouve"),
          "ce que le modèle n'a pas écrit reste prouvé",
        );
      }
    });

    it("la recherche interrompue a son avertissement en base, dit dans les trois langues", async () => {
      const { rows } = await pool.query<{ locale: string }>(
        `select l.locale from ref.avertissements_de_lecture a
           join ref.labels l on l.ns = 'avertissement_lecture' and l.key = a.code
          where a.code = 'recherche_interrompue' order by l.locale`,
      );
      assert.deepEqual(
        rows.map((r) => r.locale),
        ["ar", "en", "fr"],
      );
    });

    it("un relevé dont la grille tombe en panne : la lecture échoue, elle ne se rend pas vide", async () => {
      await assert.rejects(
        lire("releve-credits", undefined, undefined, "releve_bancaire"),
        /la grille ne se lit pas/,
      );
    });

    it("un relevé : inscrit sous releve_bancaire, ses lignes, sa fermeture", async () => {
      const r = await lire("releve-credits");
      const i = r.inscrits[0]!;
      assert.equal(i.grille, "releve_bancaire");
      assert.equal(i.issue, "prouvee");
      const lien = i.champs.find((c) => c.champ === "ligne_lien_piece" && c.rang === 4);
      assert.equal(lien?.valeur, "0711");
      assert.equal(
        i.champs.filter((c) => c.champ === "ligne_debit" || c.champ === "ligne_credit").length,
        7,
      );
    });

    it("une quittance : inscrite sous recu_quittance, le net reçu prouvé", async () => {
      const r = await lire("quittance-retenue");
      const i = r.inscrits[0]!;
      assert.equal(i.grille, "recu_quittance");
      assert.equal(i.champs.find((c) => c.champ === "montant_recu")?.valeur, "49658681");
      assert.equal(i.champs.find((c) => c.champ === "montant_recu")?.statut, "prouve");
    });

    const sansTitre = (p: ReturnType<typeof chargerLePlan>) =>
      p.filter((t) => !/^PROC[ÈE]S/iu.test(t.text));

    it("une pièce sans titre connu ni type déclaré se lit SANS GRILLE : rien n'est affirmé", async () => {
      const r = await lire("pv-ago", sansTitre);
      assert.equal(r.rendue, r.lecture, "la lecture rendue est celle du lecteur");
      assert.ok(
        r.grillesLues.every((g) => g === "facture"),
        `grilles lues : ${r.grillesLues.join(",")}`,
      );
      assert.equal(r.inscrits.length, 1);
      const i = r.inscrits[0]!;
      assert.equal(i.grille, null, "aucune grille : le type n'est pas reconnu");
      assert.equal(i.issue, "aucune");
      assert.deepEqual(
        i.champs.map((c) => c.champ),
        [null],
        "une seule ligne de tentative, aucune valeur",
      );
    });

    it("sans titre, le type DÉCLARÉ par la personne désigne la grille", async () => {
      const r = await lire("pv-ago", sansTitre, "pv_ago");
      assert.equal(r.inscrits[0]?.grille, "pv_ago");
    });

    it("une facture déclarée sans titre reconnu reste lue par la grille facture", async () => {
      const r = await lire("pv-ago", sansTitre, "facture_achat");
      assert.equal(r.inscrits[0]?.grille, "facture");
    });
  },
);
