/**
 * Un chiffre lu faux ne passe pas l'arithmétique de la facture — OCR-39, OCR-40, OCR-45.
 *
 * Recette du 27 novembre 2026. Trois pièces dont l'OCR a lu un chiffre faux :
 *
 *   OCR-39  « 5 079,844 / 660,380 / 5 741,224 » lu « 8 079,844 / 680,380 / 8 741,284 »
 *   OCR-40  HT « 2 391,259 » lu « 2 399,259 » (1 pris pour 9)
 *   OCR-45  TTC « 2 443,106 » lu « 2 445,108 »
 *
 * Ce que le Socle peut prouver sans la pièce, c'est que la facture lue NE TIENT
 * PAS : HT + FODEC + TVA + timbre ≠ TTC. Il ne CORRIGE jamais un chiffre — lequel
 * est faux ne se sait pas, et une réparation « qui ferme » est une valeur
 * fabriquée. Ces épreuves verrouillent la moitié qui se prouve : aucune de ces
 * lectures fausses ne devient une écriture, et le motif dit que la facture ne
 * tient pas. Les mêmes pièces, lues JUSTES, tiennent.
 *
 * Les pièces ne sont pas dans le dépôt : fixtures SYNTHÉTIQUES, des seuls
 * montants du constat, tiers fictifs (`mesure-des-propositions.ts`).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/scan/une-valeur-lue-fausse-ne-passe-pas-l-arithmetique.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { facture, jouer, juger, type CasDeMesure } from "./mesure-des-propositions.ts";

const TIMBRE = { code: "DROIT_TIMBRE", montant: "1,000" };

const cas = (nom: string, lecture: CasDeMesure["lecture"]): CasDeMesure => ({
  nom,
  provenance: "constat de la recette du 27 novembre 2026, fixture synthétique",
  lecture,
  attendu: null,
});

const motifArithmetique = (c: CasDeMesure) =>
  juger(c).motifs.find((m) => m.code === "coherence_arithmetique");

describe("OCR-39 — « 5 079,844 » lu « 8 079,844 » : la facture lue ne tient pas", () => {
  const lue = cas(
    "39 lue",
    facture({
      lignes: [{ code: "TVA13", ht: "8 079,844" }],
      droits: [TIMBRE],
      ht: "8 079,844",
      tva: "680,380",
      ttc: "8 741,284",
    }),
  );
  const juste = cas(
    "39 juste",
    facture({
      lignes: [{ code: "TVA13", ht: "5 079,844" }],
      droits: [TIMBRE],
      ht: "5 079,844",
      tva: "660,380",
      ttc: "5 741,224",
    }),
  );

  it("le motif arithmétique est une anomalie, pas une conformité", () => {
    assert.equal(motifArithmetique(lue)?.statut, "anomalie");
    assert.equal(juger(lue).normalisation.etat, "incoherent");
    assert.equal(juger(lue).verdict, "anomalie à signaler");
  });

  it("aucun montant faux n'est retenu : la normalisation n'en rend aucun", () => {
    const m = juger(lue).normalisation.montants;
    assert.equal(m.tva, null);
    assert.equal(m.ttc, null);
    assert.deepEqual(
      m.bases.map((b) => b.ht),
      [null],
    );
  });

  it("aucune écriture ne se propose sur ces montants", () => {
    assert.equal(jouer(lue).type, "refus_juste");
  });

  it("la même pièce, lue juste, tient", () => {
    assert.equal(juger(juste).normalisation.etat, "tranche");
    assert.equal(motifArithmetique(juste)?.statut, "conforme");
  });
});

describe("OCR-40 — HT « 2 391,259 » lu « 2 399,259 » avec un FODEC de 1 %", () => {
  const droits = [{ code: "FODEC", montant: "23,913" }, TIMBRE];
  const lue = cas(
    "40 lue",
    facture({
      lignes: [{ code: "TVA19", ht: "2 399,259" }],
      droits,
      ht: "2 399,259",
      tva: "458,883",
      ttc: "2 875,055",
    }),
  );
  const juste = cas(
    "40 juste",
    facture({
      lignes: [{ code: "TVA19", ht: "2 391,259" }],
      droits,
      ht: "2 391,259",
      tva: "458,883",
      ttc: "2 875,055",
    }),
  );

  it("la facture lue ne tient pas, aucune écriture", () => {
    assert.equal(juger(lue).normalisation.etat, "incoherent");
    assert.equal(motifArithmetique(lue)?.statut, "anomalie");
    assert.equal(jouer(lue).type, "refus_juste");
  });

  it("lue juste, elle tient, FODEC dans la base de la TVA", () => {
    assert.equal(juger(juste).normalisation.etat, "tranche");
    assert.equal(motifArithmetique(juste)?.statut, "conforme");
  });
});

describe("OCR-45 — TTC « 2 443,106 » lu « 2 445,108 »", () => {
  const droits = [{ code: "FODEC", montant: "20,319" }, TIMBRE];
  const lue = cas(
    "45 lue",
    facture({
      lignes: [{ code: "TVA19", ht: "2 031,871" }],
      droits,
      ht: "2 031,871",
      tva: "389,916",
      ttc: "2 445,108",
    }),
  );

  it("la facture lue ne tient pas, aucune écriture", () => {
    assert.equal(juger(lue).normalisation.etat, "incoherent");
    assert.equal(jouer(lue).type, "refus_juste");
  });

  it("le FODEC non lu ne se DEVINE pas : un HT lu trop bas passerait pour un FODEC", () => {
    // Le FODEC (20,319) nommé mais non cité, le TTC juste : le reste TTC − HT − TVA − timbre
    // vaut 20,319, mais un HT lu trop bas de 20,319 donnerait le même reste. Sans le taux du
    // FODEC au paramétrage, rien ne les distingue : la pièce reste « à saisir ».
    const sansLeFodec = cas(
      "45 FODEC non cité",
      facture({
        lignes: [{ code: "TVA19", ht: "2 031,871" }],
        droits: [{ code: "FODEC", montant: null }, TIMBRE],
        ht: "2 031,871",
        tva: "389,916",
        ttc: "2 443,106",
      }),
    );
    const j = juger(sansLeFodec);
    assert.notEqual(j.normalisation.etat, "tranche");
    assert.deepEqual(j.normalisation.deduits, []);
  });
});
