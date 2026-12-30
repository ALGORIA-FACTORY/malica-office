/**
 * Les pièces juridiques et sociales d'un dossier de société (statuts, extrait du RNE, attestation
 * d'immatriculation, attestation d'affiliation CNSS, contrat, bail, extrait de compte) se lisent
 * par la grille que leur titre désigne, et rien n'en est lu faux.
 *
 * Deux chemins, sur les mêmes pièces fictives (`pieces-juridiques.ts`) :
 *  - le banc sans IA, vérité complète : la classification par le titre, puis chaque champ de la
 *    grille jugé (juste, faux, inventé, muet) ;
 *  - le sudoku de production : la grille sous laquelle la lecture s'inscrit.
 *
 * Et la pièce qu'aucun titre ne désigne se lit sans grille : la grille « facture » n'y affirme
 * plus une date d'opération née d'une date de naissance (1978-12-31), ni un registre de commerce.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/les-pieces-juridiques-se-lisent-sans-valeur-fausse.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../../client-en-file.ts";
import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { DEVISE_D_ESSAI, REGLES_DE_LECTURE_D_ESSAI } from "../../../scan/referentiel-d-essai.ts";
import { mesurerLaPiece, type MesureDeLaPiece, type PieceDuBanc } from "../banc-sans-ia.ts";
import {
  creerLeSudoku,
  lireLeContexteDuSudoku,
  type ChampsLusAInscrire,
  type ContexteDuSudokuBranche,
} from "../sudoku.ts";
import type { VisionRead } from "../vision.ts";
import { recollerLesMilliers } from "../recoller-les-milliers.ts";
import { DOSSIER_FICTIF } from "./jeu.ts";
import { PIECES_JURIDIQUES, planDesLignes, type PieceJuridique } from "./pieces-juridiques.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-10-01";
const NAISSANCE = "1978-12-31";

describe(
  "les pièces juridiques se lisent par leur grille, sans valeur fausse",
  { skip: !(BASE && moteurDisponible()) },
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

    const auBanc = (p: PieceJuridique, grille: string): Promise<MesureDeLaPiece> => {
      const piece: PieceDuBanc = {
        corpus: "juridique",
        id: p.id,
        type: grille,
        grille,
        rendu: "pdf",
        langue: "fr",
        gabarit: null,
        devise: DEVISE_D_ESSAI,
        deviseDuDossier: DEVISE_D_ESSAI,
        jour: JOUR,
        sens: null,
        dossier: { matricule: DOSSIER_FICTIF.matricule, raison: DOSSIER_FICTIF.raisonSociale },
        concepts:
          grille === p.grille ? { ...p.verite, ...(p.rangees ? { lignes: p.rangees } : {}) } : {},
        confondus: {},
        verite: "complete",
        releve: () =>
          Promise.resolve({
            tokens: planDe(p),
            lecteur: "pdf-text",
            millisecondes: 0,
          }),
      };
      return mesurerLaPiece(pool, packId, piece);
    };

    async function enProduction(p: PieceJuridique): Promise<ChampsLusAInscrire[]> {
      const inscrits: ChampsLusAInscrire[] = [];
      const sudoku = creerLeSudoku(
        {
          async rpc<T>(_d: string, methode: string, args: unknown[] = []): Promise<T> {
            if (methode === "contexteSudoku") {
              const c = await pool.connect();
              try {
                const contexte = await lireLeContexteDuSudoku(
                  c,
                  packId,
                  String(args[2]),
                  DEVISE_D_ESSAI,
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
        },
      );
      const rendue = await sudoku.lire({
        tokens: planDe(p),
        lecteur: "pdf-text",
        selection: { document_date: null },
      } as unknown as VisionRead);
      const champs = sudoku.champsAInscrire(rendue);
      if (champs) inscrits.push(champs);
      return inscrits;
    }

    /** Le plan tel que `relever()` le rend : les milliers coupés par leur espace sont recollés. */
    const planDe = (p: PieceJuridique) => recollerLesMilliers(planDesLignes(p.lignes));

    const typees = PIECES_JURIDIQUES.filter((p) => p.grille !== null);

    for (const p of typees) {
      it(`${p.id} : le titre désigne ${p.grille}, chaque champ attendu est juste, aucun faux`, async () => {
        const m = await auBanc(p, p.grille!);
        assert.equal(m.classification?.lue, p.grille);
        assert.deepEqual(
          m.champs
            .filter((c) => c.issue === "faux" || c.issue === "invente")
            .map((c) => `${c.champ} ${c.issue} « ${c.lu} » (attendu ${JSON.stringify(c.attendu)})`),
          [],
        );
        assert.deepEqual(
          p.attendus.filter((a) => m.champs.find((c) => c.champ === a)?.issue !== "juste"),
          [],
          "chaque champ attendu est lu juste",
        );
        assert.ok(
          m.champs.every((c) => c.lu !== NAISSANCE),
          "une date de naissance n'est la date de rien",
        );
      });

      it(`${p.id} : en production, la lecture s'inscrit sous ${p.grille}`, async () => {
        const inscrits = await enProduction(p);
        assert.equal(inscrits.length, 1);
        assert.equal(inscrits[0]!.grille, p.grille);
        assert.ok(inscrits[0]!.champs.every((c) => c.valeur !== NAISSANCE));
      });
    }

    it("l'identifiant unique du RNE n'est jamais le matricule fiscal entier", async () => {
      for (const p of typees.filter((x) => x.grille === "extrait_rne")) {
        const m = await auBanc(p, "extrait_rne");
        const iu = m.champs.find((c) => c.champ === "identifiant_unique");
        assert.equal(iu?.issue, "juste", p.id);
        assert.notEqual(iu?.lu, DOSSIER_FICTIF.matricule, p.id);
      }
    });

    const fiche = PIECES_JURIDIQUES.find((p) => p.grille === null)!;

    it("une pièce sans titre connu s'inscrit sans grille, et rien n'en est affirmé", async () => {
      const inscrits = await enProduction(fiche);
      assert.equal(inscrits.length, 1);
      assert.equal(inscrits[0]!.grille, null);
      assert.equal(inscrits[0]!.issue, "aucune");
      assert.deepEqual(
        inscrits[0]!.champs.map((c) => [c.champ, c.valeur]),
        [[null, null]],
      );
    });

    it("lue de force par la grille facture, une date de naissance n’y devient aucune date", async () => {
      const m = await auBanc(fiche, "facture");
      const lu = (champ: string) => m.champs.find((c) => c.champ === champ)?.lu ?? null;
      assert.equal(lu("date_operation"), null);
      assert.equal(lu("date_emission"), null);
      assert.ok(m.champs.every((c) => c.lu !== NAISSANCE && c.lu !== "1981-03-15"));
    });
  },
);
