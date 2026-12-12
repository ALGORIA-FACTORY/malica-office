/**
 * La relecture guidée par la contradiction — ne relire que ce que l'arithmétique désigne.
 *
 * Garantit que seules les cellules des rangées d'articles sont relues, et seulement quand
 * le total est prouvé mais que les lignes ne ferment pas ; et qu'une relecture ne remplace
 * un jeton que si elle est plus sûre que lui, sans toucher au plan d'origine. La preuve
 * reste l'arithmétique du moteur : la relecture n'affirme rien d'elle-même.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SortieDuSudoku } from "@malica/sudoku";

import {
  avecLesRelectures,
  cellulesContredites,
  jetonsALireParLIa,
  montantsDuPied,
} from "./relecture.ts";
import type { PageToken } from "./token-plan.ts";

const jeton = (
  ordinal: number,
  text: string,
  x0: number,
  y0: number,
  confidence = 0.8,
): PageToken => ({
  page: 1,
  ordinal,
  text,
  x0,
  y0,
  x1: x0 + 0.05,
  y1: y0 + 0.01,
  confidence,
});

// Une rangée d'en-tête chiffrée (téléphone), deux rangées d'articles, le total HT.
const plan: PageToken[] = [
  jeton(0, "71", 0.1, 0.1),
  jeton(1, "334", 0.2, 0.1),
  jeton(2, "556", 0.3, 0.1),
  jeton(3, "Clavier", 0.1, 0.3),
  jeton(4, "2", 0.5, 0.3),
  jeton(5, "44.000", 0.6, 0.3),
  jeton(6, "71.950", 0.7, 0.3),
  jeton(7, "Souris", 0.1, 0.32),
  jeton(8, "T", 0.5, 0.32),
  jeton(9, "38,000", 0.6, 0.32),
  jeton(10, "31.933", 0.7, 0.32),
  jeton(11, "105,883", 0.7, 0.4),
];

const sortie = (lignes: string, issue = "prouvee") =>
  ({
    issue,
    champs: { total_ht: { valeur: "105883", refs: [{ page: 1, ordinal: 11 }], statut: "prouve" } },
    lignes: { statut: lignes, instances: [] },
  }) as unknown as SortieDuSudoku;

describe("la relecture guidée par la contradiction", () => {
  it("ne relit que les cellules des rangées d'articles, quand les lignes ne ferment pas", () => {
    assert.deepEqual(cellulesContredites(plan, sortie("signale"), "total_ht"), [4, 5, 6, 8, 9, 10]);
    assert.deepEqual(cellulesContredites(plan, sortie("prouve"), "total_ht"), []);
    assert.deepEqual(cellulesContredites(plan, sortie("signale", "aucune"), "total_ht"), []);
  });

  it("une relecture ne remplace un jeton que si elle est plus sûre que lui", () => {
    const relu = avecLesRelectures(
      plan,
      [6, 8, 9],
      [
        { texte: "73.950", confiance: 0.93 },
        { texte: "1", confiance: 0.99 },
        { texte: "33,000", confiance: 0.5 },
      ],
    );
    assert.equal(relu[6]!.text, "73.950");
    assert.equal(relu[8]!.text, "1");
    assert.equal(relu[9]!.text, "38,000");
    assert.equal(plan[6]!.text, "71.950");
  });

  /*
   * Lot 1 (11 décembre 2026) : le moins sûr contre le moins sûr. Une moyenne haute ne cache
   * plus un chiffre lu à 0,40.
   */
  it("une relecture moyenne à 0,97 dont un chiffre est à 0,40 ne remplace pas un jeton sûr à 0,80", () => {
    const sur: PageToken = { ...plan[6]!, confidence: 0.85, faible: 0.8 };
    const relu = avecLesRelectures(
      [...plan.slice(0, 6), sur, ...plan.slice(7)],
      [6],
      [{ texte: "73.950", confiance: 0.97, caracteres: [0.99, 0.4, 0.99, 0.99, 0.99, 0.99] }],
    );
    assert.equal(relu[6]!.text, "71.950");
  });

  it("l'inverse remplace, et le jeton relu porte les doutes de sa relecture", () => {
    const douteux: PageToken = { ...plan[6]!, confidence: 0.97, faible: 0.4, manque: 0.3 };
    const relu = avecLesRelectures(
      [...plan.slice(0, 6), douteux, ...plan.slice(7)],
      [6],
      [
        {
          texte: "73.950",
          confiance: 0.95,
          caracteres: [0.98, 0.91, 0.99, 0.97, 0.99, 0.96],
          manques: [0.01, 0.05, 0, 0.02, 0, 0.6],
        },
      ],
    );
    assert.equal(relu[6]!.text, "73.950");
    assert.equal(relu[6]!.confidence, 0.95);
    assert.equal(relu[6]!.faible, 0.91);
    // le manque après le dernier caractère est le blanc qui suit : il ne compte pas
    assert.equal(relu[6]!.manque, 0.05);
  });

  it("sans probabilités par caractère, la comparaison reste celle d'avant", () => {
    const relu = avecLesRelectures(plan, [6], [{ texte: "73.950", confiance: 0.79 }]);
    assert.equal(relu[6]!.text, "71.950", "0,79 n'est pas plus sûr que 0,80");
    const sansDoute = relu[6]!;
    assert.equal("faible" in sansDoute, false);
  });
});

describe("ce que l'IA lit quand le moteur n'a pas su", () => {
  const genres = new Map([
    ["total_ht", "montant"],
    ["numero", "identifiant"],
    ["emetteur", "texte"],
  ]);
  const avecEnTete: PageToken[] = [
    ...plan,
    jeton(12, "F-2O26/O14", 0.7, 0.05),
    jeton(13, "SARL 3 ETOILES", 0.1, 0.05),
  ];
  const signalee = (issue: string, champs: Record<string, number>) =>
    ({
      issue,
      champs: Object.fromEntries(
        Object.entries(champs).map(([code, ordinal]) => [
          code,
          { valeur: null, refs: [{ page: 1, ordinal }], statut: "signale" },
        ]),
      ),
    }) as unknown as SortieDuSudoku;

  it("les montants du pied : seuls montants à décimales de leur rangée", () => {
    assert.deepEqual(montantsDuPied(plan), [11]);
  });

  it("pièce prouvée : seuls les jetons chiffrés des champs signalés de montant, d'identifiant ou de date", () => {
    assert.deepEqual(
      jetonsALireParLIa(avecEnTete, signalee("prouvee", { numero: 12, emetteur: 13 }), genres),
      [12],
    );
  });

  it("pièce non prouvée : les montants du pied aussi", () => {
    assert.deepEqual(
      jetonsALireParLIa(avecEnTete, signalee("aucune", { numero: 12 }), genres),
      [11, 12],
    );
  });

  it("un jeton confirmé par le second lecteur ou déjà lu par l'IA ne se relit pas", () => {
    const vus = avecEnTete.map((t) =>
      t.ordinal === 11 ? { ...t, relu: true } : t.ordinal === 12 ? { ...t, luPar: "m" } : t,
    );
    assert.deepEqual(jetonsALireParLIa(vus, signalee("aucune", { numero: 12 }), genres), []);
  });
});
