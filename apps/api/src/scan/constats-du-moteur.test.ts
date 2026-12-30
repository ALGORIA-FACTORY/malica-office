/**
 * Un constat du moteur devient une réserve, et ne se tait que si une personne a donné le montant
 * contredit lui-même.
 *
 *   node --experimental-strip-types --test src/scan/constats-du-moteur.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SortieDuSudoku } from "@malica/sudoku";

import {
  constatsDuMoteur,
  drapeauxEnVigueur,
  reservesDesConstats,
  type RolesDesConstats,
} from "./constats-du-moteur.ts";

const ROLES = {
  ht: "total_ht",
  lettres: "montant_en_lettres",
  ttc: "total_ttc",
  lignes: {
    attendues: true,
    brut: "total_brut_ht",
    remise: "remise_globale",
    totaux: ["total_ttc"],
    ajouts: ["montant_tva_par_taux", "montant_fodec", "droit_timbre"],
  },
};

const sortie = (s: Record<string, unknown>): SortieDuSudoku =>
  ({
    champs: {
      total_ht: { valeur: "300000", statut: "prouve" },
      total_ttc: { valeur: "358000", statut: "prouve" },
    },
    ...s,
  }) as unknown as SortieDuSudoku;

const constats = (
  s: Record<string, unknown>,
  imprimes: number[] = [],
  roles: RolesDesConstats = ROLES,
  tolerance = 1,
) =>
  constatsDuMoteur(sortie(s), roles, new Set(imprimes), 3, tolerance).map((f) => [
    f.field,
    f.code,
    f.detail,
  ]);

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
  });

  it("un tableau lu en partie se dit, même quand le montant qui manque est imprimé", () => {
    const dit = [["totals.base_ht", "LIGNES_EN_ECART", "100.000 ≠ 300.000"]];
    assert.deepEqual(constats(lignes(["100000"], false), [200000]), dit, "une rangée de côté");
    assert.deepEqual(constats(lignes(["100000", null])), dit, "un montant non lu");
    const nonProuve = { champs: { total_ht: { valeur: "300000", statut: "signale" } } };
    assert.deepEqual(
      constats({ ...lignes(["100000"], false), ...nonProuve }),
      [],
      "contre un total non prouvé, une lecture partielle ne dit rien",
    );
  });

  it("les lignes font un total de la pièce, droits et remise compris", () => {
    const avec = (champs: Record<string, unknown>, montants: string[]) =>
      constats({
        champs: {
          total_ht: { valeur: "300000", statut: "prouve" },
          montant_tva_par_taux: { statut: "prouve", instances: [{ taux: "19", valeur: "57000" }] },
          droit_timbre: { valeur: "1000", statut: "prouve" },
          total_ttc: { valeur: "358000", statut: "prouve" },
          ...champs,
        },
        ...lignes(montants, false),
      });
    assert.deepEqual(avec({}, ["200000", "100000"]), [], "le total HT");
    assert.deepEqual(avec({}, ["238000", "119000"]), [], "des lignes TTC, le timbre en dehors");
    assert.deepEqual(avec({}, ["238000", "119000", "1000"]), [], "le timbre en ligne");
    const fodec = { montant_fodec: { valeur: "3000", statut: "prouve" } };
    assert.deepEqual(avec(fodec, ["300000", "3000"]), [], "la FODEC en ligne");
    const remise = { remise_globale: { valeur: "-30000", statut: "signale" } };
    assert.deepEqual(avec(remise, ["330000"]), [], "avant la remise globale");
    const brut = { total_brut_ht: { valeur: "320000", statut: "prouve" } };
    assert.deepEqual(avec(brut, ["320000"]), [], "le total brut");
    assert.equal(avec({}, ["300000", "4000"]).length, 1, "un montant de trop se dit");
  });

  it("des lignes au-dessus du total : une remise imprimée au libellé illisible l'explique", () => {
    assert.deepEqual(constats(lignes(["310000"], false), [10000]), []);
    assert.equal(constats(lignes(["310000"], false)).length, 1);
  });

  it("un avoir en montants négatifs suit les mêmes règles", () => {
    const champs = { total_ht: { valeur: "-300000", statut: "prouve" } };
    assert.deepEqual(constats({ champs, ...lignes(["-310000"], false) }, [10000]), []);
    assert.equal(constats({ champs, ...lignes(["-290000"], false) }, [10000]).length, 1);
  });

  it("l'arrondi est celui du moteur, une fois par ligne", () => {
    assert.deepEqual(constats(lignes(["100001", "200001"], false)), []);
    assert.equal(constats(lignes(["100001", "200002"], false)).length, 1);
    assert.deepEqual(constats(lignes(["100004", "200005"], false), [], ROLES, 5), []);
  });

  it("aucune ligne lue : la pièce prouvée le dit, sauf si sa grille n'en attend pas", () => {
    const vide = { issue: "prouvee", lignes: { statut: "absent", instances: [] } };
    assert.deepEqual(constats(vide), [["totals.base_ht", "LIGNES_NON_LUES", "300.000"]]);
    assert.deepEqual(constats({ ...vide, issue: "signalee" }), []);
    const pasAttendues = { ...ROLES, lignes: { ...ROLES.lignes, attendues: false } };
    assert.deepEqual(constats(vide, [], pasAttendues), []);
    assert.deepEqual(constats(vide, [], { ...ROLES, lignes: null }), []);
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
