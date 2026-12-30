/**
 * Le calcul que Malica peut demander : une opération, évaluée en décimal.
 *
 * Le modèle ne calcule pas lui-même ; il écrit l'opération, ce module la
 * rend exacte et nomme ses opérandes pour la garde des chiffres. Tout ce qui
 * n'est pas une opération arithmétique simple est refusé, y compris du code.
 */
import { describe, expect, it } from "vitest";

import { evaluerLeCalcul } from "../calcul.ts";

describe("le calcul de Malica", () => {
  it("rend un pourcentage exact, et nomme ses opérandes", () => {
    expect(evaluerLeCalcul("2 450 * 17 / 100")).toEqual({
      valeur: "416.5",
      operandes: ["2450", "17", "100"],
      etapes: ["41650", "416.5"],
      lecture: "2450 × 17 ÷ 100",
      conditions: [],
    });
    expect(evaluerLeCalcul("17 % × 2450").valeur).toBe("416.5");
  });

  it("calcule en décimal, jamais en flottant", () => {
    expect(evaluerLeCalcul("0,1 + 0,2").valeur).toBe("0.3");
    expect(evaluerLeCalcul("1200 * (1 + 19 %)").valeur).toBe("1428");
    expect(evaluerLeCalcul("10 / 3").valeur).toBe("3.333333");
    expect(evaluerLeCalcul("-(2 − 5) ÷ 2").valeur).toBe("1.5");
  });

  it("applique un plancher, un plafond et un seuil", () => {
    expect(evaluerLeCalcul("max(1 000 ; 2 % * 30 000)").valeur).toBe("1000");
    expect(evaluerLeCalcul("min(50 000 ; 7 * 500)").valeur).toBe("3500");
    expect(evaluerLeCalcul("min(3 ; 1 ; 2) + 0,5").valeur).toBe("1.5");
    // Un seuil atteint n'est pas dépassé : le signe écrit le dit, le moteur tranche.
    expect(evaluerLeCalcul("si(60 > 60 ; 3 % * 100 ; 0)").valeur).toBe("0");
    expect(evaluerLeCalcul("si(60 ≥ 60 ; 3 % * 100 ; 0)").valeur).toBe("3");
    expect(evaluerLeCalcul("si(5 < 4 ; 1 ; max(2 ; 3))")).toEqual({
      valeur: "3",
      operandes: ["5", "4", "1", "2", "3"],
      etapes: [],
      lecture: "3",
      conditions: ["5 ≥ 4", "3 ≥ 2"],
    });
  });

  it("garde le résultat de chaque étape, sauf celles de la branche écartée", () => {
    expect(evaluerLeCalcul("1,5 % * 3 + 2 %")).toMatchObject({
      valeur: "0.065",
      etapes: ["0.045", "0.065"],
    });
    expect(evaluerLeCalcul("si(70 > 60 ; 2 * 5 ; 7 * 9)").etapes).toEqual(["10"]);
    expect(evaluerLeCalcul("si(50 > 60 ; 2 * 5 ; 7 * 9)").etapes).toEqual(["63"]);
  });

  it("se relit comme une personne l'écrirait, sans le nom d'une fonction", () => {
    const lu = (expression: string) => {
      const { lecture, conditions } = evaluerLeCalcul(expression);
      return [...conditions, lecture];
    };
    expect(lu("si(31 > 31 ; 2 * 5 ; 0)")).toEqual(["31 ≤ 31", "0"]);
    expect(lu("si(1200 > 1000 ; 1200 * 1 % ; 0)")).toEqual(["1200 > 1000", "1200 × 1 %"]);
    expect(lu("max(100 ; 0.5 * 80)")).toEqual(["100 ≥ 0,5 × 80", "100"]);
    expect(lu("min(5 ; 9 ; 2 + 1) * 4")).toEqual(["2 + 1 ≤ 5", "2 + 1 ≤ 9", "(2 + 1) × 4"]);
    expect(lu("si(1 > 2 ; max(3 ; 4) ; 7)")).toEqual(["1 ≤ 2", "7"]);
    expect(lu("100 / (2 * 5) - (3 - 1)")).toEqual(["100 ÷ (2 × 5) − (3 − 1)"]);
    expect(lu("(1 + 19) % * -(2 - 5)")).toEqual(["(1 + 19) % × −(2 − 5)"]);
  });

  it("refuse ce qui n'est pas une opération", () => {
    for (const e of ["min(2)", "min(2 ; 3", "si(2 ; 3 ; 4)", "si(1 > 0 ; 2)", "pow(2 ; 3)"]) {
      expect(() => evaluerLeCalcul(e), e).toThrow("calcul.invalide");
    }
    for (const e of ["", "abc", "2 +", "(2 + 3", "2 ** 3", "A2*(1+B2)", "process.exit()"]) {
      expect(() => evaluerLeCalcul(e), e).toThrow("calcul.invalide");
    }
    // Un nom n'est lu que si l'appelant en a donné la valeur.
    expect(evaluerLeCalcul("prix * (1 + tva %)", 3, { prix: "100.5", tva: "19" })).toMatchObject({
      valeur: "119.595",
      operandes: ["1"],
    });
    for (const nom of ["autre", "constructor", "prixx"]) {
      expect(() => evaluerLeCalcul(`${nom} + 1`, 3, { prix: "1" }), nom).toThrow("calcul.invalide");
    }
    expect(() => evaluerLeCalcul("5 / (2 - 2)")).toThrow("calcul.division_par_zero");
    expect(() => evaluerLeCalcul("1+".repeat(200) + "1")).toThrow("calcul.trop_long");
  });
});
