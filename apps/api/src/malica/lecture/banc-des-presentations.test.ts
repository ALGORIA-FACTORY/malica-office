/**
 * Le banc des présentations donne au moteur les jetons d'un plan dans l'ordre d'un OCR.
 * Le banc lui-même tourne contre une base (voir l'en-tête du module).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { jetonsDuPlan } from "./banc-des-presentations.ts";

describe("banc des présentations — le plan en jetons", () => {
  it("de haut en bas, puis de gauche à droite, quel que soit l'ordre du plan", () => {
    const jetons = jetonsDuPlan([
      { texte: "19,000", x0: 0.8, y0: 0.5, x1: 0.9, y1: 0.51 },
      { texte: "Total HT", x0: 0.1, y0: 0.5, x1: 0.3, y1: 0.51 },
      { texte: "Facture", x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.11 },
    ]);
    assert.deepEqual(
      jetons.map((j) => j.text),
      ["Facture", "Total", "HT", "19,000"],
    );
  });
});
