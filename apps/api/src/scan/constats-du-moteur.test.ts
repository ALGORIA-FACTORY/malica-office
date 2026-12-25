/**
 * Un constat du moteur devient une réserve, et ne se tait que si une personne a donné le montant
 * contredit lui-même.
 *
 *   node --experimental-strip-types --test src/scan/constats-du-moteur.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SortieDuSudoku } from "@malica/sudoku";

import { constatsDuMoteur, drapeauxEnVigueur, reservesDesConstats } from "./constats-du-moteur.ts";

const ROLES = { ht: "total_ht", lettres: "montant_en_lettres", ttc: "total_ttc" };

const sortie = (s: Record<string, unknown>): SortieDuSudoku =>
  ({
    champs: {
      total_ht: { valeur: "300000", statut: "prouve" },
      total_ttc: { valeur: "358000", statut: "prouve" },
    },
    ...s,
  }) as unknown as SortieDuSudoku;

const constats = (s: Record<string, unknown>, imprimes: number[] = []) =>
  constatsDuMoteur(sortie(s), ROLES, new Set(imprimes), 3).map((f) => [f.field, f.code, f.detail]);

const lignes = (montants: Array<string | null>, complet = true) => ({
  lignes: {
    statut: "signale",
    complet,
    instances: montants.map((v) => ({ montant: v === null ? null : { valeur: v } })),
  },
});

describe("les constats du moteur", () => {
  it("rien à redire : aucun constat", () => assert.deepEqual(constats({}), []));

  it("un total contredit nomme les deux montants, au champ qu'il contredit", () => {
    const ecart = (champ: string, genre: string) => ({
      ecarts_de_libelle: [{ champ, genre, lu: "365500", retenu: "358000" }],
    });
    assert.deepEqual(constats(ecart("net_a_payer", "contredit")), [
      ["totals.ttc", "TOTAL_CONTREDIT", "365.500 ≠ 358.000"],
    ]);
    assert.deepEqual(constats(ecart("total_ht", "contredit")), [
      ["totals.base_ht", "TOTAL_CONTREDIT", "365.500 ≠ 358.000"],
    ]);
    assert.deepEqual(constats(ecart("total_ttc", "explique")), [], "un écart expliqué se tait");
  });

  it("des lignes qui ne font pas le total HT, sauf quand la pièce explique l'écart", () => {
    assert.deepEqual(constats(lignes(["100000"])), [
      ["totals.base_ht", "LIGNES_EN_ECART", "100.000 ≠ 300.000"],
    ]);
    assert.deepEqual(constats(lignes(["290000"]), [10000]), [], "un port imprimé l'explique");
    assert.deepEqual(constats(lignes(["358000"])), [], "des lignes en TTC font un total");
    assert.deepEqual(constats(lignes(["100000"], false)), [], "une rangée laissée de côté");
    assert.deepEqual(constats(lignes(["100000", null])), [], "un montant non lu");
  });

  it("un montant libellé que rien ne reprend garde son libellé", () =>
    assert.deepEqual(constats({ montants_orphelins: [{ libelle: "Débours", valeur: "845300" }] }), [
      ["totals.ttc", "MONTANT_NON_REPRIS", "Débours 845.300"],
    ]));
});

describe("la personne a le dernier mot sur le montant qu'elle donne", () => {
  const ttc = { field: "totals.ttc", code: "TOTAL_CONTREDIT", detail: "126.500 ≠ 119.000" };
  const ht = { field: "totals.base_ht", code: "LIGNES_EN_ECART", detail: "100.000 ≠ 300.000" };
  const pages = { field: "pages", code: "lecture_tronquee", detail: "3" };

  it("donner le montant contredit tait sa réserve, et elle seule", () => {
    assert.deepEqual(drapeauxEnVigueur([ttc, ht, pages], ["totals.ttc"]), [ht, pages]);
    assert.deepEqual(drapeauxEnVigueur([ttc, ht, pages], ["totals.base_ht"]), [ttc, pages]);
  });

  it("corriger autre chose la laisse visible", () => {
    for (const champ of [
      "articles[0].quantity",
      "articles[0].total_ht",
      "document_date",
      "issuer.name",
      "lines[0].base_ht",
    ])
      assert.equal(reservesDesConstats([ttc, ht], [champ]).length, 2, champ);
  });

  it("un drapeau qui n'est pas un constat n'ajoute aucune réserve", () =>
    assert.deepEqual(reservesDesConstats([pages], []), []));
});
