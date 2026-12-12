/**
 * La TVA de chaque taux et leur total (pilote du 12 décembre 2026, ticket de pharmacie à deux
 * taux sans total de TVA imprimé) : un seul calcul, que la proposition et la fiche suivent, et
 * aucun total composé d'une base non lue.
 *
 *   node --experimental-strip-types --test src/scan/la-tva-se-compose-par-taux.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { tvaParTaux } from "./tva-par-taux.ts";

/** Le ticket du pilote, en millimes : HT 22,020 à 7 % et 79,400 à 19 %. */
const PHARMACIE = {
  bases: [
    { ht: 22_020, taux: "0.07" },
    { ht: 79_400, taux: "0.19" },
  ],
  tva: null,
};

describe("la TVA se compose par taux", () => {
  it("le ticket du pilote : 1,541 + 15,086 = 16,627, la somme des taux", () => {
    const t = tvaParTaux(PHARMACIE)!;
    assert.deepEqual(
      t.parTaux.map((x) => [x.taux, x.base, x.tva, x.origine]),
      [
        ["0.07", 22_020, 1_541, "calculee"],
        ["0.19", 79_400, 15_086, "calculee"],
      ],
    );
    assert.equal(t.total, 16_627);
    assert.equal(t.origineDuTotal, "somme");
  });

  it("la TVA imprimée de chaque taux est confrontée, jamais substituée", () => {
    const lue = tvaParTaux(PHARMACIE, [1_541, 15_086])!;
    assert.deepEqual(
      lue.parTaux.map((x) => x.origine),
      ["lue", "lue"],
    );
    const ecart = tvaParTaux(PHARMACIE, [1_542, null])!;
    assert.deepEqual(
      ecart.parTaux.map((x) => [x.tva, x.imprimee, x.origine]),
      [
        [1_541, 1_542, "ecart"],
        [15_086, null, "calculee"],
      ],
    );
    assert.equal(ecart.total, 16_627, "le total garde la TVA de l'écriture");
  });

  it("une base non lue : aucun total ne se compose", () => {
    assert.equal(
      tvaParTaux({ bases: [{ ht: null, taux: "0.07" }, PHARMACIE.bases[1]!], tva: null }),
      null,
    );
  });

  it("un seul taux : la TVA retenue par le jugement, et le total imprimé", () => {
    const t = tvaParTaux({ bases: [{ ht: 1_810_000, taux: "0.19" }], tva: 343_900 })!;
    assert.deepEqual(
      t.parTaux.map((x) => [x.tva, x.origine]),
      [[343_900, "calculee"]],
    );
    assert.deepEqual([t.total, t.origineDuTotal], [343_900, "lue"]);
  });

  it("le total imprimé, retenu par le jugement, l'emporte sur la somme", () => {
    const t = tvaParTaux({ ...PHARMACIE, tva: 16_627 })!;
    assert.deepEqual([t.total, t.origineDuTotal], [16_627, "lue"]);
  });
});
