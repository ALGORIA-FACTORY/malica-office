import type { FormatDuMatricule } from "@malica/socle/matricule";
import { describe, expect, it } from "vitest";

import { gabaritDuMatricule, masquer } from "../masque-du-matricule";

// Une forme d'essai, comme le pack la rend : sept chiffres, la lettre, puis deux lettres et trois
// chiffres séparés par « / ». Le module n'en connaît aucune autre.
const FORMAT: FormatDuMatricule = {
  noyau: 7,
  groupes: ["lettre", "lettre", 3],
  separateur: "/",
  etiquettes: [],
  controle: null,
  confusions: [],
};

describe("le masque du matricule fiscal", () => {
  it("pose les séparateurs seuls, au fil de la frappe", () => {
    expect(masquer("1234567", FORMAT).texte).toBe("1234567");
    expect(masquer("1234567a", FORMAT).texte).toBe("1234567A");
    expect(masquer("1234567aa", FORMAT).texte).toBe("1234567A/A");
    expect(masquer("1234567AAM000", FORMAT)).toEqual({
      texte: "1234567A/A/M/000",
      attendu: null,
      complet: true,
    });
  });

  it("refuse tout de suite un caractère qui ne va pas dans sa case, et dit ce qu'elle attend", () => {
    expect(masquer("123A", FORMAT)).toEqual({ texte: "123", attendu: "chiffre", complet: false });
    expect(masquer("12345678", FORMAT)).toEqual({
      texte: "1234567",
      attendu: "lettre",
      complet: false,
    });
  });

  it("remet en forme un matricule collé, quelle que soit son écriture", () => {
    for (const colle of [
      "1234567A/A/M/000",
      "1234567 A A M 000",
      "1234567a-a-m-000",
      " 1234567AAM000 ",
    ])
      expect(masquer(colle, FORMAT).texte).toBe("1234567A/A/M/000");
    // Ce qui dépasse la dernière case est ignoré.
    expect(masquer("1234567AAM0009", FORMAT).texte).toBe("1234567A/A/M/000");
  });

  it("le gabarit montre chaque case et ses séparateurs, et la saisie en est un début", () => {
    const gabarit = gabaritDuMatricule(FORMAT);
    expect(gabarit).toBe("________/_/_/___");
    for (const saisie of ["1", "1234567A", "1234567A/A", "1234567A/A/M/0"])
      expect(gabarit.length).toBeGreaterThanOrEqual(saisie.length);
    const t = masquer("1234567AA", FORMAT).texte;
    expect([...t].every((c, i) => (c === "/" ? gabarit[i] === "/" : gabarit[i] === "_"))).toBe(
      true,
    );
  });
});
