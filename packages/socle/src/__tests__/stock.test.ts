/**
 * Les épreuves de la valorisation des stocks — CUMP, FIFO, variation, dépréciation.
 *
 * Garantissent que la sortie est valorisée au coût moyen pondéré (CUMP) ou lot par lot
 * (FIFO, un lot épuisé avant le suivant, une sortie qui traverse deux lots), que les
 * garde-fous refusent une entrée sans coût et une sortie supérieure au stock, que la
 * variation de stock vaut stock final moins stock initial, et que la dépréciation
 * provisionne l'écart entre le coût et la valeur nette de réalisation, ne provisionne rien
 * quand celle-ci dépasse le coût, et ne reprend jamais plus que le cumul constaté.
 */
import { describe, expect, it } from "vitest";

import {
  computeStock,
  computeStockDepreciation,
  computeStockVariation,
  StockMouvementInvalide,
} from "../engines/stock/valorisation.ts";
import type { StockMouvement } from "../contracts/stock.v1.ts";

const params = { currency: "TND", decimals: 3, quantiteDecimals: 3, methode: "cump" } as const;

const mouvements: StockMouvement[] = [
  { at: "2026-01-05", sens: "entree", quantite: "10", cout_unitaire: "10.000", reference: "BL1" },
  { at: "2026-01-20", sens: "entree", quantite: "10", cout_unitaire: "20.000", reference: "BL2" },
  { at: "2026-02-02", sens: "sortie", quantite: "5", cout_unitaire: null, reference: "BS1" },
];

describe("valorisation CUMP", () => {
  it("valorise la sortie au coût unitaire moyen pondéré", () => {
    const res = computeStock(params, mouvements);
    expect(res.lignes[2]?.cump).toBe("15.000");
    expect(res.lignes[2]?.valeur_mouvement).toBe("-75.000");
    expect(res.totals.quantite).toBe("15.000");
    expect(res.totals.valeur).toBe("225.000");
  });
});

describe("valorisation FIFO", () => {
  it("épuise le premier lot d'abord", () => {
    const res = computeStock({ ...params, methode: "fifo" }, mouvements);
    expect(res.lignes[2]?.valeur_mouvement).toBe("-50.000");
    expect(res.totals.valeur).toBe("250.000");
  });

  it("traverse deux lots quand la sortie les dépasse", () => {
    const res = computeStock({ ...params, methode: "fifo" }, [
      ...mouvements,
      { at: "2026-03-01", sens: "sortie", quantite: "10", cout_unitaire: null, reference: "BS2" },
    ]);
    expect(res.lignes[3]?.valeur_mouvement).toBe("-150.000");
    expect(res.totals.quantite).toBe("5.000");
  });
});

describe("aucune unité de monnaie ne se crée ni ne se perd", () => {
  const entree = (quantite: string, cout: string) =>
    ({ at: "2026-01-05", sens: "entree", quantite, cout_unitaire: cout, reference: null }) as const;
  const sortie = (quantite: string) =>
    ({ at: "2026-01-06", sens: "sortie", quantite, cout_unitaire: null, reference: null }) as const;

  it("un demi-millime de chaque côté : le reste s'arrondit, la sortie est la différence", () => {
    // 6 700,155 pour deux unités, une sortie d'une unité : 3 350,0775 de part et d'autre.
    const { lignes, totals } = computeStock(params, [
      entree("1", "6700.155"),
      entree("1", "0.000"),
      sortie("1"),
    ]);
    expect(lignes[2]?.valeur_mouvement).toBe("-3350.077");
    expect(totals).toMatchObject({ valeur: "3350.078", sorties_valorisees: "3350.077" });
  });

  it("premier entré, premier sorti, avec des quantités à virgule", () => {
    const { lignes, totals } = computeStock({ ...params, methode: "fifo" }, [
      entree("1.5", "0.333"),
      sortie("0.75"),
    ]);
    // 0,4995 au pair : 0,500 entrés, 0,250 restent, 0,250 sortent.
    expect(lignes.map((l) => l.valeur_mouvement)).toEqual(["0.500", "-0.250"]);
    expect(totals.valeur).toBe("0.250");
  });

  it("sortir en une fois ou en plusieurs laisse la même valeur, et un stock vide ne vaut rien", () => {
    const une = computeStock(params, [entree("7", "1.001"), sortie("5")]);
    const cinq = computeStock(params, [entree("7", "1.001"), ...Array(5).fill(sortie("1"))]);
    expect(cinq.totals).toEqual(une.totals);
    const vide = computeStock(params, [entree("3", "0.001"), ...Array(3).fill(sortie("1"))]);
    expect(vide.totals).toEqual({
      quantite: "0.000",
      valeur: "0.000",
      sorties_valorisees: "0.003",
    });
  });
});

describe("garde-fous", () => {
  it("refuse une entrée sans coût", () => {
    expect(() =>
      computeStock(params, [
        { at: "2026-01-01", sens: "entree", quantite: "1", cout_unitaire: null, reference: null },
      ]),
    ).toThrow(StockMouvementInvalide);
  });

  it("refuse une sortie supérieure au stock", () => {
    expect(() =>
      computeStock(params, [
        {
          at: "2026-01-01",
          sens: "entree",
          quantite: "1",
          cout_unitaire: "1.000",
          reference: null,
        },
        { at: "2026-01-02", sens: "sortie", quantite: "2", cout_unitaire: null, reference: null },
      ]),
    ).toThrow(StockMouvementInvalide);
  });
});

describe("variation de stock", () => {
  it("calcule final - initial", () => {
    const v = computeStockVariation({
      currency: "TND",
      decimals: 3,
      period: "2026-02",
      initial: "300.000",
      final: "225.000",
    });
    expect(v.variation).toBe("-75.000");
  });
});

describe("dépréciation de stock", () => {
  const base = { currency: "TND", decimals: 3, at: "2026-12-31" };

  it("provisionne l'écart entre le coût et la valeur nette de réalisation", () => {
    const d = computeStockDepreciation({
      ...base,
      valeurStock: "1000.000",
      valeurNette: "820.000",
      cumulAvant: "0",
    });
    expect(d.mouvement).toBe("180.000");
    expect(d.cumul_apres).toBe("180.000");
  });

  it("ne provisionne rien quand la valeur nette dépasse le coût", () => {
    const d = computeStockDepreciation({
      ...base,
      valeurStock: "1000.000",
      valeurNette: "1200.000",
      cumulAvant: "0",
    });
    expect(d.mouvement).toBe("0.000");
  });

  it("reprend sans jamais dépasser le cumul constaté", () => {
    const d = computeStockDepreciation({
      ...base,
      valeurStock: "1000.000",
      valeurNette: "1000.000",
      cumulAvant: "180.000",
    });
    expect(d.mouvement).toBe("-180.000");
    expect(d.cumul_apres).toBe("0.000");
  });
});
