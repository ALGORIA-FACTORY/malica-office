/** La frise de « Donner » : ce que chaque date rendue par la base devient à l'écran, sans jamais inventer un jour. */
import { describe, expect, it } from "vitest";

import { finEnMois, friseDe } from "@/lib/avantages-de-la-tour";

type Effet = Parameters<typeof friseDe>[0];
const effet = (reste: Partial<Effet>): Effet => ({
  du: "2027-03-01",
  au: "2027-03-31",
  nature: "package",
  offre: "Basic",
  offerte: "Premium",
  lectures: 280,
  couvert_au: null,
  couvert_par: null,
  a_payer_le: "2027-04-01",
  comptabilite: null,
  retiree: null,
  ...reste,
});
const lire = (reste: Partial<Effet>, jour = "2026-12-26") =>
  friseDe(effet(reste), jour).map((m) =>
    [m.cle.replace("tour.avantage.frise.", ""), m.dates.du, m.dates.au, m.offre]
      .filter(Boolean)
      .join(" "),
  );

describe("ce qu'une durée donnée change, jour après jour", () => {
  it("plus tard : ce qui est payé, le temps à payer, l'offre, puis payer", () => {
    expect(lire({ couvert_au: "2027-01-31", couvert_par: "paye" })).toEqual([
      "avant.paye 2027-01-31 Basic",
      "trou 2027-02-01 2027-02-28 Basic",
      "offert 2027-03-01 2027-03-31 Premium",
      "puis 2027-04-01 Basic",
    ]);
  });

  it("rien de couvert : le temps d'avant est à payer dès aujourd'hui", () => {
    expect(lire({})[0]).toBe("trou.jusque 2026-12-26 2027-02-28 Basic");
    expect(lire({}, "2027-03-01")).toHaveLength(2);
  });

  it("à la suite, par-dessus ou plus court que ce qui est payé : jamais de trou", () => {
    expect(
      lire({ couvert_au: "2027-02-28", couvert_par: "essai" }).map((l) => l.split(" ")[0]),
    ).toEqual(["avant.essai", "offert", "puis"]);
    expect(lire({ couvert_au: "2027-03-10", couvert_par: "paye" })[1]).toBe(
      "inchange.paye 2027-03-10 Basic",
    );
    expect(
      lire({ couvert_au: "2027-05-10", couvert_par: "offert", a_payer_le: "2027-05-11" }).slice(1),
    ).toEqual(["avant.offert 2027-05-10 Basic", "puis 2027-05-11 Basic"]);
  });

  it("un mois se compte de date à date, jusqu'à la veille", () => {
    expect(finEnMois("2026-12-26", 3)).toBe("2027-03-25");
    expect(finEnMois("2027-01-31", 1)).toBe("2027-02-27");
  });
});
