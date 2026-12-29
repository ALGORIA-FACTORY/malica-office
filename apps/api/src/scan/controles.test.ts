/**
 * 3B-4 et 3B-5 — Les contrôles, et le verdict qu'ils motivent.
 *
 * Chaque contrôle rend un STATUT MOTIVÉ, jamais un booléen : ce qu'il a vu,
 * ce qu'il en conclut, les preuves. Le verdict de la pièce est le plus grave
 * des statuts, et porte la liste des contrôles qui l'ont décidé. Un verdict
 * sans justification est un bug : un test le refuse.
 *
 *   node --experimental-strip-types --test src/scan/controles.test.ts
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { D } from "@malica/socle/domain/decimal";

import {
  cleDeDoublon,
  controlerPiece,
  rendreVerdict,
  type ArticleAControler,
  type ContexteControle,
  type PieceAControler,
} from "./controles.ts";
import { normaliserMontants } from "./normaliser-montants.ts";
import { deviseDEssai } from "./devise-d-essai.ts";
import {
  BIENS_IMMOBILISABLES_D_ESSAI,
  MOTS_DE_SERVICE_D_ESSAI,
  EXCLUSIONS_DE_DEDUCTION_D_ESSAI,
  DEVISE_D_ESSAI,
  DEVISES_D_ESSAI,
  REGLAGES_D_ESSAI,
  REGLES_DE_LECTURE_D_ESSAI,
  TITRES_D_ESSAI,
} from "./referentiel-d-essai.ts";
import { reglageDImmobilisation } from "./reglages-comptables.ts";

/** Un libellé d'essai, le même dans les trois langues. */
const troisFois = (l: string) => ({ fr: l, en: l, ar: l });

/** La clé de doublon, avec la forme du matricule du pack d'essai. */
const cleDe = (p: Parameters<typeof cleDeDoublon>[0]) =>
  cleDeDoublon(p, REGLES_DE_LECTURE_D_ESSAI.matricule);

/** Des articles lus par leur seule désignation : aucun montant. */
const articles = (...designations: string[]): ArticleAControler[] =>
  designations.map((designation) => ({
    designation,
    quantite: null,
    prixUnitaireHt: null,
    totalHt: null,
    prixUnitaireTtc: null,
    tauxDeTva: null,
  }));

const P = { ...deviseDEssai(3), toleranceMineure: 1 };
const montantsJustes = normaliserMontants(
  {
    bases: [{ ht: "1 234,560", taux: "0.19" }],
    tva: "234,566",
    autres: ["1,000"],
    ttc: "1 470,126",
  },
  P,
);

/** La même facture, ses montants nommés à leur chemin de citation, comme `analyse.ts` les passe. */
const citee = normaliserMontants(
  {
    bases: [{ ht: "1 234,560", taux: "0.19" }],
    tva: "234,566",
    autres: ["1,000"],
    ttc: "1 470,126",
    chemins: {
      ht0: "lines[0].base_ht",
      tva: "totals.vat",
      autre0: "other_charges[0].amount",
      ttc: "totals.ttc",
    },
  },
  P,
);

/** Une facture d'achat irréprochable, adressée à ALGORIA FACTORY. */
function facture(modif: Partial<PieceAControler> = {}): PieceAControler {
  return {
    documentKind: "facture_achat",
    titre: "FACTURE",
    emetteur: { nom: "FOURNISSEUR SA", identifiantFiscal: "1234567B/B/M/000" },
    destinataire: { nom: "ALGORIA FACTORY SARL", identifiantFiscal: "1856324K/A/M/000" },
    numero: "F-2026-0042",
    date: "2026-09-10",
    montants: montantsJustes,
    confianceParChamp: { total_ttc: 0.95, numero: 0.9, date: 0.92 },
    reception: { doublonDe: null, recueLe: "2026-09-15" },
    ...modif,
  };
}

/** Le paramétrage — ici fixé par le test ; dans la vraie vie, lu en base, daté. */
const CONTEXTE: ContexteControle = {
  tenant: { nom: "ALGORIA FACTORY SARL", identifiantFiscal: "1856324K/A/M/000" },
  formatDuMatricule: REGLES_DE_LECTURE_D_ESSAI.matricule,
  typesDocument: [
    { code: "facture_achat", porteEcriture: true },
    { code: "facture_vente", porteEcriture: true },
    { code: "bon_livraison", porteEcriture: false },
  ],
  titres: TITRES_D_ESSAI,
  biensImmobilisables: BIENS_IMMOBILISABLES_D_ESSAI,
  motsDeService: MOTS_DE_SERVICE_D_ESSAI,
  exclusionsDeDeduction: EXCLUSIONS_DE_DEDUCTION_D_ESSAI,
  // Sans réglage d'immobilisation : tout bien reconnu est à trancher. Le seuil
  // du cabinet s'éprouve plus bas.
  immobilisation: null,
  avoirs: null,
  mentionsObligatoires: [
    { code: "IDENT_FISCAL_EMETTEUR", libelle: troisFois("Identifiant fiscal de l'émetteur") },
    { code: "IDENT_FISCAL_CLIENT", libelle: troisFois("Identifiant fiscal du client") },
    { code: "DATE_FACTURE", libelle: troisFois("Date de la facture") },
    { code: "NUMERO_SEQUENTIEL", libelle: troisFois("Numéro séquentiel") },
    { code: "TOTAL_TTC", libelle: troisFois("Total TTC") },
    { code: "DESIGNATION", libelle: troisFois("Désignation") },
  ],
  seuilConfianceReserve: 0.7,
  seuilConfianceBloquant: 0.4,
  // Soixante jours, comme le pack tunisien : au-delà, l'écart entre la date de
  // la pièce et celle de sa réception est signalé.
  ecartDateJours: 60,
  ecartDateMaxJours: 366,
  doublonProbable: null,
  deviseDuDossier: DEVISE_D_ESSAI,
  // Les cours de change s'éprouvent à part (`le-cours-de-change.test.ts`).
  change: null,
};

const statut = (p: PieceAControler, code: string, ctx = CONTEXTE) =>
  controlerPiece(p, ctx).find((c) => c.code === code)!;

describe("chaque contrôle rend un statut motivé, jamais un booléen", () => {
  it("les huit contrôles, tous présents, tous motivés", () => {
    /*
     * La liste est écrite en entier, exprès : un contrôle qui disparaîtrait
     * d'un refactoring ne se verrait nulle part ailleurs, et le produit
     * continuerait à rendre des verdicts — avec un garde en moins.
     *
     * `sens_de_la_piece` est le huitième, ajouté le 5 octobre 2026.
     */
    const cs = controlerPiece(facture(), CONTEXTE);
    assert.deepEqual(
      cs.map((c) => c.code).sort(),
      [
        "coherence_arithmetique",
        "coherence_dates",
        "confiance_lecture",
        "destinataire",
        "doublon",
        "mentions_obligatoires",
        "nature_piece",
        "sens_de_la_piece",
      ].sort(),
    );
    for (const c of cs) {
      assert.equal(typeof c.statut, "string");
      assert.ok(c.motif.trim().length > 10, `${c.code} : motif vide`);
    }
  });
});

describe("cohérence arithmétique", () => {
  it("tranchée : conforme, et le motif dit comment", () => {
    const c = statut(facture(), "coherence_arithmetique");
    assert.equal(c.statut, "conforme");
    assert.match(c.motif, /vérifi/);
  });
  it("une valeur déduite, non lue : réserve, qui nomme le champ et la formule", () => {
    const deduite = normaliserMontants(
      {
        bases: [{ ht: "1 234,560", taux: "0.19" }],
        tva: "Z34,566",
        autres: ["1,000"],
        ttc: "1 470,126",
      },
      P,
    );
    const c = statut(facture({ montants: deduite }), "coherence_arithmetique");
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /totals\.vat = 234\.566/);
    assert.match(c.motif, /TTC − HT/);
  });
  it("la facture ne tient pas : anomalie", () => {
    const faux = normaliserMontants(
      { bases: [{ ht: "1 234,560", taux: "0.19" }], ttc: "1 500,000" },
      P,
    );
    assert.equal(statut(facture({ montants: faux }), "coherence_arithmetique").statut, "anomalie");
  });
  it("montants ambigus : anomalie — aucun chiffre ne sera inventé", () => {
    const ambigu = normaliserMontants(
      { bases: [{ ht: "1000000", taux: "0.19" }], ttc: "1190000" },
      P,
    );
    const c = statut(facture({ montants: ambigu }), "coherence_arithmetique");
    assert.equal(c.statut, "anomalie");
    assert.match(c.motif, /saisi|échelle/);
  });

  it("le total imprimé n'a pas pu être lu : réserve, et le motif le nomme", () => {
    /*
     * 13 octobre 2026. « 4 135,183 », imprimé en blanc sur bande noire, est
     * reconnu « + 135,183 » : illisible. La facture se vérifie encore par sa
     * TVA, et les montants sont retenus — mais l'écart doit SE VOIR.
     *
     * Conforme serait un repli implicite : la pièce passerait, et personne ne
     * saurait qu'un montant imprimé a été laissé de côté. Une réserve
     * comptabilise et signale ; c'est exactement ce qu'il faut ici.
     */
    const sansTotal = normaliserMontants(
      {
        bases: [{ ht: "1 234,560", taux: "0.19" }],
        tva: "234,566",
        autres: [{ brut: "1,000", attendu: 1_000 }],
        ttc: "+ 470,126",
      },
      P,
    );
    assert.equal(sansTotal.montants.bases[0]!.ht, 1_234_560, sansTotal.raison);
    const c = statut(facture({ montants: sansTotal }), "coherence_arithmetique");
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /\+ 470,126/);
  });
  it("un droit taxable dans la base de la TVA, comme le référentiel le dit : conforme", () => {
    // Jeu synthétique, cas 005 : HT 5 100,959, FODEC 51,010, TVA 19 % de
    // 5 151,969, timbre 1,000.
    const n = normaliserMontants(
      {
        bases: [{ ht: "5 100,959", taux: "0.19" }],
        tva: "978,874",
        autres: [{ brut: "51,010", taxable: true }, "1,000"],
        ttc: "6 131,843",
      },
      P,
    );
    assert.equal(statut(facture({ montants: n }), "coherence_arithmetique").statut, "conforme");
  });

  it("un droit taxable laissé hors de la base de la TVA : réserve, qui nomme le droit", () => {
    // La pièce tient ainsi, et ne se réécrit pas ; mais le référentiel dit le
    // contraire (`ref.fiscal_charges.taxable`) : le cabinet doit le voir.
    const n = normaliserMontants(
      {
        bases: [{ ht: "7 620,000", taux: "0.19" }],
        tva: "1 447,800",
        autres: [{ brut: "71,200", taxable: true }, "1,000"],
        ttc: "9 140,000",
        chemins: { autre0: "other_charges[0].amount" },
      },
      P,
    );
    const c = statut(facture({ montants: n }), "coherence_arithmetique");
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /other_charges\[0\]\.amount/);
    assert.deepEqual(c.preuves["droitsHorsAssiette"], ["other_charges[0].amount"]);
  });

  it("deux raisons de réserve : les deux se disent, aucune ne tait l'autre", () => {
    // Le témoin « le HT imprimé comprend un droit non fixé » : décidé par la
    // convention, ET le FODEC laissé hors de la base de la TVA.
    const n = normaliserMontants(
      {
        bases: [{ ht: "101,000", taux: "0.19" }],
        tva: "19,000",
        autres: [{ brut: "1,000", taxable: true }],
        ttc: "120,000",
      },
      P,
    );
    const c = statut(facture({ montants: n }), "coherence_arithmetique");
    assert.equal(c.statut, "reserve");
    assert.equal(c.preuves["parConvention"], true);
    assert.deepEqual(c.preuves["droitsHorsAssiette"], ["autre0"]);
    assert.match(c.motif, /convention/);
    assert.match(c.motif, /base de la TVA/);
  });
});

describe("mentions obligatoires", () => {
  it("toutes là : conforme ; celles qu'on ne sait pas observer ne comptent pas contre", () => {
    const c = statut(facture(), "mentions_obligatoires");
    assert.equal(c.statut, "conforme");
    assert.deepEqual(c.preuves["non_observables"], ["DESIGNATION"]);
  });
  it("identifiant de l'émetteur absent : réserve, nommée", () => {
    const c = statut(
      facture({ emetteur: { nom: "FOURNISSEUR SA", identifiantFiscal: null } }),
      "mentions_obligatoires",
    );
    assert.equal(c.statut, "reserve");
    assert.deepEqual(c.preuves["manquantes"], ["IDENT_FISCAL_EMETTEUR"]);
  });

  /**
   * ============== UN MONTANT INCOHÉRENT N'EST PAS UN MONTANT ABSENT
   *
   * Relevé le 5 octobre 2026 sur la facture de loyer du 4. Elle imprimait très
   * lisiblement sa base, sa TVA et son total — et le produit a répondu :
   *
   *   « Mentions obligatoires absentes ou illisibles : Date de la facture,
   *     Base imposable hors taxes, Montant de la TVA, Total toutes taxes
   *     comprises. »
   *
   * Trois de ces quatre reproches étaient faux. La cause est en amont : quand
   * la normalisation conclut `incoherent`, `vide()` met tous les montants à
   * `null`, et ce contrôle lisait la SORTIE de la normalisation au lieu de ce
   * que la pièce porte.
   *
   * C'est la pire espèce de message : vérifiable, et faux. La personne regarde
   * un total imprimé en gras et lit qu'il est absent — après quoi elle ne croit
   * plus aucun message du produit, y compris les justes.
   */
  it("une mention imprimée reste présente, même quand la facture ne tient pas", () => {
    const incoherent = normaliserMontants(
      // Les valeurs exactes sorties en production : les montants coupés par
      // l'espace des milliers réduits à leur premier jeton.
      { bases: [{ ht: "3", taux: "0.19" }], tva: "573,800", ttc: "3" },
      P,
    );
    const c = statut(facture({ montants: incoherent }), "mentions_obligatoires");
    assert.deepEqual(
      c.preuves["manquantes"],
      [],
      "la pièce imprime son total : il n'est pas « absent ou illisible »",
    );
    assert.equal(c.statut, "conforme");
  });

  /*
   * Recette du 11 novembre 2026 : une facture à deux taux imprime une TVA par
   * taux et aucun total de TVA. Le contrôle ne regardait que le total, et
   * posait « Mentions obligatoires absentes : Montant de la TVA ».
   */
  const avecMontantTva: ContexteControle = {
    ...CONTEXTE,
    mentionsObligatoires: [
      ...CONTEXTE.mentionsObligatoires,
      { code: "MONTANT_TVA", libelle: troisFois("Montant de la TVA") },
    ],
  };
  const sansTotal = normaliserMontants(
    { bases: [{ ht: "1 000,000", taux: "0.19" }], ttc: "1 190,000" },
    P,
  );

  it("une TVA imprimée par taux, sans total : « Montant de la TVA » est là", () => {
    const c = statut(
      facture({ montants: sansTotal, tvaImprimeeParTaux: ["190,000"] }),
      "mentions_obligatoires",
      avecMontantTva,
    );
    assert.deepEqual(c.preuves["manquantes"], []);
    assert.equal(c.statut, "conforme");
  });

  it("une TVA par taux dont l'une ne se lit pas, sans total : la mention manque", () => {
    for (const tvaImprimeeParTaux of [["190,000", null], ["190,000", " "], []]) {
      const c = statut(
        facture({ montants: sansTotal, tvaImprimeeParTaux }),
        "mentions_obligatoires",
        avecMontantTva,
      );
      assert.deepEqual(
        c.preuves["manquantes"],
        ["MONTANT_TVA"],
        JSON.stringify(tvaImprimeeParTaux),
      );
    }
  });

  it("et une mention vraiment absente le reste", () => {
    // La correction ne doit pas rendre ce contrôle complaisant : un TTC que la
    // pièce ne porte pas manque toujours.
    const sansTtc = normaliserMontants({ bases: [{ ht: "1 000,000", taux: "0.19" }] }, P);
    const c = statut(facture({ montants: sansTtc }), "mentions_obligatoires");
    assert.deepEqual(c.preuves["manquantes"], ["TOTAL_TTC"]);
    assert.equal(c.statut, "reserve");
  });
});

describe("nature de la pièce", () => {
  it("une facture : conforme", () => {
    assert.equal(statut(facture(), "nature_piece").statut, "conforme");
  });
  it("une proforma n'est pas une facture : rejet — même parfaitement lue", () => {
    const c = statut(facture({ titre: "FACTURE PROFORMA" }), "nature_piece");
    assert.equal(c.statut, "rejet");
    assert.match(c.motif, /proforma/i);
  });
  it("un devis, un bon de livraison : rejet", () => {
    assert.equal(statut(facture({ titre: "DEVIS N° 12" }), "nature_piece").statut, "rejet");
    assert.equal(
      statut(facture({ documentKind: "bon_livraison" }), "nature_piece").statut,
      "rejet",
    );
  });
  it("nature inconnue : réserve", () => {
    assert.equal(statut(facture({ documentKind: null }), "nature_piece").statut, "reserve");
  });
  /*
   * UN TITRE DOUBLE EST UNE FACTURE (OCR-16, pilote du 27 novembre 2026). Un magasin imprime
   * « Bon de Livraison/Facture » : la pièce porte son numéro, ses montants, sa TVA et son timbre,
   * elle EST une facture d'achat — et se rejetait sur le seul mot « livraison ». Le motif du bon
   * de livraison (`ref.titres_de_piece`) ne retient plus un titre qui se dit aussi facture ;
   * un bon de livraison seul, lui, reste rejeté, comme une proforma ou un avoir d'un titre double.
   */
  it("un titre double « Bon de Livraison/Facture » est une facture : pas de rejet", () => {
    for (const titre of [
      "Bon de Livraison/Facture",
      "BON DE LIVRAISON / FACTURE",
      "Bon de livraison - Facture n° FAC-26M12LIV-266322",
      "Facture / Bon de livraison",
      "FACTURE ET BON DE LIVRAISON",
    ]) {
      const c = statut(facture({ titre }), "nature_piece");
      assert.equal(c.statut, "conforme", `${titre} : ${c.motif}`);
    }
  });
  it("un bon de livraison seul reste rejeté, même à côté d'un mot qui ne dit pas « facture »", () => {
    for (const titre of [
      "Bon de Livraison",
      "BON DE LIVRAISON N° 12",
      "Bon de livraison facturable",
    ]) {
      assert.equal(statut(facture({ titre }), "nature_piece").statut, "rejet", titre);
    }
  });
  it("le refus cite la ligne du titre, pas tout le haut de la page", () => {
    const c = statut(
      facture({
        titre:
          "SOCIÉTÉ ALPHA SARL\n12 rue des Oliviers, Tunis\nBON DE\nLIVRAISON N° 12\nClient : BÊTA",
      }),
      "nature_piece",
    );
    assert.equal(c.statut, "rejet");
    assert.match(c.motif, /« BON DE LIVRAISON N° 12 »/);
    assert.equal(c.preuves["titre"], "BON DE LIVRAISON N° 12");
  });
  it("un titre double ne lève aucun autre refus : proforma, devis, avoir restent ce qu'ils sont", () => {
    assert.equal(
      statut(facture({ titre: "Bon de Livraison/Facture proforma" }), "nature_piece").statut,
      "rejet",
    );
    assert.equal(
      statut(facture({ titre: "Bon de livraison/Facture d'avoir" }), "nature_piece").statut,
      "rejet",
    );
    const avoir = statut(
      facture({
        titre: "Bon de Livraison/Facture",
        textePage: "Bon de Livraison/Facture Fournisseur SA Avoir n° AV-2026-12 Total TTC",
      }),
      "nature_piece",
    );
    assert.equal(avoir.statut, "anomalie", avoir.motif);
    assert.equal(avoir.preuves["documentType"], "avoir");
  });
  it("un titre qu'on n'a pas pu lire ne fait pas une facture : anomalie, jamais un achat", () => {
    // Le haut de l'avoir arabe du jeu synthétique (cas 047), tel que la couche
    // de texte de Chromium le relève : des glyphes sans correspondance Unicode.
    const c = statut(facture({ titre: "ﺎ\u0000 \u0000 ﻨ راعشإ\u0000" }), "nature_piece");
    assert.equal(c.statut, "anomalie");
    assert.match(c.motif, /facture ou (un )?avoir/);
  });
  it("un titre reconnu l'emporte, même à côté d'un texte perdu", () => {
    assert.equal(
      statut(facture({ titre: "FACTURE PROFORMA \u0000ﺢ" }), "nature_piece").statut,
      "rejet",
    );
  });
  /*
   * UN AVOIR NE SE LIT PAS EN ACHAT PARCE QUE SON TITRE EST AILLEURS (audit du 1er décembre 2026,
   * OCR-23). Le titre se cherchait dans la bande du haut de la première page : un avoir titré
   * plus bas, ou dont le haut n'a pas été relevé, se jugeait « facture » aux montants positifs,
   * et l'écriture partait inversée. Les marques d'avoir sans équivoque (`ref.titres_de_piece`,
   * portée `page`) se cherchent sur toute la page.
   */
  it("une marque d'avoir imprimée hors du titre fait un avoir : jamais un achat", () => {
    const c = statut(
      facture({
        titre: "FACTURE",
        textePage: "FACTURE Fournisseur SA Avoir n° AV-2026-12 Total TTC",
      }),
      "nature_piece",
    );
    assert.equal(c.statut, "anomalie");
    assert.match(c.motif, /avoir/i);
  });
  it("la marque d'un avoir arabe, imprimée hors du haut, se reconnaît aussi", () => {
    const c = statut(
      facture({ titre: null, textePage: "فاتورة المورد إشعار دائن عدد 12 المجموع" }),
      "nature_piece",
    );
    assert.equal(c.statut, "anomalie");
  });
  it("le mot « avoir » dans une phrase ne fait pas un avoir", () => {
    const c = statut(
      facture({ titre: "FACTURE", textePage: "FACTURE Le paiement doit avoir lieu sous 30 jours" }),
      "nature_piece",
    );
    assert.equal(c.statut, "conforme");
  });
  it("un avoir reconnu hors du titre se lie à sa facture quand le cabinet le traite ainsi", () => {
    const c = statut(
      facture({ titre: "FACTURE", textePage: "FACTURE Facture d'avoir n° 9" }),
      "nature_piece",
      {
        ...CONTEXTE,
        avoirs: {
          traitement: "lie_facture",
          ecriture: "extourne",
          lu: { pack: "pack", jour: "2026-09-10", valeurs: {} },
        },
      },
    );
    assert.equal(c.statut, "reserve");
    assert.equal(c.preuves["avoir"], true);
  });
  it("aucun titre relevé : la nature se propose, mais en réserve, nommée", () => {
    const c = statut(facture({ titre: null }), "nature_piece");
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /titre/);
  });
});

describe("un bien susceptible d'être immobilisé", () => {
  /*
   * Jeu synthétique, 31 octobre 2026 (cas 007, 071, 083) : l'achat d'un
   * serveur ou d'un photocopieur partait en charge (601), en silence. Le
   * Socle ne tranche pas entre charge et immobilisation — l'expert le fait —,
   * mais il doit DIRE que la question se pose (`ref.biens_immobilisables`).
   */
  const immo = (p: PieceAControler) =>
    controlerPiece(p, CONTEXTE).find((c) => c.code === "immobilisation_a_trancher");

  it("un serveur acheté : réserve nommée, l'article et sa famille dans les preuves", () => {
    const c = immo(facture({ articles: articles("Serveur de stockage en baie", "Câble RJ45") }));
    assert.equal(c?.statut, "reserve");
    assert.match(c!.motif, /Serveur de stockage en baie/);
    assert.match(c!.motif, /aucun compte n'est proposé/);
    assert.deepEqual(c!.preuves["familles"], ["INFORMATIQUE"]);
  });

  it("en arabe aussi, article et pluriel soudés", () => {
    assert.equal(
      immo(facture({ articles: articles("آلة نسخ متعددة الوظائف A3") }))?.statut,
      "reserve",
    );
    assert.equal(immo(facture({ articles: articles("خادم تخزين في خزانة") }))?.statut, "reserve");
  });

  it("un mot qui n'en contient qu'un autre ne déclenche rien", () => {
    // « serveurs » au milieu d'un mot, la location d'un chariot : rien.
    assert.equal(
      immo(facture({ articles: articles("Location de chariot élévateur", "Conserveurs") })),
      undefined,
    );
  });

  it("une vente ne s'immobilise pas : rien à trancher", () => {
    assert.equal(
      immo(facture({ documentKind: "facture_vente", articles: articles("Serveur de stockage") })),
      undefined,
    );
  });

  it("un achat ordinaire, ou sans articles lus : rien", () => {
    assert.equal(immo(facture({ articles: articles("Papier A4 80 g, ramette") })), undefined);
    assert.equal(immo(facture()), undefined);
  });
  it("un article à la désignation perdue (glyphes sans Unicode) : la question se pose", () => {
    // Jeu synthétique, 31 octobre 2026 (cas 044) : « خادم » relevé par la
    // couche de texte en glyphes sans Unicode. Rien ne s'y reconnaissait, et
    // le serveur partait en charge, sans un mot. Un texte perdu n'est pas un
    // texte absent : on ne conclut rien de ce qu'il ne dit pas.
    const c = immo(facture({ articles: articles("ﻡ\u0000ﺩ\u0000ﺎﺧ") }));
    assert.equal(c?.statut, "reserve");
    assert.match(c!.motif, /illisible/);
    assert.deepEqual(c!.preuves["illisibles"], ["ﻡ\u0000ﺩ\u0000ﺎﺧ"]);
  });
});

describe("le seuil d'immobilisation du cabinet (R10, 31 octobre 2026)", () => {
  /*
   * Le seuil et le traitement d'un bien de faible valeur sont des réglages du
   * cabinet ; le défaut du seuil est le paramètre fiscal du jour (CIRPPIS, art. 12 bis-I). Avant ce
   * réglage, un mobilier de 150 HT était « à trancher » comme un serveur de
   * 3 000 : le seuil n'existait nulle part.
   */
  const defaut = reglageDImmobilisation(REGLAGES_D_ESSAI, {
    pack: "pack-d-essai",
    jour: "2026-09-10",
    nonAssujetti: false,
  });
  assert.ok(defaut, "le pack d'essai porte un seuil et un traitement");
  const seuil = D(defaut.seuil);
  const au = (r: typeof defaut) => ({ ...CONTEXTE, immobilisation: r });
  const codes = (p: PieceAControler, ctx: ContexteControle) =>
    controlerPiece(p, ctx)
      .filter((c) => c.code.startsWith("immobilisation_"))
      .map((c) => c.code);
  const article = (designation: string, prix: string | null, q: string | null = null) => ({
    designation,
    quantite: q,
    prixUnitaireHt: prix,
    totalHt: null,
    prixUnitaireTtc: null,
    tauxDeTva: null,
  });

  it("au-dessus du seuil : à trancher", () => {
    const p = facture({ articles: [article("Mobilier de bureau", seuil.plus("0.001").toFixed())] });
    assert.deepEqual(codes(p, au(defaut)), ["immobilisation_a_trancher"]);
  });

  it("au seuil ou dessous, à l'actif : bien de faible valeur, plus rien à trancher", () => {
    const p = facture({ articles: [article("Mobilier de bureau", seuil.toFixed())] });
    const c = controlerPiece(p, au({ ...defaut, traitement: "actif_amorti" })).find(
      (x) => x.code === "immobilisation_faible_valeur",
    );
    assert.equal(c?.statut, "reserve");
    assert.match(c!.motif, /100 %/);
    assert.equal(c!.preuves["seuil"], defaut.seuil);
    assert.deepEqual(codes(p, au({ ...defaut, traitement: "actif_amorti" })), [
      "immobilisation_faible_valeur",
    ]);
  });

  it("sous le seuil, en charge : l'administration veut le bien à l'actif, et la réserve le dit", () => {
    const p = facture({ articles: [article("Mobilier de bureau", seuil.minus("1").toFixed())] });
    const enCharge = { ...defaut, traitement: "charge" as const };
    const c = controlerPiece(p, au(enCharge)).filter((x) => x.code.startsWith("immobilisation_"));
    assert.deepEqual(
      c.map((x) => [x.code, x.statut]),
      [["immobilisation_faible_valeur", "reserve"]],
    );
    assert.match(
      c[0]!.motif,
      /L'administration admet la déduction totale à condition que le bien soit inscrit à l'actif\./,
    );
    // Sans ce qu'il a lu, un changement de réglage ne périmerait pas le jugement.
    assert.deepEqual(c[0]!.preuves["reglages"], enCharge.lu);
  });

  it("chaque contrôle d'immobilisation dit les réglages qu'il a lus", () => {
    for (const prix of [seuil.minus("1"), seuil.plus("1")]) {
      const p = facture({ articles: [article("Mobilier de bureau", prix.toFixed())] });
      const lu: ReturnType<typeof controlerPiece>[number] | undefined = controlerPiece(
        p,
        au(defaut),
      ).find((x) => x.code.startsWith("immobilisation_"));
      assert.deepEqual(lu?.preuves["reglages"], defaut.lu);
      assert.equal(lu?.preuves["base"], "ht");
    }
  });

  it("un dossier non assujetti compare le seuil TTC : la TVA est un coût (INCERTAIN)", () => {
    // Un HT sous le seuil, dont le TTC le dépasse au taux de l'article.
    const ht = seuil.minus("1").toFixed();
    const sansTtc = facture({
      articles: [{ ...article("Mobilier de bureau", ht), tauxDeTva: "0.19" }],
    });
    const ttc = { ...defaut, base: "ttc" as const };
    assert.deepEqual(codes(sansTtc, au(defaut)), ["immobilisation_faible_valeur"]);
    assert.deepEqual(codes(sansTtc, au(ttc)), ["immobilisation_a_trancher"]);
    // Un prix TTC lu sous le seuil : faible valeur.
    const avecTtc = facture({
      articles: [{ ...article("Mobilier de bureau", ht), prixUnitaireTtc: seuil.toFixed() }],
    });
    assert.deepEqual(codes(avecTtc, au(ttc)), ["immobilisation_faible_valeur"]);
    // TTC sans prix TTC ni taux connu : la valeur ne se juge pas, la question reste.
    const sansTaux = facture({ articles: [article("Mobilier de bureau", ht)] });
    assert.deepEqual(codes(sansTaux, au(ttc)), ["immobilisation_a_trancher"]);
  });

  it("sans prix unitaire, le total se compare au seuil multiplié par la quantité, sans division", () => {
    const lot = (total: string) =>
      facture({
        articles: [
          {
            designation: "Mobilier de bureau",
            quantite: "3",
            prixUnitaireHt: null,
            totalHt: total,
            prixUnitaireTtc: null,
            tauxDeTva: null,
          },
        ],
      });
    // L'unité est au seuil, le lot le dépasse : la question se pose, sans exiger de motif.
    const auDessus = (total: string) =>
      controlerPiece(lot(total), au(defaut)).find((c) => c.code === "immobilisation_a_trancher")
        ?.preuves["biens"];
    const bien = { designation: "Mobilier de bureau", famille: "MOBILIER", nature: "a_trancher" };
    assert.deepEqual(auDessus(seuil.times(3).toFixed()), [{ ...bien, auDessus: false, lot: true }]);
    assert.deepEqual(auDessus(seuil.times(3).plus("0.001").toFixed()), [
      { ...bien, auDessus: true },
    ]);
    assert.deepEqual(codes(lot(seuil.toFixed()), au(defaut)), ["immobilisation_faible_valeur"]);
  });

  it("une valeur absente, ou dans une autre devise que le dossier : la question reste posée", () => {
    const sansMontant = facture({ articles: [article("Mobilier de bureau", null)] });
    assert.deepEqual(codes(sansMontant, au(defaut)), ["immobilisation_a_trancher"]);
    const autre = Object.keys(DEVISES_D_ESSAI).find((c) => c !== DEVISE_D_ESSAI)!;
    const enDevise = facture({
      articles: [article("Mobilier de bureau", seuil.minus("1").toFixed())],
      montants: { ...montantsJustes, devise: autre },
    });
    assert.deepEqual(codes(enDevise, au(defaut)), ["immobilisation_a_trancher"]);
  });

  it("deux articles, de part et d'autre du seuil : chacun sa réserve", () => {
    const p = facture({
      articles: [
        article("Mobilier de bureau", seuil.minus("1").toFixed()),
        article("Serveur de stockage", seuil.times(10).toFixed()),
      ],
    });
    assert.deepEqual(codes(p, au(defaut)), [
      "immobilisation_a_trancher",
      "immobilisation_faible_valeur",
    ]);
  });
});

describe("le nom reconnaît un bien, jamais son usage", () => {
  const reglage = reglageDImmobilisation(REGLAGES_D_ESSAI, {
    pack: "pack-d-essai",
    jour: "2026-09-10",
    nonAssujetti: false,
  })!;
  type Ligne = [designation: string, prix: string | null, quantite?: string];
  const juger = (lignes: Ligne[], options: Partial<typeof reglage> = {}) =>
    controlerPiece(
      facture({
        articles: lignes.map(([designation, prix, quantite = "1"]) => ({
          designation,
          quantite,
          prixUnitaireHt: prix,
          totalHt: prix === null ? null : D(prix).times(quantite).toFixed(3),
          prixUnitaireTtc: null,
          tauxDeTva: "0.19",
        })),
      }),
      { ...CONTEXTE, immobilisation: { ...reglage, ...options } },
    ).flatMap(
      (c) =>
        (c.preuves["biens"] as Array<{ designation: string; nature: string; auDessus: boolean }>) ??
        [],
    );
  const natures = (...a: Parameters<typeof juger>) => juger(...a).map((b) => b.nature);

  it("le seuil est celui de la loi : 500,000 est de faible valeur, 500,001 ne l'est pas", () => {
    assert.equal(reglage.seuil, "500");
    assert.deepEqual(natures([["Fauteuil de direction", "500.000"]]), ["immobilisation"]);
    assert.deepEqual(juger([["Fauteuil de direction", "500.001"]]), [
      {
        designation: "Fauteuil de direction",
        famille: "MOBILIER",
        nature: "a_trancher",
        auDessus: true,
      },
    ]);
  });

  it("une imprimante de 480,000 HT : à l'actif si la TVA se déduit, à préciser sinon (571,200)", () => {
    const imprimante: Ligne[] = [["Imprimante laser", "480.000"]];
    assert.deepEqual(natures(imprimante), ["immobilisation"]);
    assert.deepEqual(natures(imprimante, { base: "ttc" }), ["a_trancher"]);
    assert.deepEqual(natures(imprimante, { traitement: "charge" }), ["charge"]);
  });

  it("un bien dont la TVA est exclue se compare toutes taxes comprises", () => {
    // Le même prix : un meuble au seuil, une voiture dont la TVA est un coût.
    assert.deepEqual(natures([["Voiture de tourisme", "480.000"]]), ["a_trancher"]);
  });

  it("vingt chaises identiques à 180,000 : chacune sous le seuil, le lot au-dessus", () => {
    assert.deepEqual(juger([["Chaise visiteur", "180.000", "20"]]), [
      {
        designation: "Chaise visiteur",
        famille: "MOBILIER",
        nature: "a_trancher",
        auDessus: false,
        lot: true,
      },
    ]);
    // Réparties sur plusieurs lignes, elles restent un lot.
    assert.deepEqual(
      natures([
        ["Chaise visiteur", "180.000", "2"],
        ["chaise visiteur ", "180.000", "1"],
      ]),
      ["a_trancher", "a_trancher"],
    );
  });

  it("un ensemble vendu au complet vaut son total : ses deux écrans ne passent pas sous le seuil", () => {
    const biens = juger([
      ["Unité centrale", "400.000", "1"],
      ["Écran 24 pouces", "250.000", "2"],
    ]) as Array<{ auDessus: boolean; lot?: true; principal?: true }>;
    assert.deepEqual(
      biens.map((b) => [b.auDessus, b.lot ?? false, b.principal ?? false]),
      [
        [true, false, true],
        [true, false, false],
      ],
    );
  });

  it("« Réparation de fauteuil » est un service ; un service nommé après le bien se demande", () => {
    for (const service of [
      "Réparation de fauteuil",
      "Location de chaises",
      "Livraison du bureau de direction",
      "Montage armoire",
    ])
      assert.deepEqual(natures([[service, "80.000"]]), [], service);
    assert.deepEqual(natures([["Imprimante laser, garantie 1 an", "300.000"]]), ["a_trancher"]);
  });

  it("unité centrale, écran et clavier d'une même facture font un seul bien", () => {
    const poste = (prix: string): Ligne[] => [
      ["Unité centrale", prix],
      ["Écran 24 pouces", "150.000"],
      ["Clavier", "20.000"],
    ];
    assert.deepEqual(natures(poste("330.000")), Array(3).fill("immobilisation"));
    assert.deepEqual(
      juger(poste("330.001")).map((b) => [b.nature, b.auDessus]),
      Array(3).fill(["a_trancher", true]),
    );
    // Seul, un clavier est un consommable.
    assert.deepEqual(natures([["Clavier", "20.000"]]), []);
  });

  it("la livraison et le montage s'ajoutent au coût du bien", () => {
    const livree = (frais: string): Ligne[] => [
      ["Armoire métallique", "450.000"],
      ["Livraison et montage", frais],
    ];
    assert.deepEqual(natures(livree("50.000")), ["immobilisation", "immobilisation"]);
    assert.deepEqual(
      juger(livree("50.001")).map((b) => [b.nature, b.auDessus]),
      [
        ["a_trancher", true],
        ["a_trancher", false],
      ],
    );
  });

  it("une valeur qui ne se lit pas se demande", () => {
    assert.deepEqual(natures([["Fauteuil de direction", null]]), ["a_trancher"]);
  });
});
describe("destinataire", () => {
  it("adressée au tenant — matricule écrit autrement, même identité : conforme", () => {
    const c = statut(
      facture({ destinataire: { nom: "ALGORIA", identifiantFiscal: "1856324K A M 000" } }),
      "destinataire",
    );
    assert.equal(c.statut, "conforme");
  });
  it("adressée à un autre : rejet, et le motif dit à qui", () => {
    const c = statut(
      facture({ destinataire: { nom: "AUTRE SARL", identifiantFiscal: "9999999Z/Z/M/000" } }),
      "destinataire",
    );
    assert.equal(c.statut, "rejet");
    assert.match(c.motif, /9999999/);
  });
  it("un matricule SANS lettre de contrôle ne se confond pas avec un autre", () => {
    /*
     * ============================ LE PIÈGE QUE CE CONTRÔLE PORTAIT EN PRODUCTION
     *
     * Ce fichier avait sa propre version du normaliseur : elle compactait la
     * chaîne puis prenait la première lettre venue pour la lettre de
     * contrôle. Sur « 1856324/A/M/000 » — qui n'en porte PAS — elle rendait
     * « 1856324A », fabriquant une identité à partir du CODE DE TVA.
     *
     * Le dossier porte « 1856324K/A/M/000 », de lettre de contrôle K. La
     * pièce ci-dessous porte les mêmes sept chiffres sans lettre : on ne sait
     * donc PAS si c'est la même entreprise, et l'ancienne version répondait
     * « 1856324A ≠ 1856324K », donc REJET — pour une raison inventée.
     *
     * Le Socle, lui, sait dire qu'un matricule est partiel. Le verdict ne
     * doit pas être un rejet : on ne rejette pas sur ce qu'on n'a pas lu.
     */
    const c = statut(
      facture({ destinataire: { nom: "ALGORIA", identifiantFiscal: "1856324/A/M/000" } }),
      "destinataire",
    );
    assert.notEqual(
      c.statut,
      "rejet",
      "un matricule incomplet ne prouve rien, ni dans un sens ni dans l'autre",
    );
  });

  it("et deux entreprises que l'ancienne version confondait restent distinctes", () => {
    /*
     * « 1856324A/B/M/000 » : lettre de contrôle A, code de TVA B. L'ancienne
     * version la compactait en « 1856324AB... » et en tirait « 1856324A »,
     * exactement la clé qu'elle fabriquait pour « 1856324/A/M/000 ». Deux
     * entreprises différentes, une seule clé.
     *
     * Ici le dossier est « 1856324K/… » : les deux sont étrangères au
     * dossier, et c'est bien un rejet — mais pour la bonne raison.
     */
    const c = statut(
      facture({ destinataire: { nom: "AUTRE", identifiantFiscal: "1856324A/B/M/000" } }),
      "destinataire",
    );
    assert.equal(c.statut, "rejet");
  });

  it("destinataire non identifié : réserve", () => {
    assert.equal(
      statut(facture({ destinataire: { nom: null, identifiantFiscal: null } }), "destinataire")
        .statut,
      "reserve",
    );
  });
  it("une vente : c'est l'émetteur qui doit être le tenant", () => {
    const vente = facture({
      documentKind: "facture_vente",
      emetteur: { nom: "ALGORIA FACTORY SARL", identifiantFiscal: "1856324K/A/M/000" },
      destinataire: { nom: "CLIENT SA", identifiantFiscal: "7654321/C/M/000" },
    });
    assert.equal(statut(vente, "destinataire").statut, "conforme");
  });
  it("le tenant n'a pas de matricule : non évaluable, dit tel", () => {
    const c = statut(facture(), "destinataire", {
      ...CONTEXTE,
      tenant: { nom: "X", identifiantFiscal: null },
    });
    assert.equal(c.statut, "non_evaluable");
  });
});

/**
 * ================ LE SENS DE LA PIÈCE DOIT TENIR AVEC CE QU'ELLE PORTE
 *
 * Trouvé le 5 octobre 2026 en mesurant les modèles de désignation.
 * `deepseek-chat` a rendu, sur la facture de loyer :
 *
 *   document_kind              "facture_vente"
 *   issuer                     « Mme Leila BEN SALEM »
 *   matricule_fiscal           celui d'ALGORIA  (le dossier)
 *   matricule_fiscal_client    celui du bailleur
 *
 * Tout est inversé, et COHÉRENT dans son inversion. Le contrôle `destinataire`
 * ne regarde qu'UNE partie — l'émetteur pour une vente — y trouve le matricule
 * du dossier, et conclut « conforme ». La pièce partirait donc en VENTE dans
 * les comptes du client, sur une facture d'achat.
 *
 * Aucune arithmétique ne rattrape cela : le sens n'est pas un montant. C'est la
 * définition même de l'erreur silencieuse.
 *
 * Ce qui la trahit est à l'intérieur de la pièce : une vente émise par le
 * dossier porte le NOM du dossier comme émetteur. Ici, l'émetteur s'appelle
 * « Mme Leila BEN SALEM ». La contradiction se voit sans modèle, sans
 * référentiel, et sans arithmétique.
 */
describe("le sens de la pièce, confronté à ce qu'elle porte", () => {
  it("une vente dont l'émetteur n'est pas le dossier est une contradiction", () => {
    const c = statut(
      facture({
        documentKind: "facture_vente",
        // Le matricule du dossier mis du côté de l'émetteur : l'inversion.
        emetteur: { nom: "Mme Leila BEN SALEM", identifiantFiscal: "1856324K/A/M/000" },
        destinataire: { nom: null, identifiantFiscal: "1234567B/B/M/000" },
      }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "anomalie");
    assert.match(c.motif, /Mme Leila BEN SALEM/, "le motif nomme l'émetteur lu");
  });

  it("une vente réellement émise par le dossier est conforme", () => {
    const c = statut(
      facture({
        documentKind: "facture_vente",
        emetteur: { nom: "ALGORIA FACTORY SARL", identifiantFiscal: "1856324K/A/M/000" },
        destinataire: { nom: "CLIENT SA", identifiantFiscal: "1234567B/B/M/000" },
      }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "conforme");
  });

  it("un achat dont l'émetteur est le dossier est la même contradiction, à l'envers", () => {
    const c = statut(
      facture({
        documentKind: "facture_achat",
        emetteur: { nom: "ALGORIA FACTORY SARL", identifiantFiscal: "1234567B/B/M/000" },
      }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "anomalie");
  });

  it("un achat ordinaire est conforme", () => {
    assert.equal(statut(facture(), "sens_de_la_piece").statut, "conforme");
  });

  it("la contradiction se lève quand la personne a confirmé le sens", () => {
    // Recette du 20 octobre 2026 : vente à un payeur public, émetteur lu « PME ».
    const lue = facture({
      documentKind: "facture_vente",
      emetteur: { nom: "PME", identifiantFiscal: "1856324K/A/M/000" },
      destinataire: { nom: null, identifiantFiscal: "1234567B/B/M/000" },
    });
    assert.equal(statut(lue, "sens_de_la_piece").statut, "anomalie");
    const c = statut({ ...lue, sensConfirme: true }, "sens_de_la_piece");
    assert.equal(c.statut, "conforme");
    assert.match(c.motif, /confirmée par la personne/);
  });

  it("sans nom d'émetteur lu, le contrôle ne se prononce pas", () => {
    // Ne rien pouvoir vérifier n'est pas une anomalie. Une pièce dont le nom de
    // l'émetteur est illisible a déjà sa réserve au contrôle des mentions.
    const c = statut(
      facture({ documentKind: "facture_vente", emetteur: { nom: null, identifiantFiscal: null } }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "non_evaluable");
  });

  it("sans sens déterminé, le contrôle ne se prononce pas non plus", () => {
    // `document_kind` null veut dire « la personne tranchera » : on ne lui
    // reproche pas une contradiction qu'elle n'a pas encore eu l'occasion de
    // lever.
    const c = statut(facture({ documentKind: null }), "sens_de_la_piece");
    assert.equal(c.statut, "non_evaluable");
  });

  it("reconnaît le dossier malgré la forme juridique et la casse", () => {
    /*
     * « ALGORIA FACTORY SARL » dans la fiche, « Algoria Factory » sur la pièce :
     * c'est la même entreprise. Un contrôle qui exigerait l'égalité stricte
     * crierait sur toutes les ventes, et on apprendrait à l'ignorer.
     */
    const c = statut(
      facture({
        documentKind: "facture_vente",
        emetteur: { nom: "Algoria Factory", identifiantFiscal: "1856324K/A/M/000" },
      }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "conforme");
  });

  /*
   * Jeu synthétique, 31 octobre 2026 (cas 046, 052) : une vente arabe, émise
   * par le dossier à son matricule, refusée parce que le NOM arabe ne se
   * compare pas au nom français de la fiche. Le matricule est l'identifiant
   * légal : il décide d'abord ; le nom ne décide que sans lui, et le
   * contredit quand il se compare (l'inversion du 5 octobre, plus haut).
   */
  it("une vente au nom arabe, émise au matricule du dossier : conforme", () => {
    const c = statut(
      facture({
        documentKind: "facture_vente",
        emetteur: { nom: "شركة نرفان التجريبية", identifiantFiscal: "1856324K/A/M/000" },
        destinataire: { nom: "عميل", identifiantFiscal: "1234567B/B/M/000" },
      }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "conforme", c.motif);
    assert.match(c.motif, /matricule/);
  });

  it("une vente au nom arabe, émise à un autre matricule : contradiction", () => {
    const c = statut(
      facture({
        documentKind: "facture_vente",
        emetteur: { nom: "شركة أخرى", identifiantFiscal: "1234567B/B/M/000" },
      }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "anomalie");
  });

  it("un achat au nom arabe, émis au matricule du dossier : contradiction", () => {
    const c = statut(
      facture({
        documentKind: "facture_achat",
        emetteur: { nom: "شركة نرفان التجريبية", identifiantFiscal: "1856324K/A/M/000" },
      }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "anomalie");
  });

  it("un nom lisible qui contredit le matricule reste une contradiction", () => {
    // Le matricule du dossier, le nom d'un tiers : c'est la lecture qui se
    // contredit, aucun des deux ne l'emporte.
    const c = statut(
      facture({
        documentKind: "facture_achat",
        emetteur: { nom: "FOURNISSEUR SA", identifiantFiscal: "1856324K/A/M/000" },
      }),
      "sens_de_la_piece",
    );
    assert.equal(c.statut, "anomalie");
  });
});

describe("doublon", () => {
  it("doublon strict, vu à la réception : rejet, et l'original est nommé", () => {
    const c = statut(
      facture({ reception: { doublonDe: "piece-1", recueLe: "2026-09-15" } }),
      "doublon",
    );
    assert.equal(c.statut, "rejet");
    assert.equal(c.preuves["original"], "piece-1");
  });
  it("la base nomme une pièce semblable : à rapprocher, l'autre nommée", () => {
    const c = statut(facture(), "doublon", { ...CONTEXTE, doublonProbable: "piece-7" });
    assert.equal(c.statut, "rapprocher");
    assert.equal(c.preuves["semblable"], "piece-7");
  });
});

/*
 * La clé, normalisée ici ; la règle qui en compare deux vit en base
 * (`app.doublon_probable_de`). Deux pièces sont semblables quand leurs
 * numéros sont égaux et leurs matricules aussi — ou, sans matricule d'un
 * côté, leurs « nom|date|total ».
 */
describe("la clé de doublon", () => {
  /*
   * Staging, 30 octobre 2026 : MEUBLES EL AMEN du 20 janvier, 8 772,728, deux
   * fois — sans matricule lisible.
   */
  const lue = {
    emetteurIdentifiantFiscal: null,
    emetteurNom: "Meubles El Amen",
    numero: "f-2026/0042",
    date: "2026-01-20",
    ttc: "8772.728",
  };
  it("deux écritures de la même facture donnent la même clé", () => {
    assert.deepEqual(
      cleDe(lue),
      cleDe({
        ...lue,
        emetteurNom: "MEUBLES EL-AMEN",
        numero: "F-2026-0042",
        ttc: "8772.7280",
      }),
    );
    assert.deepEqual(cleDe(lue), {
      numero: "F20260042",
      mf: null,
      lu: "MEUBLESELAMEN|2026-01-20|8772.728",
    });
  });
  it("le matricule compte à sept chiffres, lettre de contrôle lue ou non", () => {
    assert.equal(
      cleDe({ ...lue, emetteurIdentifiantFiscal: "1234567 B M 000" }).mf,
      cleDe({ ...lue, emetteurIdentifiantFiscal: "1234567B/B/M/000" }).mf,
    );
  });
  it("un numéro en chiffres arabes orientaux a sa clé, la même qu'en chiffres latins", () => {
    // Jeu synthétique, 31 octobre 2026 : « ٢٠٢٦/٥٠٣٦ » rendait une clé VIDE —
    // les chiffres orientaux tombaient avec la ponctuation, et aucune facture
    // arabe n'était jamais rapprochée d'un doublon.
    assert.equal(cleDe({ ...lue, numero: "٢٠٢٦ / ٥٠٣٦" }).numero, "20265036");
    assert.deepEqual(
      cleDe({ ...lue, numero: "٢٠٢٦/٥٠٣٦" }),
      cleDe({ ...lue, numero: "2026/5036" }),
    );
  });
  it("sans numéro lu, la clé est vide : rien n'est jamais signalé", () => {
    for (const numero of [null, "", " / - "])
      assert.deepEqual(cleDe({ ...lue, numero }), { numero: null, mf: null, lu: null });
  });
  it("un autre total, une autre date ou un autre nom : une autre clé", () => {
    const k = cleDe(lue).lu;
    for (const autre of [
      { ...lue, ttc: "8772.729" },
      { ...lue, date: "2026-01-21" },
      { ...lue, emetteurNom: "MEUBLES EL AMAL" },
    ])
      assert.notEqual(cleDe(autre).lu, k, JSON.stringify(autre));
    assert.equal(cleDe({ ...lue, date: null }).lu, null, "sans date, pas de clé lue");
  });
});

describe("cohérence des dates", () => {
  it("datée après sa réception, même période de TVA : réserve", () => {
    const c = statut(facture({ date: "2026-09-20" }), "coherence_dates");
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /2026-09-20/);
    assert.match(c.motif, /2026-09-15/);
  });
  it("datée dans une période de TVA postérieure à sa réception : anomalie, la date est demandée", () => {
    const c = statut(facture({ date: "2026-10-01" }), "coherence_dates");
    assert.equal(c.statut, "anomalie");
    assert.match(c.motif, /^Date à préciser/);
  });
  it("date illisible : réserve", () => {
    assert.equal(statut(facture({ date: null }), "coherence_dates").statut, "reserve");
  });
});

describe("confiance de lecture — seuils du paramétrage", () => {
  it("sous le seuil de réserve : réserve, et le champ est nommé", () => {
    const c = statut(
      facture({ confianceParChamp: { total_ttc: 0.6, numero: 0.9 } }),
      "confiance_lecture",
    );
    assert.equal(c.statut, "reserve");
    assert.deepEqual(c.preuves["champs"], ["total_ttc"]);
  });
  it("une anomalie nomme aussi, dans `aRelire`, les champs seulement en réserve", () => {
    const c = statut(
      facture({ confianceParChamp: { total_ttc: 0.3, issuer: 0.6, numero: 0.9 } }),
      "confiance_lecture",
    );
    assert.equal(c.statut, "anomalie");
    assert.deepEqual(c.preuves["champs"], ["total_ttc"]);
    assert.deepEqual(c.preuves["aRelire"], ["total_ttc", "issuer"]);
  });
  it("sous le seuil bloquant : anomalie", () => {
    assert.equal(
      statut(facture({ confianceParChamp: { total_ttc: 0.3 } }), "confiance_lecture").statut,
      "anomalie",
    );
  });
  it("un montant peu sûr que l'arithmétique ferme : réserve, pas anomalie", () => {
    // 30 octobre 2026 : un TTC à 0,3 dont la base, la TVA et le timbre
    // imprimés vérifient la valeur au millime privait la pièce d'écriture.
    const c = statut(
      facture({ montants: citee, confianceParChamp: { "totals.ttc": 0.3, numero: 0.9 } }),
      "confiance_lecture",
    );
    assert.equal(c.statut, "reserve");
    assert.deepEqual(c.preuves["fermes"], ["totals.ttc"]);
    assert.match(c.motif, /arithmétique/);
  });
  it("un montant peu sûr qui n'entre pas dans l'équation — la TVA d'une ligne — bloque", () => {
    // Revue de la PR 142 : la dispense nommait des champs que l'arithmétique
    // n'avait pas vérifiés.
    const c = statut(
      facture({ montants: citee, confianceParChamp: { "lines[0].vat_amount": 0.3 } }),
      "confiance_lecture",
    );
    assert.equal(c.statut, "anomalie");
    assert.deepEqual(c.preuves["champs"], ["lines[0].vat_amount"]);
  });
  it("le même montant, sur une facture qui ne tient pas : anomalie", () => {
    const faux = normaliserMontants(
      { bases: [{ ht: "1 234,560", taux: "0.19" }], tva: "234,566", ttc: "2 000,000" },
      P,
    );
    const c = statut(
      facture({ montants: faux, confianceParChamp: { "totals.ttc": 0.3 } }),
      "confiance_lecture",
    );
    assert.equal(c.statut, "anomalie");
  });
  it("un champ que l'arithmétique ne ferme pas — l'émetteur — bloque toujours", () => {
    const c = statut(facture({ confianceParChamp: { issuer: 0.3 } }), "confiance_lecture");
    assert.equal(c.statut, "anomalie");
    assert.deepEqual(c.preuves["champs"], ["issuer"]);
  });
  it("un total écarté (non lu) ne ferme rien", () => {
    const sansTotal = normaliserMontants(
      { bases: [{ ht: "1 234,560", taux: "0.19" }], tva: "234,566", ttc: "+ 470,126" },
      P,
    );
    assert.equal(sansTotal.etat, "tranche");
    const c = statut(
      facture({ montants: sansTotal, confianceParChamp: { "totals.ttc": 0.3 } }),
      "confiance_lecture",
    );
    assert.equal(c.statut, "anomalie");
  });
  it("des pages non lues : rien n'est prouvé, en réserve — ni anomalie, ni blocage", () => {
    const confianceParChamp = { "totals.ttc": 0.95, issuer: 0.95 };
    const entiere = statut(facture({ montants: citee, confianceParChamp }), "confiance_lecture");
    assert.equal(entiere.statut, "conforme");
    const c = statut(
      facture({ montants: citee, confianceParChamp, pagesNonLues: 3 }),
      "confiance_lecture",
    );
    assert.equal(c.statut, "reserve");
    assert.match(c.motif, /non lues : 3/);
    assert.deepEqual(
      Object.values(c.preuves["etats"] as Record<string, { etat: string }>).map((e) => e.etat),
      ["a_verifier", "a_verifier"],
    );
  });
  it("des pages non lues : ce que la personne a donné reste prouvé, et rien ne se redit", () => {
    const p = facture({
      montants: citee,
      confianceParChamp: { "totals.ttc": 0.95, issuer: 0.95 },
      pagesNonLues: 3,
      donnesParLaPersonne: ["totals.ttc", "issuer"],
    });
    const c = statut(p, "confiance_lecture");
    assert.equal(c.statut, "conforme");
    assert.deepEqual(c.preuves["etats"], {
      "totals.ttc": { etat: "prouve", preuve: "personne" },
      issuer: { etat: "prouve", preuve: "personne" },
    });
  });
  it("les seuils viennent du contexte, pas du contrôle", () => {
    const p = facture({ confianceParChamp: { total_ttc: 0.6 } });
    assert.equal(
      statut(p, "confiance_lecture", { ...CONTEXTE, seuilConfianceReserve: 0.5 }).statut,
      "conforme",
    );
  });
});

describe("le verdict", () => {
  it("tout est conforme : à comptabiliser — et il dit pourquoi", () => {
    const v = rendreVerdict(controlerPiece(facture(), CONTEXTE));
    assert.equal(v.verdict, "à comptabiliser");
    assert.ok(v.motifs.length > 0);
  });
  it("des réserves : à comptabiliser avec réserve, motivé par chacune", () => {
    const v = rendreVerdict(controlerPiece(facture({ date: null }), CONTEXTE));
    assert.equal(v.verdict, "à comptabiliser avec réserve");
    // Une date illisible est deux choses : une mention obligatoire absente, et
    // une période qui reste à décider. Les deux contrôles le voient ; les deux motivent.
    assert.deepEqual(v.motifs.map((m) => m.code).sort(), [
      "coherence_dates",
      "mentions_obligatoires",
    ]);
  });
  it("une proforma parfaitement lue : à rejeter", () => {
    const v = rendreVerdict(controlerPiece(facture({ titre: "PROFORMA" }), CONTEXTE));
    assert.equal(v.verdict, "à rejeter");
    assert.deepEqual(
      v.motifs.map((m) => m.code),
      ["nature_piece"],
    );
  });
  it("à rapprocher", () => {
    const v = rendreVerdict(controlerPiece(facture(), { ...CONTEXTE, doublonProbable: "p" }));
    assert.equal(v.verdict, "à rapprocher");
  });
  it("anomalie à signaler", () => {
    const v = rendreVerdict(controlerPiece(facture({ date: "2027-01-01" }), CONTEXTE));
    assert.equal(v.verdict, "anomalie à signaler");
  });
  it("le plus grave l'emporte, et TOUS les contrôles de ce rang motivent", () => {
    const v = rendreVerdict(
      controlerPiece(
        facture({
          titre: "PROFORMA",
          reception: { doublonDe: "x", recueLe: "2026-09-15" },
          date: null,
        }),
        CONTEXTE,
      ),
    );
    assert.equal(v.verdict, "à rejeter");
    assert.deepEqual(v.motifs.map((m) => m.code).sort(), ["doublon", "nature_piece"]);
  });
  it("un verdict sans motif est refusé", () => {
    assert.throws(() => rendreVerdict([]), /motif/);
  });
});

/**
 * Une date trop ancienne se signale.
 *
 * ================================================================= POURQUOI
 *
 * Vérification comptable du 11 octobre 2026. L'écran de la pièce propose le
 * jour du scan quand la date n'a pas été lue — affiché et modifiable, donc pas
 * le repli implicite que R4 interdit. Mais rien ne distinguait une date
 * VÉRIFIÉE d'une date acceptée sans la lire, et une facture de janvier
 * confirmée en mars part dans la déclaration de mars.
 */
describe("l'écart entre la date de la pièce et sa réception", () => {
  const dateDe = (r: ReturnType<typeof controlerPiece>) =>
    r.find((c) => c.code === "coherence_dates")!;

  it("un écart ordinaire ne dit rien", () => {
    const c = dateDe(
      controlerPiece(
        facture({ date: "2026-09-01", reception: { doublonDe: null, recueLe: "2026-09-15" } }),
        CONTEXTE,
      ),
    );
    assert.equal(c.statut, "conforme");
    assert.equal(c.preuves["ecartJours"], 14);
  });

  it("au-delà du seuil du pack, la pièce est SIGNALÉE — pas refusée", () => {
    /*
     * Signalée, parce qu'un dirigeant qui rattrape six mois de factures saisit
     * des dates de six mois, et c'est légitime. Refuser rendrait le rattrapage
     * impossible, et c'est le cas d'usage le plus courant.
     */
    const c = dateDe(
      controlerPiece(
        facture({ date: "2026-01-10", reception: { doublonDe: null, recueLe: "2026-09-15" } }),
        CONTEXTE,
      ),
    );
    assert.equal(c.statut, "reserve");
    assert.equal(c.preuves["seuilJours"], 60);
    assert.ok(Number(c.preuves["ecartJours"]) > 60);
  });

  it("et le seuil vient du PACK, pas du code", () => {
    // Le même écart, un seuil plus large : plus de signalement. C'est la
    // preuve que le nombre est lu et non écrit (R4).
    const c = dateDe(
      controlerPiece(
        facture({ date: "2026-01-10", reception: { doublonDe: null, recueLe: "2026-09-15" } }),
        { ...CONTEXTE, ecartDateJours: 400 },
      ),
    );
    assert.equal(c.statut, "conforme");
  });

  it("une date À VENIR dans la période de TVA de la réception : réserve", () => {
    const c = dateDe(
      controlerPiece(
        facture({ date: "2026-09-28", reception: { doublonDe: null, recueLe: "2026-09-15" } }),
        CONTEXTE,
      ),
    );
    assert.equal(c.statut, "reserve");
  });

  it("une date À VENIR dans une période de TVA postérieure : anomalie, quel que soit l'écart du pack", () => {
    // Revue de la PR 142 : le jour et le mois inversés, 2026-11-09 pour une
    // pièce reçue le 2026-09-30 — l'écriture partirait dans une déclaration à venir.
    for (const ecartDateJours of [60, 400]) {
      const c = dateDe(
        controlerPiece(
          facture({ date: "2026-11-09", reception: { doublonDe: null, recueLe: "2026-09-30" } }),
          { ...CONTEXTE, ecartDateJours },
        ),
      );
      assert.equal(c.statut, "anomalie");
    }
  });
});

describe("la TVA d'une voiture de tourisme", () => {
  const verdicts = (designation: string) =>
    controlerPiece(facture({ articles: articles(designation) }), CONTEXTE)
      .filter((c) => c.code === "tva_exclue_a_trancher")
      .map((c) => c.code);
  it("signale la voiture, sa location et son carburant", () => {
    assert.deepEqual(verdicts("Voiture de tourisme 5 places"), ["tva_exclue_a_trancher"]);
    assert.deepEqual(verdicts("Location de voiture 3 jours"), ["tva_exclue_a_trancher"]);
    assert.deepEqual(verdicts("Gasoil"), ["tva_exclue_a_trancher"]);
  });
  it("ne dit rien d'un camion ni d'un achat ordinaire", () => {
    assert.deepEqual(verdicts("Camion benne"), []);
    assert.deepEqual(verdicts("Ramettes de papier"), []);
  });
});

/*
 * Le dirigeant, 21 novembre 2026 : une note d'honoraires de MAP adressée à « ALGORYA
 * FACTORY ». Une lettre de travers dans le nom ne fait pas une autre entreprise : le
 * matricule décide, et le nom ne le contredit plus pour une coquille.
 */
describe("un nom mal orthographié reste le dossier", () => {
  it("un achat adressé à « ALGORYA FACTORY », au bon matricule : conforme", () => {
    const note = facture({
      emetteur: { nom: "MAP", identifiantFiscal: "1234567B/B/M/000" },
      destinataire: { nom: "ALGORYA FACTORY", identifiantFiscal: "1856324K/A/M/000" },
    });
    assert.equal(statut(note, "destinataire").statut, "conforme");
    assert.equal(statut(note, "sens_de_la_piece").statut, "conforme");
  });
  it("une vente émise par « ALGORYA FACTORY », au bon matricule : pas de contradiction", () => {
    const vente = facture({
      documentKind: "facture_vente",
      emetteur: { nom: "ALGORYA FACTORY SARL", identifiantFiscal: "1856324K/A/M/000" },
      destinataire: { nom: "CLIENT SA", identifiantFiscal: "7654321C/C/M/000" },
    });
    assert.equal(statut(vente, "sens_de_la_piece").statut, "conforme");
  });
  it("sans matricule, le nom à une coquille près reconnaît encore le dossier", () => {
    const vente = facture({
      documentKind: "facture_vente",
      emetteur: { nom: "ALGORYA FACTORY", identifiantFiscal: null },
      destinataire: { nom: "CLIENT SA", identifiantFiscal: "7654321C/C/M/000" },
    });
    assert.equal(statut(vente, "sens_de_la_piece").statut, "conforme");
  });
  it("mais un autre nom reste un autre nom : la contradiction du 5 octobre tient", () => {
    const vente = facture({
      documentKind: "facture_vente",
      emetteur: { nom: "CASA ELECT", identifiantFiscal: "1856324K/A/M/000" },
      destinataire: { nom: "CLIENT SA", identifiantFiscal: "7654321C/C/M/000" },
    });
    assert.notEqual(statut(vente, "sens_de_la_piece").statut, "conforme");
  });
  it("et une coquille ne rapproche pas deux mots courts", () => {
    const vente = facture({
      documentKind: "facture_vente",
      emetteur: { nom: "ALGO FACT", identifiantFiscal: null },
      destinataire: { nom: "CLIENT SA", identifiantFiscal: "7654321C/C/M/000" },
    });
    assert.notEqual(statut(vente, "sens_de_la_piece").statut, "conforme");
  });
});
