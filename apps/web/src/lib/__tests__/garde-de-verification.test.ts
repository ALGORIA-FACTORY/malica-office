/**
 * La garde du bouton « C'est bon » (audit du 1er décembre 2026 : OCR-34).
 *
 * Le bouton n'avait aucune condition : un total non lu, un total que rien ne prouve, un avoir
 * lu comme un achat, tout passait. La garde est une fonction pure du Socle (`alerteDeLecture`)
 * et de ce que la personne a fait : rien à confirmer, elle ne s'offre pas ; une valeur à
 * vérifier, elle ne s'offre qu'après un geste explicite.
 */
import { describe, expect, it } from "vitest";

import { gardeDeVerification, CLE_DE_L_ALERTE, seRegleAuCrayon } from "../garde-de-verification";

describe("la garde de « C'est bon »", () => {
  it("laisse passer une pièce sans alerte, sans rien demander", () => {
    expect(gardeDeVerification(null, false)).toEqual({ offert: true, aConfirmer: false });
    expect(gardeDeVerification(undefined, false)).toEqual({ offert: true, aConfirmer: false });
  });

  it("ne s'offre pas quand il n'y a rien à confirmer (total absent, rien de lu, type non reconnu)", () => {
    for (const code of ["non_lue", "total_absent", "type_non_reconnu"] as const) {
      const g = gardeDeVerification({ code, niveau: "bloque" }, true);
      expect(g).toEqual({ offert: false, aConfirmer: false });
    }
  });

  it("ne s'offre qu'après la confirmation, quand une valeur est à vérifier", () => {
    for (const code of [
      "total_en_ecart",
      "calcul_incomplet",
      "total_non_verifie",
      "non_controlee",
      "avoir",
      "autre_societe",
    ] as const) {
      const alerte = { code, niveau: "confirmer" } as const;
      expect(gardeDeVerification(alerte, false)).toEqual({ offert: false, aConfirmer: true });
      expect(gardeDeVerification(alerte, true)).toEqual({ offert: true, aConfirmer: true });
    }
  });

  it("dit chaque alerte par une clé de message", () => {
    expect(Object.keys(CLE_DE_L_ALERTE).sort()).toEqual(
      [
        "autre_societe",
        "avoir",
        "calcul_incomplet",
        "lue_en_partie",
        "non_controlee",
        "non_lue",
        "total_absent",
        "total_en_ecart",
        "total_non_verifie",
        "type_non_reconnu",
        "valeur_a_verifier",
      ].sort(),
    );
  });

  /*
   * 9 décembre 2026, « un geste » : des cases « À vérifier » encore à régler retiennent le
   * bouton, même confirmé ; un blocage reste un blocage.
   */
  it("attend les cases à vérifier, même après la confirmation", () => {
    expect(gardeDeVerification(null, false, 2)).toEqual({ offert: false, aConfirmer: false });
    const alerte = { code: "total_non_verifie", niveau: "confirmer" } as const;
    expect(gardeDeVerification(alerte, true, 1)).toEqual({ offert: false, aConfirmer: false });
    expect(gardeDeVerification(alerte, true, 0)).toEqual({ offert: true, aConfirmer: true });
    expect(gardeDeVerification({ code: "non_lue", niveau: "bloque" }, true, 3)).toEqual({
      offert: false,
      aConfirmer: false,
    });
  });
});

describe("ce que « C'est bon » attend (revue du 10 décembre 2026)", () => {
  it("un jugement inconnu (en cours, en échec) n'offre pas le bouton", () => {
    expect(gardeDeVerification(null, false, 0, false)).toEqual({
      offert: false,
      aConfirmer: false,
    });
    expect(gardeDeVerification(null, false, 0, true).offert).toBe(true);
  });

  it("seules les cases réglables au crayon attendent un geste", () => {
    for (const c of [
      "issuer",
      "document_date",
      "totals.vat",
      "totals.withholding",
      "other_charges[0].amount",
      "articles[2].tax_code",
    ])
      expect(seRegleAuCrayon(c), c).toBe(true);
    for (const c of ["references.invoice_number", "references.matricule_fiscal", "currency"])
      expect(seRegleAuCrayon(c), c).toBe(false);
  });
});
