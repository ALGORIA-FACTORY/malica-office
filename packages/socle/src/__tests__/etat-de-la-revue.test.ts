/**
 * Où en est une pièce qui n'est pas une facture (24 décembre 2026) : un relevé prouvé se disait
 * « Non lue » dans la file, jugé avec les règles d'une facture.
 */
import { describe, expect, it } from "vitest";

import { etatDeLaRevue, seRevoitParSaChemise, type FaitsDeLaRevue } from "../etat-de-la-revue.ts";

const etat = (sur: Partial<FaitsDeLaRevue>) =>
  etatDeLaRevue({ issue: "libre", suitUnSens: false, releve: null, ...sur });

describe("l'état de la revue d'une pièce", () => {
  it("un relevé avance : à compléter, à rapprocher, en cours, à classer", () => {
    const releve = (ferme: boolean, lignes: number, ouvertes: number) =>
      etat({ releve: { ferme, lignes, ouvertes } });
    expect(releve(false, 0, 0)).toBe("a_completer");
    expect(releve(true, 0, 0)).toBe("a_rapprocher");
    expect(releve(true, 4, 1)).toBe("rapprochement_en_cours");
    expect(releve(true, 4, 0)).toBe("a_classer");
  });

  it("un type sans proposition est à classer ; les autres suivent les règles d'une facture", () => {
    expect(etat({ issue: "libre" })).toBe("a_classer");
    expect(etat({ issue: "jamais" })).toBe("a_classer");
    expect(etat({ issue: "proposee" })).toBeNull();
    expect(etat({ issue: null })).toBeNull();
    // Un avoir, un bon : il a un sens, il se revoit comme une facture.
    expect(etat({ issue: "libre", suitUnSens: true })).toBeNull();
  });

  it("se revoit par sa chemise ce qui n'a ni écriture proposée ni sens", () => {
    expect(seRevoitParSaChemise("libre", false)).toBe(true);
    expect(seRevoitParSaChemise("proposee", false)).toBe(false);
    expect(seRevoitParSaChemise("libre", true)).toBe(false);
    expect(seRevoitParSaChemise(null, false)).toBe(false);
  });
});
