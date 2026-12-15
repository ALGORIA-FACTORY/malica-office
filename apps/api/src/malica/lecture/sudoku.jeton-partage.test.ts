/**
 * Le mutex de jeton (15 décembre 2026) : toutes variantes confondues, un jeton ne porte qu'un
 * champ, sauf deux champs que la grille déclare égaux. Cas d'école : L0-045 (banc des
 * présentations, pièce FICTIVE), pied pivoté, le « 1,000 » du timbre lu TVA 13 % par le noyau.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { EntreeDuSudoku, Grille, SortieDuSudoku } from "@malica/sudoku";
import { jetonPartage, resoudreLaPiece, type ContexteDuSudoku } from "./sudoku.ts";

const grille = {
  champs: [],
  preuves: [
    {
      code: "P03",
      expression: {
        op: "groupe_taux",
        base: "base_tva_par_taux",
        montant: "montant_tva_par_taux",
        total_base: "total_ht",
      },
    },
    {
      code: "P04",
      variante: "ttc_avec_timbre",
      expression: {
        op: "somme",
        role: "ttc",
        total: "total_ttc",
        parties: ["total_ht", "montant_tva_par_taux", "droit_timbre?"],
      },
    },
    {
      code: "M05",
      variante: "noyau",
      partielle: true,
      expression: {
        op: "somme",
        role: "ttc",
        total: "total_ttc",
        parties: ["total_ht", "montant_tva_par_taux"],
      },
    },
  ],
} as unknown as Grille;

const r = (ordinal: number) => [{ page: 1, ordinal }];
const champ = (valeur: string, ordinal: number) => ({ statut: "prouve", valeur, refs: r(ordinal) });
const tva = (...i: [string, string, number][]) => ({
  statut: "prouve",
  valeur: null,
  refs: [],
  instances: i.map(([taux, valeur, o]) => ({ taux, valeur, refs: r(o) })),
});
const sortie = (champs: Record<string, unknown>) =>
  ({
    issue: "prouvee",
    solutions: 1,
    champs,
    preuves: {},
    combinaisons: 1,
  }) as unknown as SortieDuSudoku;

// L0-045 : la variante avec timbre lit le jeton 50 « Timbre », le noyau le lit TVA 13 %
const avecTimbre = sortie({
  total_ht: champ("152154", 35),
  montant_tva_par_taux: tva(["TVA07", "8946", 42], ["TVA13", "3166", 46]),
  droit_timbre: champ("1000", 50),
  total_ttc: champ("165266", 53),
});
const noyau = sortie({
  total_ht: champ("152154", 35),
  montant_tva_par_taux: tva(["TVA07", "8946", 42], ["TVA13", "1000", 50], ["TVA19", "3166", 46]),
  total_ttc: champ("165266", 53),
});

describe("le mutex de jeton", () => {
  it("un jeton lu timbre par une variante et TVA par une autre est partagé", () => {
    // le jeton 46 aussi : TVA 13 % pour l'une, TVA 19 % pour l'autre
    assert.ok(["1:46", "1:50"].includes(jetonPartage([avecTimbre, noyau], grille) ?? ""));
    assert.equal(jetonPartage([avecTimbre], grille), null);
  });

  it("un total et sa partie déclarés égaux par la grille citent le même jeton", () => {
    const unTaux = sortie({
      total_ht: champ("647936", 39),
      base_tva_par_taux: tva(["TVA19", "647936", 39]),
    });
    assert.equal(jetonPartage([unTaux], grille), null);
  });

  it("deux parties d'une même somme ne partagent pas un jeton", () => {
    const deux = sortie({
      montant_tva_par_taux: tva(["TVA13", "1000", 50]),
      droit_timbre: champ("1000", 50),
    });
    assert.equal(jetonPartage([deux], grille), "1:50");
  });

  it("la pièce aux lectures qui se contredisent n'est pas prouvée (jeton_partage)", () => {
    const moteur = (e: EntreeDuSudoku) =>
      e.grille.preuves.some((p) => p.variante === "noyau") ? noyau : avecTimbre;
    const contexte = { grille, pack: {} } as unknown as ContexteDuSudoku;
    const o = resoudreLaPiece([], contexte, moteur);
    assert.equal(o.issue, "aucune");
    assert.equal(o.abstention?.garde, "jeton_partage");
    assert.ok(Object.values(o.champs).every((c) => c.statut !== "prouve"));
  });

  it("sans contradiction, la variante entière prouve la pièce", () => {
    const noyauJuste = sortie({
      total_ht: champ("152154", 35),
      montant_tva_par_taux: tva(["TVA07", "8946", 42], ["TVA13", "3166", 46]),
      total_ttc: champ("165266", 53),
    });
    const moteur = (e: EntreeDuSudoku) =>
      e.grille.preuves.some((p) => p.variante === "noyau") ? noyauJuste : avecTimbre;
    const contexte = { grille, pack: {} } as unknown as ContexteDuSudoku;
    assert.equal(resoudreLaPiece([], contexte, moteur).issue, "prouvee");
  });
  it("la TVA d'un taux et la TVA suspendue qui l'annule peuvent se lire sur un jeton", () => {
    // M14 : TTC = HT + TVA par taux + timbre − TVA suspendue (FACT_009, pièce FICTIVE)
    const suspension = {
      champs: [],
      preuves: [
        {
          code: "M14",
          variante: "ttc_avec_timbre_suspendue",
          expression: {
            op: "somme",
            role: "ttc",
            total: "total_ttc",
            parties: [
              "total_ht",
              "montant_tva_par_taux",
              "droit_timbre?",
              "-montant_tva_suspendue",
            ],
          },
        },
      ],
    } as unknown as Grille;
    const lue = sortie({
      total_ht: champ("72326520", 120),
      montant_tva_par_taux: tva(["TVA19", "13742039", 134]),
      montant_tva_suspendue: champ("13742039", 134),
      droit_timbre: champ("1000", 140),
      total_ttc: champ("72327520", 150),
    });
    assert.equal(jetonPartage([lue], suspension), null);
    // deux parties du même signe restent exclusives : le timbre lu TVA
    const timbreEtTva = sortie({
      total_ht: champ("72326520", 120),
      montant_tva_par_taux: tva(["TVA19", "1000", 140]),
      droit_timbre: champ("1000", 140),
      total_ttc: champ("72327520", 150),
    });
    assert.equal(jetonPartage([timbreEtTva], suspension), "1:140");
  });
});
