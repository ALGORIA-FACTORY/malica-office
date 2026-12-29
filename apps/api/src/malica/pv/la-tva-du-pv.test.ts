/**
 * Les chiffres de TVA du PV : ceux de la déclaration du mois. Aucun montant publié quand rien n'a
 * été compté, et ce que le calcul ne porte pas se dit à part.
 *
 *   node --experimental-strip-types --test src/malica/pv/la-tva-du-pv.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DeclarationDeTva, TvaADeclarer } from "@malica/socle/ports/repositories";

import { chiffresDeLaTva } from "./rediger.ts";

/** Le calcul d'un mois ; par défaut, rien n'y compte. */
const calcul = (reste: Partial<TvaADeclarer>): TvaADeclarer => ({
  periode: "2026-10",
  devise: "TND",
  decimales: 3,
  collectee: "0.000",
  deductible: "0.000",
  credit: null,
  tvaRetenue: null,
  pieces: [],
  aCocher: [],
  horsDuCalcul: 0,
  manquantes: [],
  sansPiece: [],
  ...reste,
});
const UN_ACHAT = { pieces: ["a"], deductible: "19.000" };
const deposee = (periode: string, reste: Partial<DeclarationDeTva>): DeclarationDeTva => ({
  id: periode,
  echeanceId: periode,
  pieceId: "pdf",
  periode,
  echeance: "2026-11-20",
  version: 1,
  derniere: true,
  collectee: "0.000",
  deductible: "0.000",
  creditAnterieur: "0.000",
  aPayer: "0.000",
  creditReporte: "0.000",
  motif: null,
  deposeeLe: "2026-11-15",
  parNom: null,
  ...reste,
});
const chiffres = (reste: Partial<TvaADeclarer>, declarations: DeclarationDeTva[] = []) =>
  chiffresDeLaTva(calcul(reste), declarations).map((c) => [c.label, c.valeur]);

describe("la TVA du PV", () => {
  it("rien de compté : aucun montant de TVA, seulement les pièces hors du calcul", () => {
    assert.deepEqual(chiffres({}), []);
    assert.deepEqual(chiffres({ horsDuCalcul: 1 }), [["tvaHorsCalcul", "1"]]);
  });

  it("des pièces comptées et une hors du calcul : les montants, puis cette pièce", () => {
    assert.deepEqual(chiffres({ ...UN_ACHAT, horsDuCalcul: 1 }), [
      ["tvaCollectee", "0.000"],
      ["tvaDeductible", "19.000"],
      ["tva", "-19.000"],
      ["tvaHorsCalcul", "1"],
    ]);
  });

  it("une écriture sans pièce suffit à publier les montants ; mal lue, elle n'y suffit pas", () => {
    const vente = {
      ecritureId: "e",
      libelle: "Cession",
      jour: "2026-10-20",
      sens: "collectee" as const,
      montant: "1520.000",
      horsDuCalcul: false,
    };
    assert.deepEqual(chiffres({ collectee: "1520.000", sansPiece: [vente] }), [
      ["tvaCollectee", "1520.000"],
      ["tvaDeductible", "0.000"],
      ["tva", "1520.000"],
    ]);
    assert.deepEqual(chiffres({ horsDuCalcul: 1, sansPiece: [{ ...vente, horsDuCalcul: true }] }), [
      ["tvaHorsCalcul", "1"],
    ]);
  });

  it("la taxe retenue à un fournisseur étranger s'écrit à part", () => {
    assert.deepEqual(chiffres({ deductible: "190.000", tvaRetenue: "190.000" }).at(-1), [
      "tvaRetenue",
      "190.000",
    ]);
  });

  it("le crédit du mois d'avant s'écrit à part, puis le solde qui en tient compte", () => {
    assert.deepEqual(chiffres(UN_ACHAT, [deposee("2026-09", { creditReporte: "50.000" })]), [
      ["tvaCollectee", "0.000"],
      ["tvaDeductible", "19.000"],
      ["tva", "-19.000"],
      ["tvaCredit", "50.000"],
      ["tvaApresCredit", "-69.000"],
    ]);
  });

  it("une déclaration déposée donne ses montants, même sans pièce au calcul", () => {
    assert.deepEqual(
      chiffres({ horsDuCalcul: 1 }, [
        deposee("2026-10", {
          collectee: "300.000",
          deductible: "100.000",
          creditAnterieur: "50.000",
          aPayer: "150.000",
        }),
      ]),
      [
        ["tvaCollectee", "300.000"],
        ["tvaDeductible", "100.000"],
        ["tva", "200.000"],
        ["tvaCredit", "50.000"],
        ["tvaApresCredit", "150.000"],
      ],
    );
  });
});
