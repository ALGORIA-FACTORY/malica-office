/**
 * Le titre imprimé en tête d'une pièce désigne la grille de son type (OCR-26, OCR-27, OCR-38).
 *
 * Les titres viennent de la base (`grille_du_titre`) ; ici, on éprouve le classeur pur sur les
 * plans fictifs NORVALINE, puis la base sur les mêmes plans.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/le-titre-designe-la-grille.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { ClientEnFile } from "../../../client-en-file.ts";
import { chargerLePlan, contexteDeLaGrille, DOSSIER_FICTIF } from "./jeu.ts";
import { planDesLignes } from "./pieces-juridiques.ts";
import {
  grilleDeLaPiece,
  grilleDuTitre,
  type TitreDeGrille,
} from "./le-titre-designe-la-grille.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

const TITRES: readonly TitreDeGrille[] = [
  { grille: "releve_bancaire", forme: "Relevé de compte" },
  { grille: "pv_ago", forme: "Procès-verbal de l'assemblée générale ordinaire" },
  { grille: "pv_age", forme: "Procès-verbal de l'assemblée générale extraordinaire" },
  { grille: "recu_quittance", forme: "Quittance" },
];

describe("le titre imprimé désigne la grille", () => {
  it("un relevé de compte", () => {
    assert.equal(grilleDuTitre(chargerLePlan("releve-debits"), TITRES), "releve_bancaire");
  });
  it("un procès-verbal d'assemblée ordinaire, titre en capitales et apostrophe droite", () => {
    assert.equal(grilleDuTitre(chargerLePlan("pv-ago"), TITRES), "pv_ago");
  });
  it("une quittance", () => {
    assert.equal(grilleDuTitre(chargerLePlan("quittance-retenue"), TITRES), "recu_quittance");
  });
  it("une pièce sans titre connu ne désigne rien", () => {
    const plan = chargerLePlan("pv-ago").filter((t) => t.ordinal > 120);
    assert.equal(grilleDuTitre(plan, TITRES), null);
  });
  it("le mot cité dans le corps d'une pièce n'est pas son titre", () => {
    const corps = [
      { page: 1, ordinal: 0, text: "FACTURE", x0: 0.1, y0: 0.05, x1: 0.2, y1: 0.07 },
      { page: 1, ordinal: 1, text: "Règlement", x0: 0.1, y0: 0.3, x1: 0.2, y1: 0.32 },
      { page: 1, ordinal: 2, text: "par", x0: 0.21, y0: 0.3, x1: 0.24, y1: 0.32 },
      { page: 1, ordinal: 3, text: "quittance", x0: 0.25, y0: 0.3, x1: 0.3, y1: 0.32 },
    ];
    assert.equal(grilleDuTitre(corps, TITRES), null);
  });
  it("deux grilles à la fois : aucune (le moteur ne choisit pas)", () => {
    const deux = [
      ...chargerLePlan("releve-debits"),
      { page: 1, ordinal: 9000, text: "Quittance", x0: 0.1, y0: 0.9, x1: 0.2, y1: 0.92 },
    ];
    assert.equal(grilleDuTitre(deux, TITRES), null);
  });
});

/** Une ligne de mots à la hauteur `h`, à partir de `x`, chaque mot à un blanc de l'autre. */
const ligne = (texte: string, y: number, h: number, x = 0.05, depart = 0) =>
  texte.split(" ").map((text, i) => ({
    page: 1,
    ordinal: depart + i,
    text,
    x0: x + i * 0.08,
    y0: y,
    x1: x + i * 0.08 + 0.07,
    y1: y + h,
  }));

const REGLES = { ecart: 2.5, tolerance: 0.1 };
const AVEC_FACTURE: readonly TitreDeGrille[] = [
  ...TITRES,
  { grille: "facture", forme: "Facture" },
  { grille: "avoir", forme: "Avoir" },
  { grille: "avoir", forme: "Facture d'avoir" },
  { grille: "bulletin_paie", forme: "Bulletin de paie" },
  { grille: "bon_livraison", forme: "Bon de livraison" },
  { grille: "bail_commercial", forme: "Contrat de bail" },
];

describe("le titre en tête d'un bloc (audit OCR du 8 décembre 2026, E-05 à E-07)", () => {
  it("un titre imprimé à droite de la raison sociale (bulletin 140)", () => {
    const plan = [
      ...ligne("ALGORIA FACTORY SARL", 0.04, 0.014),
      ...ligne("BULLETIN DE PAIE", 0.04, 0.014, 0.7, 10),
    ];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), "bulletin_paie");
    // sans réglage, la règle stricte d'origine ne le voyait pas
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE), null);
  });
  it("la forme la plus longue l'emporte : « FACTURE D'AVOIR » est un avoir", () => {
    assert.equal(
      grilleDuTitre(ligne("FACTURE D'AVOIR", 0.07, 0.016), AVEC_FACTURE, REGLES),
      "avoir",
    );
  });
  it("une étiquette du corps suivie d'un deux-points n'est pas un titre (quittance 133)", () => {
    const plan = [
      ...ligne("QUITTANCE DE LOYER N° Q-2026-10-76", 0.1, 0.016),
      ...ligne("Contrat de bail : BAIL-VZ-2026-013", 0.15, 0.016, 0.05, 20),
    ];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), "recu_quittance");
  });
  it("le titre imprimé le plus grand l'emporte sur une forme citée en petit dans le corps", () => {
    const plan = [
      ...ligne("FACTURE N° 2026/0187", 0.08, 0.02),
      ...ligne("Bon de livraison N° BL-45", 0.3, 0.012, 0.05, 20),
    ];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), "facture");
  });
  it("les blancs que l'OCR perd ne cachent pas le titre (« BONDELIVRAISON »)", () => {
    assert.equal(
      grilleDuTitre(ligne("BONDELIVRAISON", 0.09, 0.016), AVEC_FACTURE, REGLES),
      "bon_livraison",
    );
    // une forme finit sur une fin de mot : « Avoir » ne se lit pas dans « Avoirs »
    assert.equal(grilleDuTitre(ligne("Avoirs clients", 0.09, 0.016), AVEC_FACTURE, REGLES), null);
  });
  it("un titre qui nomme deux types n'en désigne aucun (« Bon de Livraison/Facture », ALGORIA 001)", () => {
    assert.equal(
      grilleDuTitre(ligne("Bon de Livraison/Facture N° FAC-26", 0.15, 0.017), AVEC_FACTURE, REGLES),
      null,
    );
  });
  it("deux grilles aussi grandes : aucune", () => {
    const plan = [...ligne("AVOIR", 0.08, 0.02), ...ligne("BON DE LIVRAISON", 0.2, 0.02, 0.05, 10)];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), null);
  });
});

describe("un titre qui passe à la ligne (limite du 9 décembre 2026)", () => {
  it("« PROCÈS-VERBAL DE L'ASSEMBLÉE / GÉNÉRALE EXTRAORDINAIRE » est un PV d'AGE", () => {
    const plan = [
      ...ligne("PROCÈS-VERBAL DE L'ASSEMBLÉE", 0.05, 0.03),
      ...ligne("GÉNÉRALE EXTRAORDINAIRE", 0.085, 0.03, 0.05, 10),
      ...ligne("La société NORVALINE SARL", 0.2, 0.015, 0.05, 20),
    ];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), "pv_age");
  });
  it("« FACTURE / D'AVOIR » sur deux lignes est un avoir", () => {
    const plan = [...ligne("FACTURE", 0.05, 0.03), ...ligne("D'AVOIR", 0.085, 0.03, 0.05, 5)];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), "avoir");
  });
  it("la ligne suivante qui ne continue aucun titre ne change rien", () => {
    const plan = [...ligne("FACTURE", 0.05, 0.03), ...ligne("N° 2026-045", 0.085, 0.03, 0.05, 5)];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), "facture");
  });
  it("une ligne imprimée plus petite dessous ne continue pas le titre", () => {
    const plan = [
      ...ligne("PROCÈS-VERBAL DE L'ASSEMBLÉE", 0.05, 0.03),
      ...ligne("GÉNÉRALE EXTRAORDINAIRE", 0.085, 0.012, 0.05, 10),
    ];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), null);
  });
  it("un titre arabe sur deux lignes se lit de droite à gauche, puis à la ligne", () => {
    const rtl = (texte: string, y: number, depart: number) =>
      texte.split(" ").map((text, i) => ({
        page: 1,
        ordinal: depart + i,
        text,
        x0: 0.85 - i * 0.12,
        y0: y,
        x1: 0.95 - i * 0.12,
        y1: y + 0.03,
      }));
    const plan = [...rtl("محضر الجلسة العامة", 0.05, 0), ...rtl("الخارقة للعادة", 0.085, 10)];
    const titres = [
      ...AVEC_FACTURE,
      { grille: "pv_age", forme: "محضر الجلسة العامة الخارقة للعادة" },
      { grille: "pv_ago", forme: "محضر الجلسة العامة العادية" },
    ];
    assert.equal(grilleDuTitre(plan, titres, REGLES), "pv_age");
  });
  it("une ligne éloignée de plus d'une hauteur ne continue pas le titre", () => {
    const plan = [
      ...ligne("PROCÈS-VERBAL DE L'ASSEMBLÉE", 0.05, 0.03),
      ...ligne("GÉNÉRALE EXTRAORDINAIRE", 0.2, 0.03, 0.05, 10),
    ];
    assert.equal(grilleDuTitre(plan, AVEC_FACTURE, REGLES), null);
  });
});

describe("un titre arabe et le type déclaré (pilote du 8 décembre 2026)", () => {
  const ARABE: readonly TitreDeGrille[] = [
    ...AVEC_FACTURE,
    { grille: "extrait_rne", forme: "مضمون من السجل الوطني للمؤسسات" },
  ];
  it("un titre arabe d'un mot par jeton se lit de droite à gauche", () => {
    // la couche de texte d'un PDF : le premier mot à DROITE
    const plan = "مضمون من السجل الوطني للمؤسسات".split(" ").map((text, i) => ({
      page: 1,
      ordinal: i,
      text,
      x0: 0.82 - i * 0.08,
      y0: 0.05,
      x1: 0.89 - i * 0.08,
      y1: 0.07,
    }));
    assert.equal(grilleDuTitre(plan, ARABE, REGLES), "extrait_rne");
  });

  const TYPES = [
    { grille: "facture", type: "facture_achat" },
    { grille: "facture_electronique", type: "facture_achat" },
    { grille: "statuts", type: "statuts" },
    { grille: "contrat_commercial", type: "contrat" },
    { grille: "contrat_cdi", type: "contrat" },
  ];
  const reperes = { titresDeGrille: AVEC_FACTURE, reglesDuTitre: REGLES, grillesDesTypes: TYPES };
  const sansTitre = ligne("ATLAS VERGER CONSEIL", 0.05, 0.02);
  it("sans titre ni déclaration : aucune grille, jamais la facture par défaut", () => {
    assert.equal(grilleDeLaPiece(sansTitre, reperes, null, "facture"), null);
  });
  it("sans titre, le type déclaré que lit une seule grille la désigne", () => {
    assert.equal(grilleDeLaPiece(sansTitre, reperes, "statuts", "facture"), "statuts");
  });
  it("une facture déclarée garde la grille facture", () => {
    assert.equal(grilleDeLaPiece(sansTitre, reperes, "facture_achat", "facture"), "facture");
  });
  it("un type que lisent plusieurs grilles ne désigne rien : le moteur ne choisit pas", () => {
    assert.equal(grilleDeLaPiece(sansTitre, reperes, "contrat", "facture"), null);
  });
  it("le titre imprimé l'emporte sur la déclaration", () => {
    const plan = ligne("RELEVÉ DE COMPTE", 0.05, 0.02);
    assert.equal(grilleDeLaPiece(plan, reperes, "statuts", "facture"), "releve_bancaire");
  });
});

describe("les titres de la base", { skip: !BASE }, () => {
  let pool: pg.Pool;
  before(() => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
  });
  after(async () => {
    await pool.end();
  });
  it("sont lus avec le contexte de la grille", async () => {
    const { contexte } = await contexteDeLaGrille(pool, "facture");
    assert.ok(
      (contexte.titresDeGrille ?? []).some((t) => t.grille === "pv_ago"),
      "le contexte porte les titres des grilles hors facture",
    );
    assert.equal(grilleDuTitre(chargerLePlan("pv-ago"), contexte.titresDeGrille ?? []), "pv_ago");
  });
  it("une phrase du pied d'une facture n'est pas le titre d'un certificat (dirigeant 100/B-02)", async () => {
    const { contexte } = await contexteDeLaGrille(pool, "facture");
    const phrase = "Certificat de retenue a établir au nom du cabinet avant le 28 du mois"
      .split(" ")
      .map((text, i) => ({
        page: 1,
        ordinal: i,
        text,
        x0: 0.05 + i * 0.05,
        y0: 0.8,
        x1: 0.09 + i * 0.05,
        y1: 0.82,
      }));
    const plan = [
      { page: 1, ordinal: 100, text: "FACTURE", x0: 0.1, y0: 0.05, x1: 0.2, y1: 0.07 },
      ...phrase,
    ];
    // Le titre de la facture concourt : la pièce reste une facture, rien d'autre n'est désigné.
    assert.equal(
      grilleDuTitre(plan, contexte.titresDeGrille ?? [], contexte.reglesDuTitre ?? null),
      "facture",
    );
  });
  it("chaque titre de la base, imprimé seul en tête, désigne sa grille et nulle autre", async () => {
    const { contexte } = await contexteDeLaGrille(pool, "facture");
    const titres = contexte.titresDeGrille ?? [];
    const regles = contexte.reglesDuTitre ?? null;
    for (const t of titres) {
      const arabe = /\p{Script=Arabic}/u.test(t.forme);
      const mots = t.forme.split(" ");
      const plan = mots.map((text, i) => {
        const k = arabe ? mots.length - 1 - i : i;
        return {
          page: 1,
          ordinal: i,
          text,
          x0: 0.05 + k * 0.08,
          y0: 0.05,
          x1: 0.12 + k * 0.08,
          y1: 0.08,
        };
      });
      assert.equal(grilleDuTitre(plan, titres, regles), t.grille, `« ${t.forme} »`);
    }
  });
  it("chaque titre désigne sa seule grille, et une grille qui existe", async () => {
    const { contexte } = await contexteDeLaGrille(pool, "facture");
    const titres = contexte.titresDeGrille ?? [];
    const { rows } = await pool.query<{ code: string }>("select distinct code from ref.grilles");
    const grilles = new Set(rows.map((r) => r.code));
    for (const t of titres) {
      assert.ok(grilles.has(t.grille), `« ${t.forme} » désigne une grille absente : ${t.grille}`);
      // Le titre seul, en capitales, sur la première ligne : une forme qui en commencerait une
      // autre d'une AUTRE grille, de même longueur, la rendrait muette (deux grilles désignées =
      // aucune) ; la plus longue l'emporte (« Facture d'avoir » sur « Facture »). Un titre arabe
      // se pose de droite à gauche, comme la page l'imprime : son premier mot à droite.
      const rtl = /\p{Script=Arabic}/u.test(t.forme);
      const plan = t.forme
        .toUpperCase()
        .split(" ")
        .map((text, i) => ({
          page: 1,
          ordinal: i,
          text,
          x0: rtl ? 0.82 - i * 0.1 : 0.1 + i * 0.1,
          y0: 0.05,
          x1: rtl ? 0.9 - i * 0.1 : 0.18 + i * 0.1,
          y1: 0.07,
        }));
      assert.equal(
        grilleDuTitre(plan, titres, contexte.reglesDuTitre ?? null),
        t.grille,
        `« ${t.forme} »`,
      );
    }
  });
  it("un procès-verbal sur deux lignes garde son type, « Feuille de présence » dans le corps", async () => {
    const { contexte } = await contexteDeLaGrille(pool, "facture");
    const designe = (premiere: string, seconde: string, tailles: readonly [number, number]) =>
      grilleDuTitre(
        planDesLignes([
          { texte: DOSSIER_FICTIF.raisonSociale, taille: 1.4 },
          { texte: premiere, taille: tailles[0] },
          { texte: seconde, taille: tailles[1] },
          { texte: "L'an deux mille vingt-six, les associés se sont réunis au siège social." },
          { texte: "Feuille de présence", taille: 1.2 },
          { texte: "Première résolution", taille: 1.2 },
        ]),
        contexte.titresDeGrille ?? [],
        contexte.reglesDuTitre ?? null,
      );
    for (const [premiere, seconde, attendu] of [
      ["PROCÈS-VERBAL", "ASSEMBLÉE GÉNÉRALE ORDINAIRE", "pv_ago"],
      ["PROCÈS-VERBAL DE RÉUNION", "DE L'ASSEMBLÉE GÉNÉRALE EXTRAORDINAIRE", "pv_age"],
      [
        "PROCÈS-VERBAL DES DÉLIBÉRATIONS",
        "DU CONSEIL D'ADMINISTRATION",
        "pv_conseil_administration",
      ],
      // un titre qu'aucune forme ne nomme : l'intertitre plus petit ne prend pas sa place
      ["PROCÈS-VERBAL DE L'ASSEMBLÉE", "GÉNÉRALE MIXTE", null],
    ] as const) {
      assert.equal(designe(premiere, seconde, [1.8, 1.8]), attendu, `${premiere} / ${seconde}`);
      assert.equal(designe(premiere, seconde, [1.8, 1.4]), attendu, `${premiere} / plus petit`);
    }
    // seule, une feuille de présence reste une feuille de présence
    assert.equal(designe("FEUILLE DE PRÉSENCE", "DU 25 JUIN 2026", [1.8, 1.4]), "feuille_presence");
  });
});
