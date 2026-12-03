/**
 * Un taux se saisit en pourcentage et se garde en fraction : le passage de l'un à l'autre déplace la virgule
 * dans la chaîne, sans flottant ni arrondi. Valeurs d'essai FICTIVES.
 */
import { describe, expect, it } from "vitest";

import {
  fractionVersPourcent,
  genreDeDefaut,
  nombreDeDecimales,
  pourcentVersFraction,
} from "../fiscalite-lisible";

describe("le pourcentage et la fraction se répondent, sans arrondi", () => {
  it.each([
    ["7", "0.07"],
    ["7.25", "0.0725"],
    ["21", "0.21"],
    ["100", "1"],
    ["0", "0"],
    ["0.5", "0.005"],
    ["0.0001", "0.000001"],
    ["7.00", "0.07"],
  ])("%s %% se garde %s", (pourcent, fraction) => {
    expect(pourcentVersFraction(pourcent)).toBe(fraction);
  });

  it.each(["101", "1000", "7.12345", "-1", "abc", "", "1e2", "7,5"])(
    "%s n'est pas un taux lisible",
    (saisie) => {
      expect(pourcentVersFraction(saisie)).toBeNull();
    },
  );

  it.each([
    ["0.070000", "7"],
    ["0.0725", "7.25"],
    ["0.21", "21"],
    ["1", "100"],
    ["1.000000", "100"],
    ["0", "0"],
    ["0.000100", "0.01"],
    ["0.2150", "21.5"],
  ])("la fraction %s se lit %s %%", (fraction, pourcent) => {
    expect(fractionVersPourcent(fraction)).toBe(pourcent);
  });

  it("aller et retour : ce qui se lit se resaisit à l'identique", () => {
    for (const f of ["0.07", "0.0725", "0.21", "0.5", "1", "0.000001"])
      expect(pourcentVersFraction(fractionVersPourcent(f))).toBe(f);
  });
});

describe("les petites lectures", () => {
  it("les décimales significatives d'un timbre tapé", () => {
    expect(nombreDeDecimales("1")).toBe(0);
    expect(nombreDeDecimales("1.500")).toBe(1);
    expect(nombreDeDecimales("1.2345")).toBe(4);
  });
  it("un défaut se nomme par sa cause : un trou, un chevauchement, ou autre chose", () => {
    expect(genreDeDefaut("refus.referentiel.manquant")).toBe("trou");
    expect(genreDeDefaut("refus.referentiel.ambigu")).toBe("chevauchement");
    expect(genreDeDefaut("refus.autre")).toBe("autre");
  });
});
