/**
 * Lot 2.3 du réveil du sudoku (12 décembre 2026) : la relecture HD des cellules DÉDUITES et des
 * duels, et l'arabe.
 *
 *   — une case déduite relue n'ajoute un jeton `relu` que si son texte vaut EXACTEMENT la valeur
 *     déduite et que son caractère le moins sûr atteint le seuil du pack : la relecture ne crée
 *     jamais de valeur ;
 *   — un duel se tranche par CONFIRMATION, jamais par remplacement : relu à l'identique avec
 *     assurance, le jeton est `relu` ; relu autrement, il devient douteux ;
 *   — un jeton arabe ne se confirme que si le service répond l'avoir relu en arabe.
 *
 *   node --experimental-strip-types --test src/malica/lecture/les-cases-deduites-se-relisent.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { SortieDuSudoku } from "@malica/sudoku";

import {
  arabeSurLaRangee,
  avecLesCasesRelues,
  avecLesDuelsRelus,
  casesDeduitesARelire,
  confirmablesEnArabe,
  jetonsDEnTeteARelire,
  jetonsEnDuel,
} from "./relecture.ts";
import { casesReluesRetenues, duelTranche } from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";

const jeton = (ordinal: number, text: string, x0: number, y0: number): PageToken => ({
  page: 1,
  ordinal,
  text,
  x0,
  y0,
  x1: x0 + 0.05,
  y1: y0 + 0.01,
  confidence: 0.9,
});

const plan: PageToken[] = [
  jeton(0, "Clavier", 0.1, 0.3),
  jeton(1, "2", 0.5, 0.3),
  jeton(2, "71.950", 0.7, 0.3),
  jeton(3, "Souris", 0.1, 0.32),
  jeton(4, "31.933", 0.7, 0.32),
];

const boite = { page: 1, x0: 0.6, y0: 0.32, x1: 0.65, y1: 0.33 };
const avecDeduite = {
  issue: "prouvee",
  solutions: 1,
  combinaisons: 1,
  champs: {},
  preuves: {},
  lignes: {
    statut: "prouve",
    taux_par_base: "",
    instances: [
      {
        designation: null,
        montant: { valeur: "31933", refs: [{ page: 1, ordinal: 4 }] },
        prix: { valeur: "31933", refs: [], statut: "deduit", case: boite },
        remise: null,
        taux: null,
      },
    ],
  },
} as unknown as SortieDuSudoku;

/** Les valeurs qu'un texte lit, en millimes (le lecteur des montants de l'épreuve). */
const valeurs = (texte: string): number[] => {
  const m = /^(\d+)[.,](\d{3})$/u.exec(texte);
  return m ? [Number(m[1]) * 1000 + Number(m[2])] : texte === "16000" ? [16000, 16000000] : [];
};

describe("les cases déduites", () => {
  it("se collectent avec leur boîte et leur valeur, au plus le budget du pack", () => {
    assert.deepEqual(casesDeduitesARelire(avecDeduite, 12), [{ ...boite, valeur: "31933" }]);
    assert.deepEqual(casesDeduitesARelire(avecDeduite, 0), []);
  });

  it("une relecture qui vaut exactement la valeur déduite ajoute un jeton relu", () => {
    const cases = casesDeduitesARelire(avecDeduite, 12);
    const relu = avecLesCasesRelues(
      plan,
      cases,
      [{ texte: "31,933", confiance: 0.97 }],
      0.9,
      valeurs,
    );
    assert.equal(relu.length, plan.length + 1);
    assert.deepEqual(relu.at(-1), {
      ordinal: 5,
      text: "31,933",
      ...boite,
      confidence: 0.97,
      relu: true,
    });
    assert.deepEqual(relu.slice(0, plan.length), plan);
  });

  it("une relecture qui diffère, ambiguë ou peu sûre n'ajoute rien", () => {
    const cases = casesDeduitesARelire(avecDeduite, 12);
    const sans = (texte: string, confiance: number, caracteres?: number[]) =>
      avecLesCasesRelues(
        plan,
        cases,
        [{ texte, confiance, ...(caracteres ? { caracteres, manques: caracteres } : {}) }],
        0.9,
        valeurs,
      );
    assert.deepEqual(sans("31,983", 0.99), plan);
    assert.deepEqual(sans("31,933", 0.5), plan);
    // le moins sûr contre le seuil : un chiffre à 0,40 ne passe pas, même à 0,97 de moyenne
    assert.deepEqual(sans("31,933", 0.97, [0.99, 0.99, 0.4, 0.99, 0.99, 0.99]), plan);
    assert.deepEqual(sans("", 0.99), plan);
  });
});

describe("l'arabe", () => {
  const entete: PageToken[] = [jeton(0, "التاريخ", 0.7, 0.1), jeton(1, "١٢/٠٣/٢٠٢٦", 0.5, 0.1)];
  const signale = {
    issue: "prouvee",
    champs: { date_emission: { valeur: null, refs: [{ page: 1, ordinal: 1 }], statut: "signale" } },
  } as unknown as SortieDuSudoku;
  const genres = new Map([["date_emission", "date"]]);

  it("un jeton arabe se relit quand l'arabe est demandé, et seulement alors", () => {
    assert.deepEqual(jetonsDEnTeteARelire(entete, signale, genres), []);
    assert.deepEqual(jetonsDEnTeteARelire(entete, signale, genres, true), [1]);
  });

  it("il ne se confirme que si le service a relu en arabe", () => {
    assert.deepEqual(confirmablesEnArabe(entete, [1], false), []);
    assert.deepEqual(confirmablesEnArabe(entete, [1], true), [1]);
  });

  it("une boîte dont la rangée porte de l'arabe le dit", () => {
    assert.equal(arabeSurLaRangee(entete, { page: 1, y0: 0.1, y1: 0.11 }), true);
    assert.equal(arabeSurLaRangee(plan, { page: 1, y0: 0.3, y1: 0.31 }), false);
  });
});

/** Une sortie réduite à ce que les règles lisent. */
const sortieDe = (o: {
  issue?: SortieDuSudoku["issue"];
  lignes?: "prouve" | "signale";
  deduites?: number;
  ht?: [string, string, number?];
}): SortieDuSudoku =>
  ({
    issue: o.issue ?? "prouvee",
    solutions: 1,
    combinaisons: 1,
    preuves: {},
    champs: {
      total_ht: {
        valeur: o.ht?.[0] ?? "100000",
        statut: o.ht?.[1] ?? "prouve",
        refs: o.ht?.[2] === undefined ? [] : [{ page: 1, ordinal: o.ht[2] }],
      },
    },
    lignes: {
      statut: o.lignes ?? "prouve",
      taux_par_base: "",
      instances: [],
      ...(o.deduites ? { deduites: o.deduites } : {}),
    },
  }) as unknown as SortieDuSudoku;

describe("une case relue n'est gardée que si la pièce s'en trouve mieux prouvée", () => {
  it("moins de cellules déduites, rien de prouvé déplacé : gardée", () => {
    assert.equal(casesReluesRetenues(sortieDe({ deduites: 2 }), sortieDe({ deduites: 1 })), true);
    assert.equal(casesReluesRetenues(sortieDe({ deduites: 1 }), sortieDe({})), true);
  });

  it("des lignes signalées qui deviennent prouvées : gardée", () => {
    assert.equal(casesReluesRetenues(sortieDe({ lignes: "signale" }), sortieDe({})), true);
  });

  it("aucun gain, des lignes perdues, un total changé, une pièce non prouvée : écartée", () => {
    assert.equal(casesReluesRetenues(sortieDe({ deduites: 1 }), sortieDe({ deduites: 1 })), false);
    assert.equal(
      casesReluesRetenues(sortieDe({ deduites: 2 }), sortieDe({ lignes: "signale" })),
      false,
    );
    assert.equal(
      casesReluesRetenues(
        sortieDe({ deduites: 2 }),
        sortieDe({ deduites: 1, ht: ["90000", "prouve"] }),
      ),
      false,
    );
    assert.equal(
      casesReluesRetenues(sortieDe({ deduites: 2 }), sortieDe({ issue: "ambigue" })),
      false,
    );
  });
});

describe("les duels", () => {
  const duel = {
    ...sortieDe({ issue: "ambigue", ht: ["100000", "signale"] }),
    duels: [
      {
        champ: "total_ht",
        refs: [
          { page: 1, ordinal: 2 },
          { page: 1, ordinal: 4 },
        ],
      },
    ],
  } as unknown as SortieDuSudoku;

  it("les jetons en duel se relisent, au plus le budget", () => {
    assert.deepEqual(jetonsEnDuel(plan, duel, 12), [2, 4]);
    assert.deepEqual(jetonsEnDuel(plan, duel, 1), [2]);
    assert.deepEqual(jetonsEnDuel(plan, sortieDe({}), 12), []);
  });

  it("confirmation, jamais remplacement : identique et sûr → relu ; autre → douteux", () => {
    const relus = avecLesDuelsRelus(
      plan,
      [2, 4],
      [
        { texte: "71.950", confiance: 0.97 },
        { texte: "31.983", confiance: 0.99 },
      ],
      0.9,
    );
    assert.deepEqual(relus[2], { ...plan[2], relu: true });
    assert.deepEqual(relus[4], { ...plan[4], douteux: true });
    assert.equal(relus[4]!.text, plan[4]!.text);
    // peu sûre, la relecture identique ne confirme rien, et ne contredit rien
    const peuSure = avecLesDuelsRelus(plan, [2], [{ texte: "71.950", confiance: 0.5 }], 0.9);
    assert.deepEqual(peuSure, plan);
  });

  it("un duel se tranche si la pièce est prouvée et cite un jeton confirmé", () => {
    const confirme = [{ ...plan[2]!, relu: true }];
    assert.equal(duelTranche(duel, sortieDe({ ht: ["71950", "prouve", 2] }), confirme), true);
    // prouvée, mais par l'autre jeton : rien n'a été tranché par la relecture
    assert.equal(duelTranche(duel, sortieDe({ ht: ["31933", "prouve", 4] }), confirme), false);
    assert.equal(duelTranche(duel, duel, confirme), false);
  });
});
