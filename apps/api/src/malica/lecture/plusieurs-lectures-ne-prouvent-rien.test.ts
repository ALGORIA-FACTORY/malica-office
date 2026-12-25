/**
 * Une pièce que ses mises en page lisent de plusieurs façons ne prouve aucun montant : ni quand
 * deux variantes prouvent des montants différents (les champs restaient « prouvés » sous une issue
 * ambiguë), ni quand l'une prouve pendant que sa voisine admet plusieurs solutions.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { EntreeDuSudoku, SortieDuSudoku } from "@malica/sudoku";

import { resoudreLaPiece, type ContexteDuSudoku } from "./sudoku.ts";

const somme = { op: "somme", role: "ttc", total: "total_ttc", parties: ["total_ht", "tva"] };
const contexte = (partielle: boolean) =>
  ({
    pack: {},
    grille: {
      code: "facture",
      champs: [],
      preuves: [
        ...["a", "b"].map((variante) => ({
          code: variante,
          variante,
          partielle,
          expression: somme,
        })),
        {
          code: "taux",
          variante: null,
          partielle: false,
          expression: { op: "groupe_taux", base: "base", montant: "tva", total_base: "total_ht" },
        },
      ],
    },
  }) as unknown as ContexteDuSudoku;

const lue = (ht: string, ordinal: number, issue = "prouvee") =>
  ({
    issue,
    solutions: issue === "prouvee" ? 1 : 2,
    combinaisons: 1,
    preuves: {},
    champs: {
      total_ht:
        issue === "prouvee"
          ? { valeur: ht, refs: [{ page: 1, ordinal }], statut: "prouve" }
          : { valeur: null, refs: [], statut: "signale" },
    },
    lignes: { statut: "prouve", instances: [], taux_par_base: "non_evaluable" },
  }) as unknown as SortieDuSudoku;

const jouer = (a: SortieDuSudoku, b: SortieDuSudoku, partielle = false) =>
  resoudreLaPiece([], contexte(partielle), (e: EntreeDuSudoku) =>
    e.grille.preuves.some((p) => p.variante === "a") ? a : b,
  );

const rienDeProuve = (o: SortieDuSudoku) => {
  assert.equal(o.issue, "ambigue");
  assert.ok(Object.values(o.champs).every((c) => c.statut !== "prouve"));
};

describe("plusieurs lectures ne prouvent rien", () => {
  it("deux variantes prouvées qui se contredisent", () => {
    const o = jouer(lue("100000", 1), lue("200000", 2));
    rienDeProuve(o);
    assert.equal(o.lignes?.statut, "signale");
  });

  it("deux noyaux prouvés qui se contredisent", () => {
    rienDeProuve(jouer(lue("100000", 1), lue("200000", 2), true));
  });

  it("une variante prouvée à côté d'une variante ambiguë, dans les deux ordres", () => {
    rienDeProuve(jouer(lue("100000", 1), lue("", 0, "ambigue")));
    rienDeProuve(jouer(lue("", 0, "ambigue"), lue("100000", 1)));
  });

  it("deux variantes d'accord prouvent la pièce", () => {
    const o = jouer(lue("100000", 1), lue("100000", 1));
    assert.deepEqual([o.issue, o.champs["total_ht"]?.statut], ["prouvee", "prouve"]);
  });
});
