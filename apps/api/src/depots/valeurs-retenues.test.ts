/** Le montant retenu, et la devise dont il relève : celle de sa source, jamais de sa valeur. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { totalRetenu, valeursDeLaPiece } from "./valeurs-retenues.ts";

const avecTotal = (valeur: string | null, corrige: boolean) =>
  valeursDeLaPiece({
    lu: {},
    dit: { emetteur: null, date: null, ttc: null },
    enTete: { grille: "recu_quittance", roles: new Map([["total", { valeur, corrige }]]) },
    decimales: 2,
  });

describe("le total retenu dit sa source", () => {
  it("corrigé au crayon, il vient de l'en-tête, même égal à celui du jugement", () => {
    assert.deepEqual(totalRetenu(avecTotal("1000", true), "10.00"), {
      montant: "10.00",
      deLEnTete: true,
    });
  });

  it("vidé au crayon, il ne revient pas au jugement", () => {
    assert.deepEqual(totalRetenu(avecTotal(null, true), "10.00"), {
      montant: null,
      deLEnTete: true,
    });
  });

  it("seulement lu, il ne remplit qu'un vide", () => {
    const lu = avecTotal("1000", false);
    assert.deepEqual(totalRetenu(lu, "12.00"), { montant: "12.00", deLEnTete: false });
    assert.deepEqual(totalRetenu(lu, null), { montant: "10.00", deLEnTete: true });
  });

  it("sans en-tête, le jugement vaut", () => {
    assert.deepEqual(totalRetenu(undefined, "12.00"), { montant: "12.00", deLEnTete: false });
  });
});
