/**
 * La relecture zoomée : un numéro ou une date restés signalés se relisent seuls ; une seconde
 * lecture qui rend le MÊME texte avec assurance marque le jeton `relu`, sinon rien ne change.
 *
 *   node --experimental-strip-types --test src/malica/lecture/la-relecture-zoomee-confirme-un-jeton.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SortieDuSudoku } from "@malica/sudoku";

import { avecLesConfirmations, jetonsDEnTeteARelire } from "./relecture.ts";
import type { PageToken } from "./token-plan.ts";

const jeton = (ordinal: number, text: string): PageToken => ({
  page: 1,
  ordinal,
  text,
  x0: 0.1,
  y0: 0.1,
  x1: 0.2,
  y1: 0.12,
  confidence: 0.97,
});

const tokens = [jeton(0, "N°"), jeton(1, "2026-0118"), jeton(2, "فاتورة"), jeton(3, "01/03/2026")];
const genres = new Map([
  ["numero_facture", "identifiant"],
  ["date_emission", "date"],
  ["raison_sociale_emetteur", "texte"],
]);
const sortie = (statut: string) =>
  ({
    champs: {
      numero_facture: { valeur: "2026-0118", refs: [{ page: 1, ordinal: 1 }], statut },
      date_emission: { valeur: "2026-03-01", refs: [{ page: 1, ordinal: 3 }], statut: "conforme" },
      raison_sociale_emetteur: { valeur: "فاتورة", refs: [{ page: 1, ordinal: 2 }], statut },
    },
  }) as unknown as SortieDuSudoku;

describe("la relecture zoomée", () => {
  it("relit les identifiants et dates signalés, en latin, pas les autres", () => {
    assert.deepEqual(jetonsDEnTeteARelire(tokens, sortie("signale"), genres), [1]);
    assert.deepEqual(jetonsDEnTeteARelire(tokens, sortie("conforme"), genres), []);
  });

  it("marque relu le jeton relu à l'identique avec assurance, et seulement lui", () => {
    const relus = avecLesConfirmations(
      tokens,
      [1],
      [{ texte: "2026-0118", confiance: 0.99 }],
      0.96,
    );
    assert.equal(relus[1]!.relu, true);
    assert.equal(relus[1]!.text, "2026-0118");
    for (const [l, pourquoi] of [
      [{ texte: "2026-0113", confiance: 0.99 }, "un autre texte"],
      [{ texte: "2026-0118", confiance: 0.9 }, "sous le seuil"],
    ] as const) {
      const r = avecLesConfirmations(tokens, [1], [l], 0.96);
      assert.equal(r[1]!.relu, undefined, pourquoi);
      assert.equal(r[1]!.text, "2026-0118", pourquoi);
    }
  });

  it("le deux-points d'étiquette collé au jeton ne compte pas comme un caractère", () => {
    const t = [jeton(0, "27:")];
    assert.equal(
      avecLesConfirmations(t, [0], [{ texte: "27", confiance: 0.99 }], 0.96)[0]!.relu,
      true,
    );
    assert.equal(
      avecLesConfirmations(t, [0], [{ texte: "21", confiance: 0.99 }], 0.96)[0]!.relu,
      undefined,
    );
  });
});
