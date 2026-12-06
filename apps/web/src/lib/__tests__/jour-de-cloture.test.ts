import { describe, expect, it } from "vitest";

import { ecrireJourEtMois, joursDuMois, lireJourEtMois } from "../jour-de-cloture";

/* La clôture se choisit en jour et mois ; elle se garde « MM-JJ », comme avant. */
describe("le jour de clôture", () => {
  it("lit « MM-JJ » et l'écrit à l'identique", () => {
    expect(lireJourEtMois("12-31")).toEqual({ mois: 12, jour: 31 });
    expect(ecrireJourEtMois(12, 31)).toBe("12-31");
    expect(ecrireJourEtMois(3, 5)).toBe("03-05");
  });

  it("refuse ce qui n'est pas un jour de l'année", () => {
    expect(lireJourEtMois("")).toBeNull();
    expect(lireJourEtMois("13-01")).toBeNull();
    expect(lireJourEtMois("04-31")).toBeNull();
    expect(lireJourEtMois("2026-12-31")).toBeNull();
  });

  it("février compte 29 jours, avril 30, décembre 31", () => {
    expect(joursDuMois(2)).toBe(29);
    expect(joursDuMois(4)).toBe(30);
    expect(joursDuMois(12)).toBe(31);
    expect(lireJourEtMois("02-29")).toEqual({ mois: 2, jour: 29 });
  });
});
