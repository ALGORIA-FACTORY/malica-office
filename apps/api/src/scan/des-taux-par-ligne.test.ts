/**
 * Des lignes sans code de TVA : le taux de chacune se retrouve, ou ne se
 * devine pas.
 *
 * Recette du 27 novembre 2026, ligne OCR-44 (achat manuscrit à plusieurs taux,
 * mai) : la lecture était exacte — quatre lignes, HT 3 577,605, TVA 647,786,
 * timbre 1,000, TTC 4 226,391 — et pourtant la fiche disait « Les montants de
 * cette pièce ne se recoupent pas ». Le « Code TVA » des quatre lignes était
 * vide, et la normalisation concluait « taux inconnu du paramétrage » : une
 * FAUSSE alerte, la pièce correcte bloquée.
 *
 * La pièce de la recette n'est pas dans le dépôt : la fixture ci-dessous est
 * construite des seuls montants du constat, sans nom de tiers ni matricule
 * réels. Les taux sont ceux du référentiel d'essai relevé du pack.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/scan/des-taux-par-ligne.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { facture, jouer, juger, type CasDeMesure } from "./mesure-des-propositions.ts";

const TIMBRE = { code: "DROIT_TIMBRE", montant: "1,000" };

/** Les quatre lignes du constat OCR-44, sans aucun code de TVA lu. */
const QUATRE_LIGNES_SANS_CODE = facture({
  lignes: [
    { code: null, ht: "1 678,704" },
    { code: null, ht: "1 418,272" },
    { code: null, ht: "214,301" },
    { code: null, ht: "266,328" },
  ],
  droits: [TIMBRE],
  ht: "3 577,605",
  tva: "647,786",
  ttc: "4 226,391",
  date: "2026-05-14",
  recueLe: "2026-05-20",
});

const cas = (nom: string, lecture: CasDeMesure["lecture"]): CasDeMesure => ({
  nom,
  provenance: "constat OCR-44 de la recette du 27 novembre 2026, fixture synthétique",
  lecture,
  attendu: null,
});

describe("OCR-44 — quatre lignes sans code de TVA, la facture imprime de quoi les retrouver", () => {
  it("le seul partage des taux qui fait tenir la TVA et le total est retenu, et dit", () => {
    const j = juger(cas("quatre lignes", QUATRE_LIGNES_SANS_CODE));
    assert.equal(j.normalisation.etat, "tranche", j.normalisation.raison);
    assert.deepEqual(
      j.normalisation.deduits.map((d) => [d.champ, d.valeur]),
      [
        ["lines[0].tax_code", "TVA19"],
        ["lines[1].tax_code", "TVA19"],
        ["lines[2].tax_code", "TVA19"],
        ["lines[3].tax_code", "TVA07"],
      ],
    );
    assert.equal(j.normalisation.montants.tva, 647_786);
    assert.equal(j.normalisation.montants.ttc, 4_226_391);
  });

  it("la pièce n'est plus bloquée : la fausse alerte « ne se recoupent pas » disparaît", () => {
    const j = juger(cas("quatre lignes", QUATRE_LIGNES_SANS_CODE));
    const arith = j.motifs.find((m) => m.code === "coherence_arithmetique");
    assert.equal(arith?.statut, "reserve", JSON.stringify(arith));
    // Une valeur déduite se DIT au cabinet, jamais en silence.
    assert.match(arith!.motif, /Déduit, non lu/);
    assert.match(arith!.motif, /lines\[3\]\.tax_code = TVA07/);
    assert.notEqual(j.verdict, "anomalie à signaler");
  });

  it("l'écriture proposée est exacte, au millime, taux par taux", () => {
    const issue = jouer({
      ...cas("quatre lignes", QUATRE_LIGNES_SANS_CODE),
      attendu: {
        journal: "ACH",
        lignes: [
          ["601", "3577.605", "0"],
          ["4366", "629.143", "0", "TVA19"],
          ["4366", "18.643", "0", "TVA07"],
          ["6654", "1.000", "0"],
          ["401", "0", "4226.391"],
        ],
      },
      reserve: "coherence_arithmetique",
    });
    assert.deepEqual(issue, { type: "exacte" });
  });
});

describe("des lignes sans code : ce qui ne se prouve pas ne se devine pas", () => {
  it("deux lignes de même base, TVA de 260,000 : 7 % puis 19 % ou 19 % puis 7 % — rien n'est rendu", () => {
    const j = juger(
      cas(
        "deux répartitions",
        facture({
          lignes: [
            { code: null, ht: "1 000,000" },
            { code: null, ht: "1 000,000" },
          ],
          droits: [TIMBRE],
          ht: "2 000,000",
          tva: "260,000",
          ttc: "2 261,000",
        }),
      ),
    );
    assert.notEqual(j.normalisation.etat, "tranche");
    assert.deepEqual(j.normalisation.deduits, []);
    assert.equal(j.normalisation.montants.tva, null);
    assert.match(j.normalisation.raison, /plusieurs répartitions/);
  });

  it("aucun partage des taux ne fait tenir la TVA : la raison le dit, pas « taux inconnu »", () => {
    const j = juger(
      cas(
        "aucun partage",
        facture({
          lignes: [
            { code: null, ht: "1 678,704" },
            { code: null, ht: "1 418,272" },
          ],
          droits: [TIMBRE],
          ht: "3 096,976",
          tva: "999,999",
          ttc: "4 097,975",
        }),
      ),
    );
    assert.notEqual(j.normalisation.etat, "tranche");
    assert.deepEqual(j.normalisation.deduits, []);
    assert.match(j.normalisation.raison, /aucun partage des taux/);
  });

  it("le partage tient la TVA mais pas le total : rien n'est déduit", () => {
    const j = juger(
      cas(
        "total faux",
        facture({
          lignes: [
            { code: null, ht: "1 678,704" },
            { code: null, ht: "1 418,272" },
            { code: null, ht: "214,301" },
            { code: null, ht: "266,328" },
          ],
          droits: [TIMBRE],
          ht: "3 577,605",
          tva: "647,786",
          ttc: "4 236,391",
        }),
      ),
    );
    assert.notEqual(j.normalisation.etat, "tranche");
    assert.deepEqual(j.normalisation.deduits, []);
  });

  it("sans TVA lue, le partage ne se prouve pas", () => {
    const j = juger(
      cas(
        "sans tva",
        facture({
          lignes: [
            { code: null, ht: "1 678,704" },
            { code: null, ht: "1 418,272" },
          ],
          droits: [TIMBRE],
          ht: "3 096,976",
          tva: null,
          ttc: "3 695,631",
        }),
      ),
    );
    assert.notEqual(j.normalisation.etat, "tranche");
    assert.deepEqual(j.normalisation.deduits, []);
  });

  it("une ligne au code connu garde son code : seules les lignes sans code se déduisent", () => {
    const j = juger(
      cas(
        "un code connu",
        facture({
          lignes: [
            { code: "TVA19", ht: "1 678,704" },
            { code: "TVA19", ht: "1 418,272" },
            { code: "TVA19", ht: "214,301" },
            { code: null, ht: "266,328" },
          ],
          droits: [TIMBRE],
          ht: "3 577,605",
          tva: "647,786",
          ttc: "4 226,391",
        }),
      ),
    );
    assert.equal(j.normalisation.etat, "tranche", j.normalisation.raison);
    assert.deepEqual(
      j.normalisation.deduits.map((d) => [d.champ, d.valeur]),
      [["lines[3].tax_code", "TVA07"]],
    );
  });
});
