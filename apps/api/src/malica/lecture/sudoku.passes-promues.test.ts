/**
 * Les passes promues en production (16 décembre 2026) : `resoudreLaPiece` applique la règle du
 * banc (`promouvoirLOmbre`) aux passes que `lecture.promue_<passe>` allume, avant la garde du
 * jeton partagé. Pièces FICTIVES, moteur simulé : aucune base, aucun réseau.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import type { EntreeDuSudoku, Grille, SortieDuSudoku } from "@malica/sudoku";
import { ClientEnFile } from "../../client-en-file.ts";
import { PASSES_PROMOUVABLES } from "./ombre-promue.ts";
import { lireLeContexteDuSudoku, resoudreLaPiece, type ContexteDuSudoku } from "./sudoku.ts";

const grille = { champs: [], preuves: [] } as unknown as Grille;

const sortie = (issue: string, ht: string, ombre?: Record<string, unknown>) =>
  ({
    issue,
    solutions: issue === "prouvee" ? 1 : 0,
    champs: {
      total_ht: { statut: issue === "prouvee" ? "prouve" : "signale", valeur: ht, refs: [] },
    },
    preuves: {},
    combinaisons: 1,
    ...(ombre ? { ombre } : {}),
  }) as unknown as SortieDuSudoku;

const contexteAvec = (passesPromues?: ContexteDuSudoku["passesPromues"]) =>
  ({
    grille,
    pack: {},
    ...(passesPromues ? { passesPromues } : {}),
  }) as unknown as ContexteDuSudoku;

describe("les passes promues en production", () => {
  it("une passe promue qui prouve tient lieu de l'actif", () => {
    const actif = sortie("aucune", "1", { sudoku_complexe: sortie("prouvee", "9") });
    const o = resoudreLaPiece([], contexteAvec(["sudoku_complexe"]), () => actif);
    assert.equal(o.issue, "prouvee");
    assert.equal(o.champs["total_ht"]?.valeur, "9");
  });

  it("sans passe promue, l'ombre ne change jamais la décision", () => {
    const actif = sortie("aucune", "1", { sudoku_complexe: sortie("prouvee", "9") });
    for (const c of [contexteAvec(), contexteAvec([])]) {
      const o = resoudreLaPiece([], c, () => actif);
      assert.equal(o.issue, "aucune");
      assert.equal(o.champs["total_ht"]?.valeur, "1");
    }
  });

  it("deux passes promues qui prouvent autre chose : un doute, l'actif reste", () => {
    const actif = sortie("aucune", "1", {
      reconciliation_globale: sortie("prouvee", "8"),
      sudoku_complexe: sortie("prouvee", "9"),
    });
    const o = resoudreLaPiece(
      [],
      contexteAvec(["reconciliation_globale", "sudoku_complexe"]),
      () => actif,
    );
    assert.equal(o.issue, "aucune");
    assert.equal(o.champs["total_ht"]?.valeur, "1");
  });

  it("une passe promue qui prouve autre chose qu'un actif prouvé : deux preuves, rien d'affirmé", () => {
    const actif = {
      ...sortie("prouvee", "1", { sudoku_complexe: sortie("prouvee", "9") }),
      lignes: { statut: "prouve", rangees: [] } as unknown as NonNullable<SortieDuSudoku["lignes"]>,
    };
    const o = resoudreLaPiece([], contexteAvec(["sudoku_complexe"]), () => actif);
    assert.equal(o.issue, "ambigue");
    assert.equal(o.lignes?.statut, "signale", "des lignes que prouvait un total contesté");
    assert.equal(o.champs["total_ht"]?.statut, "signale");
  });

  it("une passe promue qui prouve la même chose tient lieu de l'actif prouvé", () => {
    const actif = sortie("prouvee", "9", { sudoku_complexe: sortie("prouvee", "9") });
    const o = resoudreLaPiece([], contexteAvec(["sudoku_complexe"]), () => actif);
    assert.equal(o.issue, "prouvee");
    assert.equal(o.champs["total_ht"]?.valeur, "9");
  });

  it("une passe promue qui ne prouve rien ne retire ni une preuve ni un signalement", () => {
    for (const issue of ["prouvee", "signalee"]) {
      const actif = sortie(issue, "1", { sudoku_complexe: sortie("aucune", "9") });
      const o = resoudreLaPiece([], contexteAvec(["sudoku_complexe"]), () => actif);
      assert.equal(o.issue, issue);
      assert.equal(o.champs["total_ht"]?.valeur, "1");
    }
  });

  it("la promotion s'applique à chaque appel du moteur, l'entrée intacte", () => {
    const vues: EntreeDuSudoku[] = [];
    const moteur = (e: EntreeDuSudoku) => {
      vues.push(e);
      return sortie("aucune", "1", { taux_implicites: sortie("prouvee", "7") });
    };
    const o = resoudreLaPiece([], contexteAvec([...PASSES_PROMOUVABLES]), moteur);
    assert.equal(o.champs["total_ht"]?.valeur, "7");
    assert.ok(vues.length >= 1);
  });
});

const BASE = process.env["DATABASE_URL_ADMIN"] ?? process.env["DATABASE_URL"];
const JOUR = "2026-12-16";

describe("les passes promues, lues en base", { skip: !BASE }, () => {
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

  const contexteDe = async (grilleCode: string) => {
    const c = await pool.connect();
    try {
      return await lireLeContexteDuSudoku(c, packId, grilleCode, "TND", JOUR);
    } finally {
      c.release();
    }
  };

  it("la facture reçoit les 4 passes, dans l'ordre des lots", async () => {
    assert.deepEqual((await contexteDe("facture")).passesPromues, [...PASSES_PROMOUVABLES]);
  });

  it("aucune autre grille n'en reçoit", async () => {
    for (const g of ["releve_bancaire", "pv_ago", "ticket_caisse"])
      assert.deepEqual((await contexteDe(g)).passesPromues, [], g);
  });

  it("le plafond de la recherche relâchée reste à 20", async () => {
    assert.equal((await contexteDe("facture")).plafondRechercheRelachee, 20);
  });
});
