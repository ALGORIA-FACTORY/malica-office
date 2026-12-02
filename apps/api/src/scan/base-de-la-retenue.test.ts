/**
 * La base d'une retenue se relit sur la facture imprimée — jamais devinée.
 *
 * Un net qui ne ferme pas sans retenue rend un jugement « incohérent » SANS montants : la base et
 * la TVA se lisent alors sur leur texte imprimé, à condition qu'il n'ait qu'une lecture.
 *
 *   node --experimental-strip-types --test src/scan/base-de-la-retenue.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { baseDeLaRetenue } from "./base-de-la-retenue.ts";
import { deviseDEssai } from "./devise-d-essai.ts";
import type { ResultatNormalisation } from "./normaliser-montants.ts";

const devise = deviseDEssai(3);

function jugement(
  retenus: { bases: Array<number | null>; tva: number | null },
  imprime: { bases: Array<string | null>; tva: string | null },
): ResultatNormalisation {
  return {
    etat: retenus.tva === null ? "incoherent" : "tranche",
    montants: {
      bases: retenus.bases.map((ht) => ({ ht, taux: "0.19" })),
      tva: retenus.tva,
      autres: [],
      ttc: null,
    },
    imprime: { ...imprime, autres: [], ttc: null },
  } as unknown as ResultatNormalisation;
}

describe("la base de la retenue", () => {
  it("un jugement qui ferme : les montants que le moteur retient", () => {
    assert.deepEqual(
      baseDeLaRetenue(
        jugement({ bases: [15000000], tva: 2850000 }, { bases: ["15 000,000"], tva: "2 850,000" }),
        devise,
      ),
      { ht: "15000.000", tva: "2850.000", decimales: 3 },
    );
  });

  it("un jugement incohérent : le texte imprimé, base et TVA, s'ils n'ont qu'une lecture", () => {
    assert.deepEqual(
      baseDeLaRetenue(
        jugement({ bases: [null], tva: null }, { bases: ["400,000"], tva: "76,000" }),
        devise,
      ),
      { ht: "400.000", tva: "76.000", decimales: 3 },
    );
  });

  it("plusieurs bases : leur somme ; une base illisible : aucune base", () => {
    assert.equal(
      baseDeLaRetenue(
        jugement(
          { bases: [null, null], tva: null },
          { bases: ["100,000", "300,000"], tva: "76,000" },
        ),
        devise,
      ).ht,
      "400.000",
    );
    assert.equal(
      baseDeLaRetenue(
        jugement({ bases: [null, null], tva: null }, { bases: ["100,000", null], tva: "76,000" }),
        devise,
      ).ht,
      null,
    );
  });

  it("rien d'imprimé : rien n'est inventé", () => {
    assert.deepEqual(
      baseDeLaRetenue(jugement({ bases: [null], tva: null }, { bases: [null], tva: null }), devise),
      { ht: null, tva: null, decimales: 3 },
    );
  });
});
