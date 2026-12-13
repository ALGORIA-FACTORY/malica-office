/**
 * Le relevé de la grille ne dépend pas de la collation de la base.
 *
 * 13 décembre 2026 : « la fixture suit la base » passait sur une base en C et échouait en CI,
 * dont la base range « DINAR » avant « D.N.T ». Les formes d'une valeur sont un ensemble ;
 * le relevé les range par point de code, et les champs par leur code.
 *
 * Sans base : le relevé écrit est rejoué, ses ensembles retournés.
 */
import { deepStrictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { grilleDuReleve } from "./releve-des-jeux-du-dirigeant.ts";

const RELEVE = new URL(
  "../../../../../packages/sudoku/tests/donnees/grille_facture_en_base.json",
  import.meta.url,
);

describe("le relevé de la grille", () => {
  it("rend le même relevé, dans quelque ordre que la base donne les formes et les champs", () => {
    const releve = JSON.parse(readFileSync(RELEVE, "utf8")) as {
      jour: string;
      grille: { champs: { valeurs?: { formes: string[] }[] }[] };
      pack: unknown;
    };
    const grille = structuredClone(releve.grille);
    for (const c of grille.champs) for (const v of c.valeurs ?? []) v.formes.reverse();
    grille.champs.reverse();
    deepStrictEqual(grilleDuReleve(releve.jour, { grille, pack: releve.pack } as never), releve);
  });
});
