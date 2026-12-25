import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import pg from "pg";

import { moteurDisponible, resoudre, type Grille, type SortieDuSudoku } from "@malica/sudoku";

import { deviseDEssai, devisesDEssai } from "../../scan/devise-d-essai.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { JEU_D_OR } from "./jeu-d-or.ts";
import { cellulesContredites } from "./relecture.ts";
import { grilleDuReleve, jeuDuReleve, type PieceDuJeu } from "./releve-des-jeux-du-dirigeant.ts";
import { decouperEnMots } from "./mots.ts";
import { buildExtractFromTokenPlan } from "./read-piece.ts";
import { recollerLesMilliers } from "./recoller-les-milliers.ts";
import {
  champsDeLaGrille,
  etatDesLignes,
  champsLusAInscrire,
  creerLeSudoku,
  type ChampsLusAInscrire,
  type ContexteDuSudokuBranche,
  GRILLE_DE_LA_LECTURE_CITEE,
  jetonsDuSudoku,
  jourDeLaLecture,
  lexiqueDesLignes,
  lireAvantLeSensDeclare,
  lireLeContexteDuSudoku,
  segmentsDe,
  modeDuSudoku,
  resoudreLaPiece,
  selectionParLeSudoku,
  type ContexteDuSudoku,
} from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";
import type { Releve, VisionRead } from "./vision.ts";

/**
 * Le sudoku, par le chemin de production.
 *
 * Deux étages. Le premier est pur : la conversion du plan en jetons, la
 * sélection rendue, les champs inscrits. Le second rejoue les bancs avec le
 * VRAI chemin — treillis TypeScript, grille et pack lus en base par
 * l'adaptateur, moteur WebAssembly — et tient les seuils mesurés :
 *
 *   — zéro fausse preuve, sur les factures comme sur 3 000 lectures corrompues ;
 *   — 55 factures sur 60 prouvées justes (F008 imprime son total HT
 *     « 165.747.027 » : l'OCR a remplacé la virgule, le treillis n'en tire
 *     que la lecture en milliers, et la pièce est signalée — pas prouvée fausse ;
 *     F009, F024, F031 et F032 n'ont aucun libellé lu sur la rangée de leur HT,
 *     que toute preuve exige depuis le 2 novembre 2026) ;
 *   — les 6 tickets, qui ne sont pas des factures, jamais prouvés ;
 *   — la facture réelle du jeu d'or prouvée, et son extrait identique à celui
 *     de la désignation enregistrée.
 *
 * Le second étage exige le moteur construit (`npm run build -w @malica/sudoku`)
 * et une base migrée. La CI pose `MALICA_SUDOKU_EXIGE=1` : là, un moteur absent
 * est un échec, pas un test sauté.
 */

const devise = deviseDEssai(3);
/** Le dossier de la facture réelle du jeu d'or : son matricule dit le sens. */
const DOSSIER_D_OR = { matricule: JEU_D_OR[0]!.matriculeDossier, raisonSociale: "ALGORIA FACTORY" };
/** Les règles de lecture du pack d'essai, et une grille sans preuve de lettres. */
const LECTURE = {
  regles: REGLES_DE_LECTURE_D_ESSAI,
  grille: { code: "facture", champs: [], preuves: [] } satisfies Grille,
};

describe("sudoku — les jetons du plan", () => {
  const plan: PageToken[] = [
    { page: 1, ordinal: 0, text: "3 020,000", x0: 0, y0: 0, x1: 1, y1: 1 },
    { page: 1, ordinal: 1, text: "16000", x0: 0, y0: 0, x1: 1, y1: 1 },
    { page: 1, ordinal: 2, text: "01/09/2026", x0: 0, y0: 0, x1: 1, y1: 1 },
    { page: 1, ordinal: 3, text: "Total HT", x0: 0, y0: 0, x1: 1, y1: 1 },
  ];
  const j = jetonsDuSudoku(plan, devise, LECTURE);

  it("une décimale imprimée est forte", () => {
    assert.deepEqual(j[0]!.montants, [{ v: 3_020_000, forte: true }]);
  });

  it("une virgule perdue reste faible : aucun séparateur n'est imprimé", () => {
    assert.ok(j[1]!.montants.length > 0);
    assert.ok(j[1]!.montants.every((m) => !m.forte));
  });

  it("une date n'est pas un montant, et se lit en date", () => {
    assert.deepEqual(j[2]!.montants, []);
    assert.equal(j[2]!.date, "2026-09-01");
  });

  it("un libellé n'a aucune lecture", () => {
    assert.deepEqual(j[3]!.montants, []);
    assert.equal(j[3]!.date, null);
  });

  describe("les substitutions 1 ↔ 7 (diagnostic du 8 novembre 2026)", () => {
    const lues = (texte: string) =>
      jetonsDuSudoku(
        [{ page: 1, ordinal: 0, text: texte, x0: 0, y0: 0, x1: 1, y1: 1 }],
        devise,
        LECTURE,
      )[0]!.montants;

    it("« 7,000 » propose aussi « 1,000 », faible et substituée ; la lecture imprimée reste forte", () => {
      assert.deepEqual(lues("7,000"), [
        { v: 7_000, forte: true },
        { v: 1_000, forte: false, substituee: true },
      ]);
    });

    it("« 7.971,144 » (quatre positions) : quinze variantes, dont la lecture vraie « 7.971,744 »", () => {
      const subst = lues("7.971,144").filter((m) => m.substituee);
      assert.equal(subst.length, 15);
      assert.ok(subst.every((m) => !m.forte));
      assert.ok(subst.some((m) => m.v === 7_971_744));
      assert.equal(new Set(subst.map((m) => m.v)).size, 15, "sans doublon");
    });

    it("sans « 1 » ni « 7 », rien n'est proposé", () => {
      assert.deepEqual(lues("3 020,000"), [{ v: 3_020_000, forte: true }]);
    });

    it("au-delà de quatre positions, le jeton n'est pas un montant mal lu : rien n'est proposé", () => {
      assert.deepEqual(
        lues("1 171,717").filter((m) => m.substituee),
        [],
      );
    });
  });

  it("les experts de l'adaptateur lisent avec les règles du pack : date en morceaux, matricule vu", () => {
    const rangee = (texts: string[]): PageToken[] =>
      texts.map((text, ordinal) => ({
        page: 1,
        ordinal,
        text,
        x0: 0.1 * ordinal,
        y0: 0.1,
        x1: 0.1 * ordinal + 0.08,
        y1: 0.12,
      }));
    const [, jour, mois, annee] = jetonsDuSudoku(
      rangee(["Date", "13", "mai", "2026"]),
      devise,
      LECTURE,
    );
    // Portée par le premier morceau, citée jusqu'au dernier.
    assert.equal(jour!.date, "2026-05-13");
    assert.equal(jour!.date_fin, 3);
    assert.equal(mois!.date, null);
    assert.equal(annee!.date, null);
    // Le mois collé à l'année par l'OCR (« 04 | février2026 », 100/C-05).
    const [colle] = jetonsDuSudoku(rangee(["04", "février2026"]), devise, LECTURE);
    assert.equal(colle!.date, "2026-02-04");
    // L'étiquette collée, le « l » pour « 1 » : le lecteur du pack le rend normalisé.
    const [mf] = jetonsDuSudoku(rangee(["MF:l876543W/A/M/000"]), devise, LECTURE);
    assert.deepEqual(mf!.identifiants, [
      { format: REGLES_DE_LECTURE_D_ESSAI.codeDuMatricule, valeur: "1876543W/A/M/000", fin: 0 },
    ]);
  });

  it("chaque mot d'un lecteur génératif est douteux ; ceux de l'OCR ne le sont pas", () => {
    const plan = [
      { page: 1, ordinal: 0, text: "Cartouche", x0: 0, y0: 0, x1: 0.1, y1: 0.02 },
      { page: 1, ordinal: 1, text: "12,500", x0: 0.5, y0: 0, x1: 0.6, y1: 0.02 },
    ];
    // banc Qwen du 8 novembre 2026 : « Cartouche d'encore » affirmé, faute de confiance
    assert.ok(jetonsDuSudoku(plan, devise, LECTURE, true).every((j) => j.douteux === true));
    assert.ok(jetonsDuSudoku(plan, devise, LECTURE).every((j) => j.douteux !== true));
  });

  it("la couche de texte d'un PDF est exacte : une confusion d'OCR ne la rend pas douteuse", () => {
    // pilote, 23 décembre 2026 : « …-I15-… », un numéro de facture électronique
    const plan = [
      { page: 1, ordinal: 0, text: "ACME-TN-I15-2026-000042", x0: 0, y0: 0, x1: 0.2, y1: 0.02 },
    ];
    assert.equal(jetonsDuSudoku(plan, devise, LECTURE)[0]!.douteux, true, "lu par un OCR");
    assert.equal(jetonsDuSudoku(plan, devise, LECTURE, false, true)[0]!.douteux, undefined);
    // un lecteur génératif reste douteux, même sur un texte exact
    assert.equal(jetonsDuSudoku(plan, devise, LECTURE, true, true)[0]!.douteux, true);
  });

  it("deux cases collées par l'OCR offrent leurs coupes, lues par le lecteur de production", () => {
    const [colle, seul] = jetonsDuSudoku(
      [
        { page: 1, ordinal: 0, text: "12400,000", x0: 0, y0: 0, x1: 1, y1: 1 },
        { page: 1, ordinal: 1, text: "3 020,000", x0: 0, y0: 0, x1: 1, y1: 1 },
      ],
      devise,
      LECTURE,
    );
    assert.deepEqual(colle!.decoupes, [
      { coupe: 1, gauche: 1_000, droite: [{ v: 2_400_000, forte: true }] },
      { coupe: 2, gauche: 12_000, droite: [{ v: 400_000, forte: true }] },
    ]);
    // Un montant à espace de milliers n'est pas une case collée.
    assert.equal(seul!.decoupes, undefined);
  });

  it("un point collé après des décimales complètes laisse une lecture faible (algoria-018)", () => {
    const jeton = (ordinal: number, text: string) => ({
      page: 1,
      ordinal,
      text,
      x0: 0,
      y0: 0,
      x1: 1,
      y1: 1,
    });
    const [ponctue, coupe, entier] = jetonsDuSudoku(
      [jeton(0, "534,443."), jeton(1, "8,"), jeton(2, "534,443")],
      devise,
      LECTURE,
    );
    assert.deepEqual(ponctue!.montants, [{ v: 534_443, forte: false }]);
    // Des décimales incomplètes : un montant peut-être coupé, rien n'est lu.
    assert.deepEqual(coupe!.montants, []);
    assert.deepEqual(entier!.montants, [{ v: 534_443, forte: true }]);
  });
});

/** Une grille comme celle de la base : les rôles des champs viennent de ses preuves. */
const GRILLE: Grille = {
  code: "facture",
  champs: [],
  preuves: [
    {
      code: "P03",
      statut: "defaut_a_valider",
      variante: null,
      expression: {
        op: "groupe_taux",
        base: "base_tva_par_taux",
        montant: "montant_tva_par_taux",
        total_base: "total_ht",
        bareme: "tva",
      },
    },
    {
      code: "P04",
      statut: "defaut_a_valider",
      variante: "ttc_avec_timbre",
      expression: { op: "somme", total: "total_ttc", parties: [], role: "ttc" },
    },
    {
      code: "M03",
      statut: "defaut_a_valider",
      variante: "ttc_hors_timbre",
      expression: { op: "somme", total: "total_ttc", parties: [] },
    },
    {
      code: "M04",
      statut: "defaut_a_valider",
      variante: "ttc_hors_timbre",
      expression: {
        op: "somme",
        total: "net_a_payer",
        parties: [],
        role: "ttc",
        retenue: "montant_retenue_source",
      },
    },
    {
      code: "M01",
      statut: "defaut_a_valider",
      variante: null,
      expression: { op: "charge", code: "DROIT_TIMBRE", montant: "droit_timbre" },
    },
    {
      code: "M02",
      statut: "defaut_a_valider",
      variante: null,
      expression: { op: "charge", code: "FODEC", montant: "montant_fodec", base: "total_ht" },
    },
    {
      code: "L01",
      statut: "defaut_a_valider",
      variante: null,
      expression: {
        op: "lignes",
        designation: "designation",
        quantite: "quantite",
        prix: "prix_unitaire_ht",
        remise: "remise_ligne?",
        montant: "montant_ligne_ht",
        taux: "taux_tva_ligne?",
        total: "total_ht",
        remise_globale: "remise_globale?",
      },
    },
  ],
};
const expressionM04 = (p: Grille["preuves"][number]): Record<string, unknown> =>
  p.expression as Record<string, unknown>;
const CONTEXTE = { jour: "2026-09-01", grille: GRILLE, regles: REGLES_DE_LECTURE_D_ESSAI };
const PIECE = { pieceId: "p", packId: "k" };

describe("sudoku — la sélection rendue", () => {
  const cas = JEU_D_OR[0]!;
  const ref = (ordinal: number) => [{ page: 1, ordinal }];
  const prouvee: SortieDuSudoku = {
    issue: "prouvee",
    variante: "ttc_avec_timbre",
    solutions: 1,
    combinaisons: 1,
    preuves: {},
    champs: {
      total_ht: { valeur: "3020000", refs: ref(107), statut: "prouve" },
      total_ttc: { valeur: "3594800", refs: ref(114), statut: "prouve" },
      base_tva_par_taux: {
        valeur: null,
        refs: [],
        statut: "prouve",
        instances: [{ taux: "TVA19", valeur: "3020000", refs: ref(107) }],
      },
      montant_tva_par_taux: {
        valeur: null,
        refs: [],
        statut: "prouve",
        instances: [{ taux: "TVA19", valeur: "573800", refs: ref(110) }],
      },
      droit_timbre: { valeur: "1000", refs: ref(112), statut: "prouve" },
      montant_fodec: { valeur: null, refs: [], statut: "absent" },
    },
  };
  it("une pièce non prouvée garde la sélection de la chaîne, à l'identique", () => {
    const s = selectionParLeSudoku(cas.designation, { ...prouvee, issue: "ambigue" }, GRILLE, []);
    assert.equal(s, cas.designation);
  });

  it("les champs se lisent par leur rôle dans les preuves, pas par un code écrit", () => {
    // Le même rôle sous d'autres noms : la sélection suit la grille.
    const renommee: Grille = {
      ...GRILLE,
      preuves: GRILLE.preuves.map((p) => ({
        ...p,
        expression: JSON.parse(
          JSON.stringify(p.expression)
            .replaceAll('"total_ht"', '"ht_x"')
            .replaceAll('"total_ttc"', '"ttc_x"'),
        ) as unknown,
      })),
    };
    const sortie: SortieDuSudoku = {
      ...prouvee,
      champs: {
        ...prouvee.champs,
        ht_x: prouvee.champs["total_ht"]!,
        ttc_x: { valeur: "3594800", refs: ref(99), statut: "prouve" },
      },
    };
    const s = selectionParLeSudoku(cas.designation, sortie, renommee, []);
    assert.deepEqual(s.totals.base_ht, { page: 1, ordinal: 107 });
    assert.deepEqual(s.totals.ttc, { page: 1, ordinal: 99 });
    // Le TTC de la chaîne vient de la preuve au rôle « ttc » de la variante qui a prouvé.
    const net = selectionParLeSudoku(
      cas.designation,
      {
        ...prouvee,
        variante: "ttc_hors_timbre",
        champs: {
          ...prouvee.champs,
          net_a_payer: { valeur: "3595800", refs: ref(116), statut: "prouve" },
        },
      },
      GRILLE,
      [],
    );
    assert.deepEqual(net.totals.ttc, { page: 1, ordinal: 116 });
    assert.equal(net.totals.withholding, undefined, "aucune retenue imprimée : rien à retrancher");

    /*
     * La note d'honoraires de MAP : la variante M04 prouve le net à payer
     * ET la retenue imprimée qu'il déduit. La chaîne reçoit les deux : le net
     * comme total, la retenue pour le fermer (476 + 1 − 14,280 = 462,720).
     */
    const avecRetenue = selectionParLeSudoku(
      cas.designation,
      {
        ...prouvee,
        variante: "ttc_hors_timbre",
        champs: {
          ...prouvee.champs,
          net_a_payer: { valeur: "462720", refs: ref(116), statut: "prouve" },
          montant_retenue_source: { valeur: "-14280", refs: ref(118), statut: "prouve" },
        },
      },
      GRILLE,
      [],
    );
    assert.deepEqual(avecRetenue.totals.ttc, { page: 1, ordinal: 116 });
    assert.deepEqual(avecRetenue.totals.withholding, { page: 1, ordinal: 118 });

    /*
     * LE SENS DE LA RETENUE VIENT DE LA GRILLE (1er décembre 2026). La preuve de la variante dit
     * comment son équation prend la retenue : « -montant_retenue_source » est retranchée
     * (imprimée sans signe), « montant_retenue_source » est additionnée avec son signe
     * (imprimée en négatif). La sélection le porte (`withholding_sign`) pour que l'équation du
     * total de la lecture ferme le net avec ce sens, jamais avec une supposition sur le montant.
     */
    const grilleDe = (parties: string[]): Grille => ({
      ...GRILLE,
      preuves: GRILLE.preuves.map((p) =>
        p.code === "M04" ? { ...p, expression: { ...expressionM04(p), parties } } : p,
      ),
    });
    const lueAvec = (grille: Grille, valeur: string) =>
      selectionParLeSudoku(
        cas.designation,
        {
          ...prouvee,
          variante: "ttc_hors_timbre",
          champs: {
            ...prouvee.champs,
            net_a_payer: { valeur: "462720", refs: ref(116), statut: "prouve" },
            montant_retenue_source: { valeur, refs: ref(118), statut: "prouve" },
          },
        },
        grille,
        [],
      );
    assert.equal(
      lueAvec(grilleDe(["total_ttc", "droit_timbre?", "-montant_retenue_source?"]), "14280")
        .withholding_sign,
      "deducted",
      "la variante retranche la retenue imprimée sans signe",
    );
    assert.equal(
      lueAvec(grilleDe(["total_ttc", "droit_timbre?", "montant_retenue_source?"]), "-14280")
        .withholding_sign,
      "printed",
      "la variante additionne la retenue avec son signe imprimé",
    );
    assert.equal(
      lueAvec(grilleDe([]), "-14280").withholding_sign,
      undefined,
      "une grille qui ne place pas la retenue dans ses parties ne donne aucun sens",
    );
    assert.equal(net.withholding_sign, undefined, "sans retenue lue, aucun sens à porter");

    // Une retenue que la variante prouvée ne porte pas ne passe pas.
    const autreVariante = selectionParLeSudoku(
      cas.designation,
      {
        ...prouvee,
        champs: {
          ...prouvee.champs,
          montant_retenue_source: { valeur: "-14280", refs: ref(118), statut: "prouve" },
        },
      },
      GRILLE,
      [],
    );
    assert.equal(autreVariante.totals.withholding, undefined);
  });

  it("prouvée : totaux, ligne de TVA et droits sont ceux de la preuve", () => {
    const s = selectionParLeSudoku(
      { ...cas.designation, other_charges: [{ code: "AUTRE", amount: { page: 1, ordinal: 1 } }] },
      prouvee,
      GRILLE,
      ["DROIT_TIMBRE", "FODEC"],
    );
    assert.deepEqual(s.totals, {
      base_ht: { page: 1, ordinal: 107 },
      vat: { page: 1, ordinal: 110 },
      ttc: { page: 1, ordinal: 114 },
    });
    assert.deepEqual(
      s.lines.map((l) => [l.tax_code, l.base_ht, l.vat_amount]),
      [["TVA19", { page: 1, ordinal: 107 }, { page: 1, ordinal: 110 }]],
    );
    // Le droit que la grille ne prouve pas reste ; le FODEC absent n'est pas ajouté.
    assert.deepEqual(
      s.other_charges.map((c) => c.code),
      ["AUTRE", "DROIT_TIMBRE"],
    );
    // Ce qui n'est pas un montant n'est pas touché.
    assert.equal(s.issuer, cas.designation.issuer);
    assert.equal(s.document_date, cas.designation.document_date);
    assert.equal(s.document_kind, cas.designation.document_kind);
  });

  it("un total pris dans les lettres se cite sur toute la phrase (2 novembre 2026)", () => {
    const avecLettres: Grille = {
      ...GRILLE,
      preuves: [
        ...GRILLE.preuves,
        {
          code: "P13",
          statut: "defaut_a_valider",
          variante: null,
          expression: { op: "lettres", champ: "montant_en_lettres", egal_a: ["total_ttc"] },
        },
      ],
    };
    const sortie: SortieDuSudoku = {
      ...prouvee,
      par_lettres: "total_ttc",
      champs: {
        ...prouvee.champs,
        total_ttc: { valeur: "3594800", refs: ref(120), statut: "prouve" },
        montant_en_lettres: {
          valeur: "3594800",
          refs: [1, 2, 3].map((k) => ({ page: 1, ordinal: 119 + k })),
          statut: "prouve",
        },
      },
    };
    const s = selectionParLeSudoku(cas.designation, sortie, avecLettres, []);
    assert.deepEqual(s.totals.ttc, { page: 1, ordinal: 120, ordinalEnd: 122 });
    // Sans `par_lettres`, le total cite son seul jeton, comme avant.
    const { par_lettres: _ignore, ...sansLettres } = sortie;
    const chiffres = selectionParLeSudoku(cas.designation, sansLettres, avecLettres, []);
    assert.deepEqual(chiffres.totals.ttc, { page: 1, ordinal: 120 });
  });

  it("un prix de ligne lu TTC se rend comme prix TTC", () => {
    const cite = (valeur: string, ordinal: number) => ({ valeur, refs: ref(ordinal) });
    const sortie: SortieDuSudoku = {
      ...prouvee,
      lignes: {
        statut: "prouve",
        taux_par_base: "verifiee",
        instances: [
          {
            designation: null,
            quantite: cite("2000", 10),
            prix: cite("32000", 11),
            remise: null,
            montant: cite("53782", 12),
            taux: null,
            prix_ttc: true,
          },
        ],
      },
    };
    const s = selectionParLeSudoku(cas.designation, sortie, GRILLE, []);
    assert.deepEqual(
      s.articles.map((a) => [a.unit_price_ht, a.unit_price_ttc]),
      [[null, { page: 1, ordinal: 11 }]],
    );
  });

  it("une lecture non prouvée s'inscrit aussi : champs signalés, sans valeur ni citation", () => {
    const a = champsLusAInscrire(PIECE, CONTEXTE, {
      issue: "ambigue",
      solutions: 2,
      combinaisons: 9,
      preuves: {},
      champs: {
        total_ht: { valeur: null, refs: [], statut: "signale" },
        montant_fodec: { valeur: null, refs: [], statut: "absent" },
      },
    });
    assert.equal(a.issue, "ambigue");
    assert.deepEqual(a.champs, [
      {
        champ: "total_ht",
        rang: null,
        instance: null,
        valeur: null,
        statut: "signale",
        citations: [],
      },
    ]);
    assert.deepEqual([a.packId, a.jour, a.grille], ["k", "2026-09-01", "facture"]);
  });

  it("une sortie sans aucun champ laisse une ligne de tentative", () => {
    const a = champsLusAInscrire(PIECE, CONTEXTE, {
      issue: "aucune",
      solutions: 0,
      combinaisons: 0,
      preuves: {},
      champs: {},
      raison: "entrée invalide",
    });
    assert.deepEqual(a.champs, [
      { champ: null, rang: null, instance: null, valeur: null, statut: null, citations: [] },
    ]);
  });

  it("seule la lecture retenue s'inscrit, après sa persistance", async () => {
    const appels: Array<{ methode: string; args: unknown[] }> = [];
    const api = {
      async rpc<T>(_depot: string, methode: string, args: unknown[] = []): Promise<T> {
        appels.push({ methode, args });
        throw new Error("hors base");
      },
      async contenu() {
        throw new Error("hors base");
      },
    };
    const sudoku = creerLeSudoku(api, {
      pieceId: "p",
      dossierId: "d",
      packId: "k",
      recueLe: "2026-10-02",
      dates: REGLES_DE_LECTURE_D_ESSAI.dates,
      devise,
      dossier: DOSSIER_D_OR,
      tiers: [],
    });
    const lecture = { tokens: [], selection: cas.designation } as unknown as VisionRead;
    // Le contexte est illisible : la lecture ressort à l'identique, rien ne s'inscrit.
    assert.equal(await sudoku.lire(lecture), lecture);
    assert.equal(sudoku.champsAInscrire(lecture), null);
    assert.deepEqual(
      appels.map((a) => a.methode),
      ["contexteSudoku"],
    );
    // Sans date lue, les règles se lisent au jour de la réception.
    assert.deepEqual(appels[0]!.args, ["d", "k", "facture", devise.code, "2026-10-02"]);
  });

  it("les règles se lisent au jour de la pièce : la date lue, à défaut la réception", () => {
    const jeton = (ordinal: number, text: string) => ({
      page: 1,
      ordinal,
      text,
      x0: 0,
      y0: 0,
      x1: 1,
      y1: 1,
    });
    const avec = (date: { page: number; ordinal: number } | null, texte: string) =>
      ({
        tokens: [jeton(0, "Date"), jeton(1, texte)],
        selection: { ...cas.designation, document_date: date },
      }) as unknown as VisionRead;
    assert.equal(
      jourDeLaLecture(
        avec({ page: 1, ordinal: 1 }, "15/03/2026"),
        "2026-10-02",
        REGLES_DE_LECTURE_D_ESSAI.dates,
      ),
      "2026-03-15",
    );
    assert.equal(
      jourDeLaLecture(avec(null, "15/03/2026"), "2026-10-02", REGLES_DE_LECTURE_D_ESSAI.dates),
      "2026-10-02",
    );
    // Une date illisible n'est pas devinée : la réception.
    assert.equal(
      jourDeLaLecture(
        avec({ page: 1, ordinal: 1 }, "31/02/2026"),
        "2026-10-02",
        REGLES_DE_LECTURE_D_ESSAI.dates,
      ),
      "2026-10-02",
    );
  });

  it("le mode vient du réglage du dossier ; absent ou inconnu, il n'est pas deviné", () => {
    assert.equal(modeDuSudoku(new Map([["lecture.sudoku", "observe"]])), "observe");
    assert.equal(modeDuSudoku(new Map([["lecture.sudoku", "designe"]])), "designe");
    assert.throws(() => modeDuSudoku(new Map()), /reglage\.lecture\.illisible/);
    assert.throws(
      () => modeDuSudoku(new Map([["lecture.sudoku", "oui"]])),
      /reglage\.lecture\.illisible/,
    );
  });

  it("une cellule lue dans une coupe s'inscrit avec sa coupe, et ne se relit pas dans son jeton", () => {
    const cite = (valeur: string, ordinal: number) => ({ valeur, refs: ref(ordinal) });
    const lignes: SortieDuSudoku["lignes"] = {
      statut: "prouve",
      taux_par_base: "ligne",
      instances: [
        {
          designation: cite("Article", 80),
          quantite: { ...cite("1000", 88), statut: "coupe", coupe: 1 },
          prix: { ...cite("2400000", 88), statut: "coupe", coupe: 1 },
          remise: null,
          montant: cite("2400000", 90),
          taux: null,
        },
      ],
      remise_globale: cite("406000", 120),
    };
    const sortie = { ...prouvee, lignes };
    const a = champsLusAInscrire(PIECE, CONTEXTE, sortie);
    // Le rang de la ligne a sa colonne ; le code de la cellule vient de la preuve « lignes ».
    const q = a.champs.find((c) => c.champ === "quantite" && c.rang === 1)!;
    assert.equal(q.statut, "coupe");
    assert.deepEqual(q.citations, [{ page: 1, ordinal: 88, coupe: 1 }]);
    assert.deepEqual(a.champs.find((c) => c.champ === "prix_unitaire_ht")?.rang, 1);
    assert.deepEqual(
      a.champs.find((c) => c.champ === "remise_globale"),
      {
        champ: "remise_globale",
        rang: null,
        instance: null,
        valeur: "406000",
        statut: "prouve",
        citations: ref(120),
      },
    );
    // Dans la chaîne, le jeton collé porte deux cases : ni quantité ni prix n'y sont relus.
    const s = selectionParLeSudoku(cas.designation, sortie, GRILLE, []);
    assert.deepEqual(
      s.articles.map((x) => [x.quantity, x.unit_price_ht, x.total_ht]),
      [[null, null, { page: 1, ordinal: 90 }]],
    );
  });

  it("les champs inscrits portent tous leur citation, un par taux, le taux dans sa colonne", () => {
    const a = champsLusAInscrire(PIECE, CONTEXTE, prouvee);
    assert.deepEqual(
      a.champs.map((c) => [c.champ, c.instance]),
      [
        ["total_ht", null],
        ["total_ttc", null],
        ["base_tva_par_taux", "TVA19"],
        ["montant_tva_par_taux", "TVA19"],
        ["droit_timbre", null],
      ],
    );
    assert.ok(a.champs.every((c) => c.citations.length > 0));
  });

  it("un matricule dont la lettre de contrôle ne tient pas sa règle s'inscrit, averti", () => {
    const format = REGLES_DE_LECTURE_D_ESSAI.codeDuMatricule;
    const grille: Grille = {
      ...GRILLE,
      champs: ["matricule_fiscal_emetteur", "matricule_fiscal_client"].map((code) => ({
        code,
        type: "identifiant",
        reperes_fr: [],
        reperes_ar: [],
        format_code: format,
      })),
    };
    const lu = (valeur: string, ordinal: number) => ({
      valeur,
      refs: ref(ordinal),
      statut: "prouve" as const,
    });
    const a = champsLusAInscrire(
      PIECE,
      { ...CONTEXTE, grille },
      {
        ...prouvee,
        champs: {
          // 1876543 appelle « C » : « W » ne tient pas la règle (non publiée) — averti.
          matricule_fiscal_client: lu("1876543W/A/M/000", 4),
          matricule_fiscal_emetteur: lu("1876543C/A/M/000", 5),
        },
      },
    );
    assert.deepEqual(
      a.champs.map((c) => [c.champ, c.statut, c.avertissement ?? null]),
      [
        ["matricule_fiscal_client", "prouve", "lettre_de_controle_discordante"],
        ["matricule_fiscal_emetteur", "prouve", null],
      ],
    );
  });

  it("une valeur prouvée sans citation s'inscrit nulle et déduite, jamais lue (R2)", () => {
    const lignes: SortieDuSudoku["lignes"] = {
      statut: "prouve",
      taux_par_base: "ligne",
      instances: [
        {
          designation: null,
          quantite: { valeur: "1000", refs: ref(1) },
          prix: { valeur: "5000", refs: ref(2) },
          remise: null,
          montant: { valeur: "5000", refs: ref(3) },
          // Le taux d'une ligne déduit de sa base, sans jeton imprimé.
          taux: { code: "TVA19", refs: [] },
        },
      ],
    };
    const a = champsLusAInscrire(PIECE, CONTEXTE, { ...prouvee, lignes });
    assert.deepEqual(
      a.champs.find((c) => c.champ === "taux_tva_ligne"),
      {
        champ: "taux_tva_ligne",
        rang: 1,
        instance: null,
        valeur: null,
        statut: "deduit",
        citations: [],
      },
    );
    assert.ok(a.champs.every((c) => c.valeur === null || c.citations.length > 0));
  });
});

/* =========================== LE CHEMIN DE PRODUCTION : moteur + base ===== */

const EXIGE = process.env["MALICA_SUDOKU_EXIGE"] === "1";
const BASE = process.env["DATABASE_URL_ADMIN"];
const MOTEUR = moteurDisponible();
if (EXIGE) {
  assert.ok(MOTEUR, "MALICA_SUDOKU_EXIGE=1 : le moteur WebAssembly doit être construit");
  assert.ok(BASE, "MALICA_SUDOKU_EXIGE=1 : la base migrée doit être configurée");
}

const DONNEES = new URL("../../../../../packages/sudoku/tests/donnees/", import.meta.url);
const lire = (nom: string): unknown => JSON.parse(readFileSync(new URL(nom, DONNEES), "utf8"));

interface Ligne {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface Verite {
  id: string;
  type: string;
  ht: number;
  ttc: number;
  timbre?: number | null;
  fodec_mt?: number | null;
  tva?: Record<string, number>;
}

describe("sudoku — la découpe multiple des jetons collés (Lot 3, ombre)", () => {
  const lexique = { operateurs_produit: ["*", "@", "x", "×"], prefixes_taux: ["T", "TVA"] };
  const morceaux = (texte: string) =>
    (segmentsDe(texte, devise, lexique).segments ?? []).map((s) => s.texte);

  it("coupe un reçu collé autour du signe et du préfixe, et lit chaque morceau", () => {
    assert.deepEqual(morceaux("9×37,679T7%"), ["9", "×", "37,679", "T7%"]);
    assert.deepEqual(morceaux("2x3,500TVA19%"), ["2", "x", "3,500", "TVA19%"]);
    const s = segmentsDe("9×37,679T7%", devise, lexique).segments!;
    assert.deepEqual(
      s.map(({ debut, fin }) => [debut, fin]),
      [
        [0, 1],
        [1, 2],
        [2, 8],
        [8, 11],
      ],
    );
    assert.ok(s[2]!.montants.some((m) => m.v === 37679 && m.forte));
  });

  it("ne coupe ni un mot, ni un jeton sans deux morceaux chiffrés, ni sans lexique", () => {
    assert.deepEqual(morceaux("Taxe"), []);
    assert.deepEqual(morceaux("37,679"), []);
    assert.deepEqual(morceaux("T7%"), []);
    assert.deepEqual(morceaux("x2"), []);
    assert.deepEqual(
      segmentsDe("9×37,679", devise, { operateurs_produit: [], prefixes_taux: [] }),
      {},
    );
  });

  it("éteinte, l'adaptateur ne rend aucun morceau", () => {
    const plan = [
      { page: 1, ordinal: 1, text: "9×37,679T7%", x0: 0.1, y0: 0.5, x1: 0.4, y1: 0.52 },
    ] as unknown as PageToken[];
    const ctx = LECTURE;
    const pack = { formats: {}, lexique_des_lignes: { ...lexique } } as never;
    assert.equal(jetonsDuSudoku(plan, devise, { ...ctx, pack } as never)[0]!.segments, undefined);
    assert.equal(
      jetonsDuSudoku(plan, devise, { ...ctx, pack, ombre: { decoupe_multiple: true } } as never)[0]!
        .segments?.length,
      4,
    );
  });
});

describe("sudoku — le lexique des lignes (Lot 2)", () => {
  it("sans ligne en base, aucun lexique : le moteur n'évalue pas la preuve des lignes", () => {
    assert.deepEqual(lexiqueDesLignes([]), {});
  });

  it("chaque genre est un ensemble rangé par point de code, sans repli pour un genre vide", () => {
    const lu = lexiqueDesLignes([
      { genre: "mot_d_une_lettre", forme: "à" },
      { genre: "mot_d_une_lettre", forme: "x" },
      { genre: "mot_d_une_lettre", forme: "a" },
      { genre: "marque_pourcentage", forme: "%" },
    ]);
    assert.deepEqual(lu, {
      lexique_des_lignes: {
        marques_pourcentage: ["%"],
        annotations_ouvrantes: [],
        annotations_fermantes: [],
        mots_d_une_lettre: ["a", "x", "à"],
        operateurs_produit: [],
        prefixes_taux: [],
      },
    });
  });
});

describe("sudoku — le chemin de production", { skip: !(MOTEUR && BASE) }, () => {
  let contexte: ContexteDuSudoku;
  let pool: pg.Pool;
  let packId = "";
  /** Le jour des pièces du banc : septembre 2026. */
  const JOUR = "2026-09-15";
  const contexteAu = async (jour: string) => {
    const c = await pool.connect();
    try {
      return await lireLeContexteDuSudoku(c, packId, GRILLE_DE_LA_LECTURE_CITEE, "TND", jour);
    } finally {
      c.release();
    }
  };

  before(async () => {
    pool = new pg.Pool({ connectionString: BASE });
    const { rows } = await pool.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN'
        and effective_from <= $1::date order by effective_from desc limit 1`,
      [JOUR],
    );
    packId = rows[0]!.id;
    contexte = await contexteAu(JOUR);
  });
  after(async () => {
    await pool.end();
  });

  it("la fixture suit la base : la grille, le pack et les dates des jeux du dirigeant", async () => {
    // Les épreuves du moteur se jouent sans base, sur un relevé : il dit la base, ou il ment.
    // `outils/relever-les-jeux-du-dirigeant.mjs` le récrit après une migration du référentiel.
    const enBase = lire("grille_facture_en_base.json") as { jour: string };
    const c = await contexteAu(enBase.jour);
    assert.deepEqual(
      grilleDuReleve(enBase.jour, c),
      enBase,
      "grille_facture_en_base.json est en retard sur la base : relancer le relevé",
    );
    for (const nom of ["jeux_dirigeant_jetons.json", "jeux_dirigeant_ocr.json"]) {
      const jeu = lire(nom) as PieceDuJeu[];
      const ecarts = jeuDuReleve(jeu, c).flatMap((p, i) =>
        p.jetons.flatMap((j, k) => {
          const f = jeu[i]!.jetons[k]!;
          return j[8] === f[8] && j[9] === (f[9] ?? null) ? [] : [`${p.id} #${j[1]} ${j[2]}`];
        }),
      );
      assert.deepEqual(ecarts, [], `${nom} : dates en retard sur la production`);
    }
  });

  it("le lexique des lignes en base est celui des épreuves du moteur, et les ombres des Lots 4 à 7 sont allumées", () => {
    // Le lexique actif en base est celui des épreuves du moteur (Lot 2, plus les signes et
    // préfixes du Lot 2b), et `lecture.ombre_decoupe_multiple` vaut 0 : la découpe du Lot 3
    // ne s'allume que sur les bancs. Les passes des Lots 4 à 7 se jouent en production, en
    // ombre, sans changer la décision (20261231670500).
    assert.deepEqual(contexte.pack.lexique_des_lignes, lire("lexique_des_lignes_tn.json"));
    assert.deepEqual(contexte.ombre, {
      decoupe_multiple: false,
      rangees_candidates: true,
      taux_implicites: true,
      reconciliation_globale: true,
      sudoku_complexe: true,
    });
    const l01 = contexte.grille.preuves.find((p) => p.code === "L01");
    assert.deepEqual((l01?.expression as { formes?: unknown } | undefined)?.formes, [
      "produit",
      "produit_remise",
      "produit_ttc",
    ]);
  });

  it("les signes et préfixes du Lot 2b sont actifs, aucune ligne n'attend en ombre, et l'interrupteur est éteint", async () => {
    // Joués en ombre puis passés en actif (20261231669400) : le moteur reçoit « x × * @ » et
    // « T TVA » dans son lexique actif. La passe d'ombre reste disponible, éteinte.
    const { rows } = await pool.query<{ genre: string; forme: string; mode: string }>(
      `select genre, forme, mode from ref_lexique_des_lignes_v
        where pack_version_id = $1 and valid_from <= $2::date
          and (valid_to is null or valid_to >= $2::date)`,
      [packId, JOUR],
    );
    assert.deepEqual(
      rows.filter((r) => r.mode === "ombre"),
      [],
    );
    assert.deepEqual(
      rows
        .filter((r) => r.genre === "operateur_produit" || r.genre === "prefixe_taux")
        .map((r) => `${r.genre}:${r.forme}:${r.mode}`)
        .sort(),
      [
        "operateur_produit:*:actif",
        "operateur_produit:@:actif",
        "operateur_produit:x:actif",
        "operateur_produit:×:actif",
        "prefixe_taux:T:actif",
        "prefixe_taux:TVA:actif",
      ].sort(),
    );
    const jeu = lire("le_lexique_en_ombre.json") as { lexique_d_ombre: unknown };
    assert.deepEqual(contexte.pack.lexique_des_lignes, jeu.lexique_d_ombre);
    assert.equal(contexte.ombre?.lexique_des_lignes, undefined);
  });

  const jouer = (plan: readonly PageToken[]) =>
    resoudreLaPiece(jetonsDuSudoku(plan, devise, contexte), contexte);

  const valeur = (o: SortieDuSudoku, champ: string) => Number(o.champs[champ]?.valeur ?? 0);
  const pourMille = (code: string) =>
    contexte.pack.baremes["tva"]!.find((t) => t.code === code)!.ppm / 1000;
  const tva = (o: SortieDuSudoku) =>
    JSON.stringify(
      (o.champs["montant_tva_par_taux"]?.instances ?? [])
        .map((i) => [pourMille(i.taux), Number(i.valeur ?? 0)])
        .sort((a, b) => a[0]! - b[0]!),
    );
  const tvaVraie = (v: Verite) =>
    JSON.stringify(
      Object.entries(v.tva ?? {})
        .map(([t, m]) => [Number(t), m])
        .sort((a, b) => a[0]! - b[0]!),
    );
  const juste = (v: Verite, o: SortieDuSudoku, droits: boolean) =>
    valeur(o, "total_ht") === v.ht &&
    valeur(o, "total_ttc") === v.ttc &&
    tva(o) === tvaVraie(v) &&
    (!droits ||
      (valeur(o, "droit_timbre") === (v.timbre ?? 0) &&
        valeur(o, "montant_fodec") === (v.fodec_mt ?? 0)));

  const planDe = (lignes: readonly Ligne[]): PageToken[] =>
    lignes.map((l, i) => ({ page: 1, ordinal: i, ...l }));
  const releves = lire("banc3_releves.json") as Record<string, { lignes: Ligne[] }>;
  const verites = new Map((lire("banc3_verite.json") as Verite[]).map((v) => [v.id, v]));

  it("la facture réelle du jeu d'or est prouvée, et son extrait ne change pas", () => {
    for (const cas of JEU_D_OR) {
      // Le plan que la chaîne donne au désignateur est recollé (`relever()`).
      const plan = recollerLesMilliers(cas.tokens);
      const o = jouer(plan);
      assert.equal(o.issue, "prouvee", `${cas.nom} : ${o.raison ?? ""}`);
      const sel = selectionParLeSudoku(
        cas.designation,
        o,
        contexte.grille,
        contexte.pack.charges.map((c) => c.code),
      );
      const extrait = (s: typeof sel) =>
        buildExtractFromTokenPlan({
          tokens: plan,
          selection: s,
          ...devisesDEssai(3),
          matriculeDossier: cas.matriculeDossier,
        }).extract;
      const montants = (x: ReturnType<typeof extrait>) =>
        JSON.stringify({ t: x["totals"], l: x["lines"], c: x["other_charges"] });
      assert.equal(montants(extrait(sel)), montants(extrait(cas.designation)));
      // L'anneau 2 : le sens ne se prouve que par un indice imprimé (« client »,
      // « émetteur »…) ; la géométrie seule ne tranche pas (mesuré : 4 sens faux sur
      // les mises en page à colonne latérale). Sur cette facture, aucun indice :
      // les parties sont signalées, et la sélection garde les matricules de la chaîne.
      // Prouvées, elles devraient être exactement celles du jeu d'or.
      const avecDossier = resoudreLaPiece(
        jetonsDuSudoku(plan, devise, contexte),
        contexte,
        undefined,
        {
          dossier: { matricule: cas.matriculeDossier!, raison_sociale: null },
          tiers: [],
          formes_juridiques: contexte.formesJuridiques,
        },
      );
      const selParties = selectionParLeSudoku(
        cas.designation,
        avecDossier,
        contexte.grille,
        contexte.pack.charges.map((c) => c.code),
      );
      const refs = extrait(selParties)["references"] as Record<string, unknown>;
      if (avecDossier.parties?.statut === "prouve") {
        assert.equal(avecDossier.parties.sens, "achat");
      }
      assert.equal(refs["matricule_fiscal"], cas.attendu["references.matricule_fiscal"]);
      assert.equal(
        refs["matricule_fiscal_client"],
        cas.attendu["references.matricule_fiscal_client"],
      );
      // L'anneau 1 : les articles prouvés valent ceux du jeu d'or, montant par montant.
      assert.equal(o.lignes?.statut, "prouve", `${cas.nom} : lignes ${o.lignes?.statut}`);
      for (const [chemin, attendu] of Object.entries(cas.attendu)) {
        const m = /^articles\[(\d+)\]\.(quantity|unit_price_ht|total_ht)$/.exec(chemin);
        if (!m) continue;
        const a = (extrait(sel)["articles"] as Array<Record<string, unknown>>)[Number(m[1])];
        assert.equal(a?.[m[2]!], attendu, `${cas.nom} : ${chemin}`);
      }
    }
  });

  it("observe par défaut : la lecture ressort à l'identique, et ce qu'il a lu s'inscrit", async () => {
    const cas = JEU_D_OR[0]!;
    const lecture = {
      tokens: recollerLesMilliers(cas.tokens),
      selection: cas.designation,
    } as unknown as VisionRead;
    const essayer = async (designe: boolean) => {
      const inscrits: unknown[] = [];
      const api = {
        async rpc<T>(_depot: string, methode: string, args: unknown[] = []): Promise<T> {
          if (methode === "contexteSudoku") {
            const branche: ContexteDuSudokuBranche = {
              ...contexte,
              mode: designe ? "designe" : "observe",
              relectureDesCellules: true,
              zonesParIa: 0,
            };
            return branche as T;
          }
          inscrits.push(args[0]);
          return undefined as T;
        },
        async contenu(): Promise<never> {
          throw new Error("hors base");
        },
      };
      const sudoku = creerLeSudoku(api, {
        pieceId: "p",
        dossierId: "d",
        packId: "k",
        recueLe: JOUR,
        dates: REGLES_DE_LECTURE_D_ESSAI.dates,
        devise,
        dossier: DOSSIER_D_OR,
        tiers: [],
      });
      const rendue = await sudoku.lire(lecture);
      const champs = sudoku.champsAInscrire(rendue);
      if (champs) inscrits.push(champs);
      return {
        rendue,
        prouvee: sudoku.prouvee(rendue),
        inscrits: inscrits as ChampsLusAInscrire[],
      };
    };

    const observe = await essayer(false);
    assert.equal(observe.rendue, lecture, "en observation, la lecture n'est pas touchée");
    assert.equal(observe.inscrits.length, 1);
    assert.equal(observe.inscrits[0]!.issue, "prouvee");
    // En observation, la pièce n'est pas « désignée » : le rattrapage garde son déclencheur.
    assert.equal(observe.prouvee, false);

    const designe = await essayer(true);
    assert.notEqual(designe.rendue, lecture, "branché, la désignation prouvée remplace");
    assert.deepEqual(designe.rendue.selection.totals.ttc, { page: 1, ordinal: 114 });
    // Branchée et prouvée : la chaîne ne lance pas de rattrapage (read-flow.ts).
    assert.equal(designe.prouvee, true);
  });

  it("le TTC imprimé AVANT le timbre : prouvé par sa variante, et la chaîne reçoit le net", () => {
    // La forme du jeu de 100 factures de l'utilisateur (A-01, montants fictifs) :
    // « Total TTC » sans le timbre, puis « NET À PAYER » avec lui.
    const ligne = (ordinal: number, y: number, x: number, text: string): PageToken => ({
      page: 1,
      ordinal,
      text,
      x0: x,
      y0: y,
      x1: x + 0.05,
      y1: y + 0.015,
    });
    const plan: PageToken[] = [
      ligne(0, 0.38, 0.54, "Total"),
      ligne(1, 0.38, 0.58, "HT"),
      ligne(2, 0.38, 0.84, "9 835,000"),
      ligne(3, 0.4, 0.54, "TVA"),
      ligne(4, 0.4, 0.57, "19 %"),
      ligne(5, 0.4, 0.84, "1 868,650"),
      ligne(6, 0.42, 0.54, "Total"),
      ligne(7, 0.42, 0.58, "TTC"),
      ligne(8, 0.42, 0.84, "11 703,650"),
      ligne(9, 0.44, 0.54, "Timbre"),
      ligne(10, 0.44, 0.87, "1,000"),
      ligne(11, 0.46, 0.54, "Net"),
      ligne(12, 0.46, 0.57, "à"),
      ligne(13, 0.46, 0.59, "payer"),
      ligne(14, 0.46, 0.83, "11 704,650"),
    ];
    const o = resoudreLaPiece(jetonsDuSudoku(plan, devise, contexte), contexte);
    assert.equal(o.issue, "prouvee", o.raison ?? "");
    assert.equal(o.variante, "ttc_hors_timbre");
    assert.equal(valeur(o, "total_ht"), 9_835_000);
    assert.equal(valeur(o, "droit_timbre"), 1_000);
    const sel = selectionParLeSudoku(
      JEU_D_OR[0]!.designation,
      o,
      contexte.grille,
      contexte.pack.charges.map((c) => c.code),
    );
    assert.deepEqual(sel.totals.ttc, { page: 1, ordinal: 14 }, "la chaîne reçoit le net à payer");
  });

  it("les chiffres qui ferment l'emportent sur les lettres : le TTC imprimé reste, le net aussi", () => {
    // Les lignes réelles de l'OCR du staging, 7 novembre 2026, sur la facture
    // fictive 100/A-12 : « Total TTC » sans le timbre, « NET À PAYER » avec
    // lui, et le net écrit en lettres. « TTC hors timbre » ferme par les
    // chiffres ; « TTC avec timbre » ne ferme que par les lettres. Avant le
    // correctif, l'ordre alphabétique retenait la seconde.
    const lignes: [number, number, string][] = [
      [0.341, 0.535, "Total HT"],
      [0.341, 0.84, "2 375,000"],
      [0.361, 0.535, "TVA 19 %"],
      [0.361, 0.855, "451,250"],
      [0.381, 0.535, "Total TTC"],
      [0.381, 0.84, "2 826,250"],
      [0.401, 0.535, "Timbre fiscal"],
      [0.401, 0.87, "1,000"],
      [0.421, 0.535, "NET À PAYER (DT)"],
      [0.421, 0.84, "2 827,250"],
      [
        0.481,
        0.085,
        "Arrêtée la présente pièce à la somme de : Deux mille huit cent vingt-sept dinars et deux cent cinquante millimes.",
      ],
    ];
    const plan: PageToken[] = [];
    for (const [y, x, texte] of lignes) {
      plan.push(
        ...decouperEnMots(texte, { x0: x, y0: y, x1: x + 0.1, y1: y + 0.015 }, 1, plan.length),
      );
    }
    const o = resoudreLaPiece(
      jetonsDuSudoku(recollerLesMilliers(plan), devise, contexte),
      contexte,
    );
    assert.equal(o.issue, "prouvee", o.raison ?? "");
    assert.equal(o.variante, "ttc_hors_timbre", "la variante prouvée par les chiffres");
    assert.equal(o.par_lettres, undefined, "aucun total pris dans les lettres");
    assert.equal(valeur(o, "total_ttc"), 2_826_250, "le Total TTC imprimé");
    assert.equal(valeur(o, "net_a_payer"), 2_827_250, "le net à payer imprimé");
    assert.equal(valeur(o, "droit_timbre"), 1_000);
  });

  it("les rôles des champs se déduisent des preuves de la grille en base", () => {
    assert.deepEqual(champsDeLaGrille(contexte.grille), {
      ht: "total_ht",
      base: "base_tva_par_taux",
      tva: "montant_tva_par_taux",
      lettres: "montant_en_lettres",
      ttc: [
        { variante: "ttc_hors_timbre", champ: "net_a_payer" },
        { variante: "noyau", champ: "total_ttc" },
        // Les variantes de retenue (M07, M09, M11) : le net à payer, quand la retenue se lit.
        { variante: "ttc_avec_timbre_retenue", champ: "net_a_payer" },
        { variante: "ttc_avec_timbre_retenue_signee", champ: "net_a_payer" },
        { variante: "ttc_hors_timbre_retenue", champ: "net_a_payer" },
        // La variante de la TVA suspendue (M14) : le TTC qui retire la TVA suspendue.
        { variante: "ttc_avec_timbre_suspendue", champ: "total_ttc" },
        { variante: "ttc_avec_timbre", champ: "total_ttc" },
      ],
      retenue: [
        // Le sens que chaque variante donne à la retenue, lu dans ses parties : M04 et M09 la
        // prennent avec son signe imprimé (en négatif), M07 et M11 la retranchent (sans signe).
        { variante: "ttc_hors_timbre", champ: "montant_retenue_source", sens: "printed" },
        { variante: "ttc_avec_timbre_retenue", champ: "montant_retenue_source", sens: "deducted" },
        {
          variante: "ttc_avec_timbre_retenue_signee",
          champ: "montant_retenue_source",
          sens: "printed",
        },
        { variante: "ttc_hors_timbre_retenue", champ: "montant_retenue_source", sens: "deducted" },
      ],
      lignes: {
        designation: "designation",
        quantite: "quantite",
        prix: "prix_unitaire_ht",
        prix_ttc: "prix_unitaire_ttc",
        remise: "remise_ligne",
        montant: "montant_ligne_ht",
        taux: "taux_tva_ligne",
        total: "total_ht",
        total_brut: "total_brut_ht",
        remise_globale: "remise_globale",
      },
    });
  });

  it("le pack se lit au jour de la pièce : le timbre admet son barème, rien avant la grille", async () => {
    const timbre = (c: ContexteDuSudoku) =>
      c.pack.charges.find((ch) => (ch.montants_admis ?? []).length > 1);
    // Au jour dit, le droit standard ET les tranches du barème (toutes catégories).
    const { rows } = await pool.query<{ m: string }>(
      `select distinct (montant_du_droit * 1000)::bigint::text as m from ref.baremes_des_droits
        where pack_version_id = $1 and valid_from <= $2::date
          and (valid_to is null or valid_to >= $2::date)`,
      [packId, JOUR],
    );
    const t = timbre(contexte)!;
    assert.ok(t.montant_fixe !== null);
    assert.deepEqual(
      [...t.montants_admis!],
      [...new Set([t.montant_fixe!, ...rows.map((r) => Number(r.m))])].sort((a, b) => a - b),
    );
    assert.equal(contexte.jour, JOUR);
    // Avant la date d'effet de la grille, rien n'est en vigueur : le jour est bien lu.
    await assert.rejects(contexteAu("2020-06-01"), /0 en vigueur/);
  });

  it("une facture qui imprime un timbre du barème est prouvée ; un montant hors barème, non", () => {
    const ligne = (ordinal: number, y: number, x: number, text: string): PageToken => ({
      page: 1,
      ordinal,
      text,
      x0: x,
      y0: y,
      x1: x + 0.05,
      y1: y + 0.015,
    });
    const admis = [...contexte.pack.charges.flatMap((c) => c.montants_admis ?? [])];
    const facture = (timbre: string, net: string) => [
      ligne(0, 0.38, 0.54, "Total"),
      ligne(1, 0.38, 0.58, "HT"),
      ligne(2, 0.38, 0.84, "100 000,000"),
      ligne(3, 0.4, 0.54, "TVA"),
      ligne(4, 0.4, 0.57, "19 %"),
      ligne(5, 0.4, 0.84, "19 000,000"),
      ligne(6, 0.42, 0.54, "Total"),
      ligne(7, 0.42, 0.58, "TTC"),
      ligne(8, 0.42, 0.84, "119 000,000"),
      ligne(9, 0.44, 0.54, "Timbre"),
      ligne(10, 0.44, 0.87, timbre),
      ligne(11, 0.46, 0.54, "Net"),
      ligne(12, 0.46, 0.57, "à"),
      ligne(13, 0.46, 0.59, "payer"),
      ligne(14, 0.46, 0.83, net),
    ];
    // 2,000 : une tranche du barème (grandes surfaces, LF 2026).
    assert.ok(admis.includes(2_000), "2,000 est admis au jour dit");
    const o = resoudreLaPiece(
      jetonsDuSudoku(facture("2,000", "119 002,000"), devise, contexte),
      contexte,
    );
    assert.equal(o.issue, "prouvee", o.raison ?? "");
    assert.equal(valeur(o, "droit_timbre"), 2_000);
    // 3,000 : aucun barème ne l'admet — pas de fausse preuve.
    assert.ok(!admis.includes(3_000));
    const x = resoudreLaPiece(
      jetonsDuSudoku(facture("3,000", "119 003,000"), devise, contexte),
      contexte,
    );
    assert.notEqual(x.issue, "prouvee");
  });

  it("deux pages aux mêmes ordinaux gardent chacune leur montant en lettres (revue de #181)", () => {
    // Les ordinaux repartent de zéro à chaque page (pdf-text.ts) : indexer les
    // lettres par le seul ordinal donnait à la page 1 le montant de la page 2.
    const page = (p: number, lettres: string): PageToken[] =>
      [
        "Arrêtée",
        "la",
        "présente",
        "pièce",
        "à",
        "la",
        "somme",
        "de",
        ":",
        ...lettres.split(" "),
      ].map((text, ordinal) => ({
        page: p,
        ordinal,
        text,
        x0: 0.05 + 0.04 * ordinal,
        y0: 0.6,
        x1: 0.08 + 0.04 * ordinal,
        y1: 0.615,
      }));
    const j = jetonsDuSudoku(
      [...page(1, "Deux cents dinars."), ...page(2, "Cent dinars.")],
      devise,
      contexte,
    );
    const lus = j.filter((t) => t.lettres).map((t) => [t.page, t.ordinal, t.lettres!.v]);
    assert.deepEqual(lus, [
      [1, 9, 200_000],
      [2, 9, 100_000],
    ]);
  });

  it("les lettres qui contredisent les chiffres signalent la pièce (100/D-04)", () => {
    const mot = (ordinal: number, x: number, text: string): PageToken => ({
      page: 1,
      ordinal,
      text,
      x0: x,
      y0: 0.6,
      x1: x + 0.04,
      y1: 0.615,
    });
    const chiffres: PageToken[] = [
      ["Total", 0.38, 0.54],
      ["HT", 0.38, 0.58],
      ["8 131,000", 0.38, 0.84],
      ["TVA", 0.4, 0.54],
      ["19 %", 0.4, 0.57],
      ["1 544,890", 0.4, 0.84],
      ["Total", 0.42, 0.54],
      ["TTC", 0.42, 0.58],
      ["9 676,890", 0.42, 0.84],
      ["Timbre", 0.44, 0.54],
      ["1,000", 0.44, 0.87],
    ].map(([text, y, x], ordinal) => ({
      page: 1,
      ordinal,
      text: text as string,
      x0: x as number,
      y0: y as number,
      x1: (x as number) + 0.05,
      y1: (y as number) + 0.015,
    }));
    const avec = (lettres: string) => [
      ...chiffres,
      ...["Arrêtée", "la", "présente", "pièce", "à", "la", "somme", "de", ":"].map((t, i) =>
        mot(20 + i, 0.05 + 0.03 * i, t),
      ),
      ...lettres.split(" ").map((t, i) => mot(40 + i, 0.35 + 0.05 * i, t)),
    ];
    const signalee = resoudreLaPiece(
      jetonsDuSudoku(avec("Trois mille deux cents dinars."), devise, contexte),
      contexte,
    );
    assert.equal(signalee.issue, "signalee", signalee.raison ?? "");
    assert.equal(signalee.champs["montant_en_lettres"]?.valeur, "3200000");
    assert.equal(signalee.champs["total_ttc"]?.statut, "signale");
    // La même pièce, ses lettres justes : prouvée, et les lettres avec elle.
    const prouvee = resoudreLaPiece(
      jetonsDuSudoku(
        avec("Neuf mille six cent soixante-seize dinars et huit cent quatre-vingt-dix millimes"),
        devise,
        contexte,
      ),
      contexte,
    );
    assert.equal(prouvee.issue, "prouvee", prouvee.raison ?? "");
    assert.equal(prouvee.champs["montant_en_lettres"]?.statut, "prouve");
    // Signalée, elle ne remplace rien dans la chaîne.
    const sel = JEU_D_OR[0]!.designation;
    assert.equal(
      selectionParLeSudoku(
        sel,
        signalee,
        contexte.grille,
        contexte.pack.charges.map((c) => c.code),
      ),
      sel,
    );
  });

  /** Le plan d'une pièce des jeux du dirigeant (jetons compacts), tel que l'OCR ou la couche de texte l'a lu. */
  type JetonCompact = [number, number, string, number, number, number, number, unknown, unknown];
  const planDuJeu = (fichier: string, id: string): { plan: PageToken[]; jour: string } => {
    const p = (
      lire(fichier) as {
        id: string;
        verite: { entete: { date: string } };
        jetons: JetonCompact[];
      }[]
    ).find((x) => x.id === id)!;
    return {
      plan: p.jetons.map(([page, ordinal, text, x0, y0, x1, y1]) => ({
        page,
        ordinal,
        text,
        x0,
        y0,
        x1,
        y1,
      })),
      jour: p.verite.entete.date,
    };
  };

  it("un total HT sans son libellé ne prouve rien (100/B-15 exonérée, 50/05 au TTC mal lu)", async () => {
    // 100/B-15 : tranches 0 % et 19 %, « 0,000 » imprimé, rangée « TVA 0 % » libellée « exonérée »
    // — le « Total TTC » 1 749,800 passait pour le HT, prouvé FAUX.
    const b15 = planDuJeu("jeux_dirigeant_jetons.json", "100/B-15");
    const plan = b15.plan.map((t) =>
      t.ordinal === 120 && t.text === "%" ? { ...t, text: "% (exonérée)" } : t,
    );
    assert.ok(
      plan.some((t) => t.text === "% (exonérée)"),
      "la rangée TVA 0 % de 100/B-15",
    );
    const cb = await contexteAu(b15.jour);
    const ob = resoudreLaPiece(jetonsDuSudoku(plan, devise, cb), cb);
    // refusée, une pièce garde ses valeurs, au statut signalé : ce qui compte, c'est qu'aucune ne soit prouvée fausse
    const prouveFaux = (o: SortieDuSudoku, faux: string) =>
      o.champs["total_ht"]?.valeur === faux && o.champs["total_ht"]?.statut === "prouve";
    assert.ok(!prouveFaux(ob, "1749800"), JSON.stringify(ob.champs["total_ht"]));
    if (ob.issue === "prouvee") assert.equal(ob.champs["total_ht"]?.valeur, "1670000");
    // 50/05 (ticket, OCR) : le premier « 99.404 » du TTC lu « 09.404 » — la base à 7 % 12,450
    // passait pour le HT et un montant d'article 13,322 pour le TTC, prouvé FAUX.
    const t05 = planDuJeu("jeux_dirigeant_ocr.json", "50/05");
    const mute = t05.plan.map((t) =>
      t.ordinal === 61 && t.text === "99.404" ? { ...t, text: "09.404" } : t,
    );
    assert.ok(
      mute.some((t) => t.text === "09.404"),
      "le TTC de 50/05",
    );
    const c05 = await contexteAu(t05.jour);
    const o05 = resoudreLaPiece(jetonsDuSudoku(mute, devise, c05), c05);
    assert.ok(!prouveFaux(o05, "12450"), JSON.stringify(o05.champs["total_ht"]));
    assert.notEqual(o05.issue, "prouvee");
  });

  it("banc 3 : 55/60 factures prouvées justes, zéro fausse preuve, aucun ticket prouvé", () => {
    let justes = 0;
    const fausses: string[] = [];
    let tickets = 0;
    for (const [id, r] of Object.entries(releves)) {
      const v = verites.get(id)!;
      const o = jouer(planDe(r.lignes));
      if (v.type !== "facture") {
        if (o.issue === "prouvee") tickets += 1;
        continue;
      }
      if (o.issue !== "prouvee") continue;
      if (juste(v, o, true)) justes += 1;
      else fausses.push(id);
    }
    assert.deepEqual(fausses, []);
    assert.equal(tickets, 0);
    // 59 avant la règle du libellé du total HT (2 novembre 2026) : F009, F024, F031 et F032
    // n'ont aucun libellé lu sur la rangée de leur HT.
    assert.equal(justes, 55);
  });

  /**
   * La relecture de production, sans réseau : le second lecteur ne relit rien, et l'« IA » rend,
   * pour chaque boîte, `lecture` du texte juste du jeton qu'elle couvre.
   */
  const relireAvecLIa = async (
    juste: readonly PageToken[],
    fausse: readonly PageToken[],
    lecture: (texteJuste: string) => string | null,
    zonesParIa: number,
    options: {
      /** Le second lecteur ; par défaut, il ne relit rien. */
      relire?: () => Promise<null>;
      /**
       * Une photo que l'OCR a redressée : ses jetons sont dans la page redressée, décalée de tant
       * sur la photo (`versLaPhoto`, une translation en x).
       */
      decalage?: number;
    } = {},
  ) => {
    const decalage = options.decalage ?? 0;
    const plan =
      decalage === 0
        ? fausse
        : fausse.map((t) => ({ ...t, versLaPhoto: [1, 0, decalage, 0, 1, 0, 0, 0, 1] }));
    const releve = {
      tokens: plan,
      marques: [],
      pages: [{ page: 1, dataUrl: "data:image/png;base64,AA==", cote: 1600 }],
      source: "essai",
      lecteur: "paddle",
      paddleTente: true,
      tokensIn: null,
      tokensOut: null,
    } as unknown as Releve;
    const envoyees: number[] = [];
    const api = {
      async rpc<T>(_depot: string, methode: string): Promise<T> {
        if (methode === "contexteSudoku")
          return {
            ...contexte,
            mode: "designe",
            relectureDesCellules: true,
            zonesParIa,
          } as ContexteDuSudokuBranche as T;
        return undefined as T;
      },
      async contenu(): Promise<never> {
        throw new Error("hors base");
      },
    };
    const sudoku = creerLeSudoku(
      api,
      {
        pieceId: "p",
        dossierId: "d",
        packId: "k",
        recueLe: JOUR,
        dates: REGLES_DE_LECTURE_D_ESSAI.dates,
        devise,
        dossier: { matricule: null, raisonSociale: "ESSAI" },
        tiers: [],
      },
      options.relire ?? (async () => null),
      async (_image, boites) => {
        envoyees.push(boites.length);
        return {
          modele: "claude-haiku-5-5",
          // La boîte reçue est celle de la PHOTO : le jeton juste qu'elle couvre, décalage compris.
          lectures: boites.map((b) => {
            const t = juste.find(
              (j) =>
                Math.abs(j.x0 + decalage - b[0]) < 1e-9 &&
                j.y0 === b[1] &&
                Math.abs(j.x1 + decalage - b[2]) < 1e-9 &&
                j.y1 === b[3],
            );
            return { texte: t ? lecture(t.text) : null };
          }),
        };
      },
    );
    return { r: await sudoku.relireLesCellules([...plan], releve), envoyees, sudoku };
  };

  it("la facture réelle du jeu d'or : une désignation incertaine n'empêche plus de garder des montants prouvés", async () => {
    const juste = recollerLesMilliers(JEU_D_OR[0]!.tokens);
    // Le second article, 220,000 au prix comme au montant, lu 290,000 : les lignes ne font plus
    // le HT, le centre reste prouvé.
    const fausse = juste.map((t) =>
      t.ordinal === 92 || t.ordinal === 93 ? { ...t, text: "290,000" } : t,
    );
    assert.notEqual(jouer(fausse).lignes?.statut, "prouve");
    const lue = await relireAvecLIa(juste, fausse, (t) => t, 60);
    assert.equal(lue.r.issue, "retenue");
    assert.equal(jouer(lue.r.tokens).lignes?.statut, "prouve");
    assert.ok(lue.r.tokens.filter((t) => t.luPar).every((t) => t.text === "220,000"));
  });

  it("le second lecteur en panne ne prive pas la pièce du modèle de vision", async () => {
    // Revue du 10 décembre 2026 : un délai, une réponse refusée ou un lecteur occupé levait une
    // erreur qui sautait le repli par l'IA.
    const juste = recollerLesMilliers(JEU_D_OR[0]!.tokens);
    const fausse = juste.map((t) =>
      t.ordinal === 92 || t.ordinal === 93 ? { ...t, text: "290,000" } : t,
    );
    const lue = await relireAvecLIa(juste, fausse, (t) => t, 60, {
      relire: async () => {
        throw new Error("relire : délai dépassé");
      },
    });
    assert.ok(lue.envoyees.length > 0, "le modèle de vision est appelé");
    assert.equal(lue.r.issue, "retenue");
    assert.equal(jouer(lue.r.tokens).lignes?.statut, "prouve");
  });

  it("sur une photo redressée, la découpe suit la photo, pas la page redressée", async () => {
    // Revue du 10 décembre 2026 : les boîtes de l'OCR sont dans la page remise d'aplomb ; la
    // découpe se fait dans la photo reçue, par l'homographie `versLaPhoto`.
    const juste = recollerLesMilliers(JEU_D_OR[0]!.tokens);
    const fausse = juste.map((t) =>
      t.ordinal === 92 || t.ordinal === 93 ? { ...t, text: "290,000" } : t,
    );
    const lue = await relireAvecLIa(juste, fausse, (t) => t, 60, { decalage: 0.01 });
    assert.equal(lue.r.issue, "retenue", "chaque boîte reçue couvre le bon jeton de la photo");
    assert.ok(lue.r.tokens.filter((t) => t.luPar).every((t) => t.text === "220,000"));
  });

  it("une recherche arrêtée à son plafond le dit sur chaque champ qu'elle laisse sans preuve", () => {
    const plan = recollerLesMilliers(JEU_D_OR[0]!.tokens);
    const jetons = jetonsDuSudoku(plan, devise, contexte);
    const inscrire = (sortie: SortieDuSudoku) =>
      champsLusAInscrire({ pieceId: "p", packId: "k" }, contexte, sortie).champs;
    const arretee = resoudreLaPiece(jetons, contexte, (e) => resoudre({ ...e, plafond: 1 }));
    assert.equal(arretee.abstention?.genre, "hors_budget");
    const signales = inscrire(arretee).filter((c) => c.statut === "signale");
    assert.ok(signales.length > 0);
    for (const c of signales)
      assert.equal(c.avertissement, "recherche_interrompue", String(c.champ));
    // Menée au bout, la même pièce ne le dit nulle part.
    for (const c of inscrire(resoudreLaPiece(jetons, contexte)))
      assert.notEqual(c.avertissement, "recherche_interrompue", String(c.champ));
  });

  it("un total mal lu laisse la pièce non prouvée : l'IA le lit, et la pièce se prouve par le calcul", async () => {
    // La première facture du banc prouvée dont le total HT, un chiffre changé, ne prouve plus rien.
    let cas: { juste: PageToken[]; fausse: PageToken[]; total: number } | null = null;
    for (const id of Object.keys(releves).sort()) {
      if (verites.get(id)?.type !== "facture") continue;
      const juste = planDe(releves[id]!.lignes);
      const o = jouer(juste);
      if (o.issue !== "prouvee") continue;
      const ref = o.champs["total_ht"]?.refs?.[0];
      const i = ref ? juste.findIndex((t) => t.page === ref.page && t.ordinal === ref.ordinal) : -1;
      if (i < 0) continue;
      const m = /\d/u.exec(juste[i]!.text);
      if (!m) continue;
      const fausse = juste.map((u, k) =>
        k === i
          ? {
              ...u,
              text:
                u.text.slice(0, m.index) +
                String((Number(m[0]) + 1) % 10) +
                u.text.slice(m.index + 1),
            }
          : u,
      );
      const f = jouer(fausse);
      if (f.issue === "prouvee") continue;
      cas = { juste, fausse, total: i };
      break;
    }
    assert.ok(cas, "le banc porte au moins une facture de ce cas");
    const { juste, fausse, total } = cas;

    const lue = await relireAvecLIa(juste, fausse, (t) => t, 60);
    assert.equal(lue.r.issue, "retenue");
    assert.ok((lue.r.parIa ?? 0) > 0);
    assert.equal(lue.r.tokens[total]!.text, juste[total]!.text);
    assert.equal(lue.r.tokens[total]!.luPar, "claude-haiku-5-5");
    assert.equal(jouer(lue.r.tokens).issue, "prouvee", "le calcul prouve la pièce relue");

    // Prouvée par le calcul, mais sur un chiffre que le modèle a ÉCRIT : ce champ s'inscrit
    // signalé, la pièce avec lui, et le journal le dit.
    const rendue = await lue.sudoku.lire({
      tokens: lue.r.tokens,
      lecteur: "paddle",
      selection: { ...(JEU_D_OR[0]!.designation as object), document_date: null },
    } as unknown as VisionRead);
    const inscrits = lue.sudoku.champsAInscrire(rendue)!;
    const ecrit = juste[total]!;
    const duModele = inscrits.champs.filter((c) =>
      c.citations.some((r) => "page" in r && r.page === ecrit.page && r.ordinal === ecrit.ordinal),
    );
    assert.ok(duModele.length > 0);
    for (const c of duModele) assert.equal(c.statut, "signale", String(c.champ));
    assert.equal(inscrits.issue, "signalee");
    assert.equal(lue.sudoku.verdict(rendue)?.issue, "signalee");

    // Coupée : rien ne part, et la pièce reste non prouvée.
    const coupe = await relireAvecLIa(juste, fausse, (t) => t, 0);
    assert.equal(coupe.envoyees.length, 0);
    assert.notEqual(jouer(coupe.r.tokens).issue, "prouvee");
  });

  it("le second lecteur n'a rien relu : l'IA lit les cellules contredites, retenue si les lignes se prouvent", async () => {
    // Une facture du banc dont les lignes se prouvent, et UNE cellule d'article mal lue
    // (un chiffre changé) qui laisse le centre prouvé mais les lignes à vérifier : la
    // première du banc, dans l'ordre des identifiants, choisie par le moteur lui-même.
    const ht = champsDeLaGrille(contexte.grille).ht!;
    let cas: { juste: PageToken[]; fausse: PageToken[]; cellule: number } | null = null;
    for (const id of Object.keys(releves).sort()) {
      if (verites.get(id)?.type !== "facture") continue;
      const juste = planDe(releves[id]!.lignes);
      const o = jouer(juste);
      if (o.issue !== "prouvee" || etatDesLignes(o) !== "prouvees") continue;
      for (const i of cellulesContredites(
        juste,
        { ...o, lignes: { ...o.lignes!, statut: "signale" } },
        ht,
      )) {
        const t = juste[i]!;
        const m = /\d/u.exec(t.text);
        if (!m || !/\d[.,]\d{2,3}$/u.test(t.text.trim())) continue;
        const chiffre = String((Number(m[0]) + 1) % 10);
        const fausse = juste.map((u, k) =>
          k === i
            ? { ...u, text: u.text.slice(0, m.index) + chiffre + u.text.slice(m.index + 1) }
            : u,
        );
        const f = jouer(fausse);
        if (
          f.issue === "prouvee" &&
          etatDesLignes(f) !== "prouvees" &&
          valeur(f, ht) === valeur(o, ht)
        ) {
          cas = { juste, fausse, cellule: i };
          break;
        }
      }
      if (cas) break;
    }
    assert.ok(cas, "le banc porte au moins une facture de ce cas");
    const { juste, fausse, cellule } = cas;
    const essayer = (lecture: (texteJuste: string) => string | null, zonesParIa = 60) =>
      relireAvecLIa(juste, fausse, lecture, zonesParIa);

    // L'IA lit juste : retenue, et la trace reste sur le jeton.
    const lue = await essayer((t) => t);
    assert.equal(lue.r.issue, "retenue");
    assert.equal(lue.envoyees.length, 1, "un seul appel pour la page");
    const relu = lue.r.tokens[cellule]!;
    assert.equal(relu.text, juste[cellule]!.text);
    assert.equal(relu.luPar, "claude-haiku-5-5");
    assert.equal(relu.confidence, 0);

    // L'IA lit un autre faux : les lignes ne se prouvent pas, le plan d'avant est gardé.
    const autreFaux = await essayer((t) => (t === juste[cellule]!.text ? `${t}9` : t));
    assert.notEqual(autreFaux.r.issue, "retenue");
    assert.ok(!autreFaux.r.tokens.some((t) => t.luPar));

    // Réglage coupé : le modèle n'est pas appelé.
    const coupe = await essayer((t) => t, 0);
    assert.equal(coupe.envoyees.length, 0);
    assert.notEqual(coupe.r.issue, "retenue");

    // Plus de cases à lire que le plafond : rien ne part.
    const auDela = await essayer((t) => t, lue.envoyees[0]! - 1);
    assert.equal(auDela.envoyees.length, 0);
    assert.notEqual(auDela.r.issue, "retenue");
  });

  it("banc 3 : 3 000 lectures corrompues, zéro fausse preuve", () => {
    const mutations = lire("banc3_mutations.json") as Record<
      string,
      { lignes: [number, string][] }
    >;
    const fausses: string[] = [];
    for (const [mid, m] of Object.entries(mutations)) {
      const pid = mid.split("_")[0]!;
      const lignes = releves[pid]!.lignes.map((l) => ({ ...l }));
      for (const [i, t] of m.lignes) lignes[i]!.text = t;
      const o = jouer(planDe(lignes));
      if (o.issue === "prouvee" && !juste(verites.get(pid)!, o, false)) fausses.push(mid);
    }
    assert.equal(Object.keys(mutations).length, 3000);
    assert.deepEqual(fausses, []);
  });
});

/*
 * Décision du CEO (23 décembre 2026) : le moteur lit d'abord seul. S'il prouve le sens, il fait
 * foi, même contre le choix de l'import ; sinon, le sens déclaré à l'import lui sert. Un sens
 * confirmé passe avant tout.
 */
describe("le sens déclaré à l'import ne sert qu'à défaut", () => {
  const sortie = (sens: "achat" | "vente" | null): SortieDuSudoku =>
    ({ parties: sens ? { statut: "prouve", sens } : { statut: "partiel", sens: null } }) as never;
  const connus = { dossier: null, tiers: [], formes_juridiques: [], devise: "TND" } as never;
  const lecteur = (seul: "achat" | "vente" | null) => {
    const appels: (string | undefined)[] = [];
    const lire = (c: { sens?: "achat" | "vente" }) => {
      appels.push(c.sens);
      return sortie(c.sens ?? seul);
    };
    return { appels, lire: lire as never };
  };

  it("le sens prouvé par le moteur fait foi, même contre le choix de l'import", () => {
    const l = lecteur("achat");
    const s = lireAvantLeSensDeclare(l.lire, connus, "vente");
    assert.equal(s.parties?.sens, "achat");
    assert.deepEqual(l.appels, [undefined], "une seule lecture, sans le déclaré");
  });

  it("sans sens prouvé, le choix de l'import le donne", () => {
    const l = lecteur(null);
    const s = lireAvantLeSensDeclare(l.lire, connus, "vente");
    assert.equal(s.parties?.sens, "vente");
    assert.deepEqual(l.appels, [undefined, "vente"], "seul d'abord, puis avec le déclaré");
  });

  it("un sens confirmé passe avant le choix de l'import", () => {
    const l = lecteur(null);
    lireAvantLeSensDeclare(l.lire, { ...(connus as object), sens: "achat" } as never, "vente");
    assert.deepEqual(l.appels, ["achat"]);
  });

  it("sans choix à l'import, rien ne change", () => {
    const l = lecteur(null);
    assert.equal(lireAvantLeSensDeclare(l.lire, connus, undefined).parties?.sens, null);
    assert.deepEqual(l.appels, [undefined]);
  });
});
