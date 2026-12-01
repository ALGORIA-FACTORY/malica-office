/**
 * Les lignes d'un relevé : chaque mouvement, son sens, son numéro de facture, et le relevé qui
 * se ferme (ancien solde + crédits − débits = nouveau solde). Plans FICTIFS NORVALINE.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/lignes-de-releve.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { jetonsDuSudoku, type ContexteDuSudoku } from "../sudoku.ts";
import { chargerLePlan, contexteDeLaGrille, type NomDePlan } from "./jeu.ts";
import { lireLesLignesDuReleve } from "./lignes-de-releve.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("les lignes d'un relevé", { skip: !BASE }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;
  before(async () => {
    pool = new pg.Pool({ connectionString: BASE });
    contexte = (await contexteDeLaGrille(pool, "releve_bancaire")).contexte;
  });
  after(async () => {
    await pool.end();
  });
  const lire = (
    plan: NomDePlan,
    plansModifies?: (p: ReturnType<typeof chargerLePlan>) => ReturnType<typeof chargerLePlan>,
  ) => {
    const p = chargerLePlan(plan);
    return lireLesLignesDuReleve(
      jetonsDuSudoku(plansModifies ? plansModifies(p) : p, deviseDEssai(3), contexte, false),
      contexte.grille,
      3,
    );
  };

  it("débits : cinq mouvements, leur sens, leur facture", () => {
    const r = lire("releve-debits");
    assert.equal(r.lignes.length, 5);
    assert.deepEqual(
      r.lignes.map((l) => [l.ligne_date_operation, l.ligne_debit, l.ligne_credit ?? null]),
      [
        ["2026-01-13", "467800", null],
        ["2026-01-22", "1760847", null],
        ["2026-01-25", "15100000", null],
        ["2026-01-31", "22000", null],
        ["2026-01-31", "4180", null],
      ],
    );
    assert.deepEqual(
      r.lignes.map((l) => l.ligne_lien_piece ?? null),
      ["FAC-26M12LIV-266322", "F-2026-2061", null, null, null],
    );
    assert.equal(r.lignes[1]!.ligne_numero_cheque, "4490345");
    assert.equal(r.lignes[0]!.ligne_libelle, "VIR EMIS SIRVANE STORE SARL");
    assert.equal(r.lignes[0]!.ligne_solde_apres, "45861172");
  });

  it("un chèque annoncé « CHQ N° » se lit aussi (le repère « Chq », puis « N° » sauté)", () => {
    const r = lire("releve-debits", (p) =>
      p.map((t) => (t.text === "CHEQUE" ? { ...t, text: "CHQ" } : t)),
    );
    assert.equal(r.lignes[1]!.ligne_numero_cheque, "4490345");
  });

  it("crédits : le sens se lit au solde, la facture sans lettre se lit aussi", () => {
    const r = lire("releve-credits");
    assert.equal(r.lignes.length, 7);
    const cr = r.lignes[3]!;
    assert.equal(cr.ligne_credit, "29879203");
    assert.equal(cr.ligne_debit ?? null, null);
    assert.equal(cr.ligne_sens, "credit");
    assert.equal(cr.ligne_date_valeur, "2026-03-24");
    assert.equal(cr.ligne_lien_piece, "0711");
  });

  it("le relevé se ferme : ancien solde + crédits − débits = nouveau solde", () => {
    const r = lire("releve-credits");
    assert.equal(r.ouverture?.valeur, "60991172");
    assert.equal(r.fermeture.statut, "prouve");
    assert.equal(r.fermeture.attendu, "67187367");
    assert.equal(r.fermeture.calcule, "67187367");
    assert.equal(r.fermeture.totalDebits, "23683008");
    assert.equal(r.fermeture.totalCredits, "29879203");
  });

  it("un montant lu de travers casse la fermeture : la ligne en écart est signalée, le relevé n'est pas prouvé", () => {
    const r = lire("releve-debits", (p) =>
      p.map((t) => (t.text === "467,800" ? { ...t, text: "467,900" } : t)),
    );
    assert.equal(r.fermeture.statut, "signale");
    assert.deepEqual(r.fermeture.ecarts, [0]);
    assert.equal(r.lignes[0]!.statut, "signale");
    assert.equal(r.lignes[1]!.statut, "prouve");
  });
});
