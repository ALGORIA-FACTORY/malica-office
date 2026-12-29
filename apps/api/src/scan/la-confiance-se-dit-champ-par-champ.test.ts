/**
 * Pilote, « Facture achat 2026/142 » : l'émetteur, la date et la TVA étaient « à vérifier » alors
 * qu'ils étaient justes. La confiance GLOBALE de la désignation (0,50, sous la réserve de 0,70)
 * faisait marquer quinze champs ; l'écran n'avait aucun moyen de dire lesquels étaient douteux.
 *
 * Le contrôle `confiance_lecture` pose désormais, avec son statut (inchangé : il protège), l'état de
 * CHAQUE champ — prouvé, ou à vérifier avec sa raison — et la confiance globale, dite une fois.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts --test src/scan/la-confiance-se-dit-champ-par-champ.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { controlerPiece, type ContexteControle, type PieceAControler } from "./controles.ts";
import { deviseDEssai } from "./devise-d-essai.ts";
import { normaliserMontants } from "./normaliser-montants.ts";
import {
  BIENS_IMMOBILISABLES_D_ESSAI,
  MOTS_DE_SERVICE_D_ESSAI,
  DEVISE_D_ESSAI,
  EXCLUSIONS_DE_DEDUCTION_D_ESSAI,
  REGLES_DE_LECTURE_D_ESSAI,
  TITRES_D_ESSAI,
} from "./referentiel-d-essai.ts";

/** Un libellé d'essai, le même dans les trois langues. */
const troisFois = (l: string) => ({ fr: l, en: l, ar: l });

const P = { ...deviseDEssai(3), toleranceMineure: 1 };

/** Une facture dont la base, la TVA et le droit ferment le total, nommés à leur citation. */
const fermee = normaliserMontants(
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

const CONTEXTE: ContexteControle = {
  tenant: { nom: "ALGORIA FACTORY SARL", identifiantFiscal: "1856324K/A/M/000" },
  formatDuMatricule: REGLES_DE_LECTURE_D_ESSAI.matricule,
  typesDocument: [
    { code: "facture_achat", porteEcriture: true },
    { code: "facture_vente", porteEcriture: true },
  ],
  titres: TITRES_D_ESSAI,
  biensImmobilisables: BIENS_IMMOBILISABLES_D_ESSAI,
  motsDeService: MOTS_DE_SERVICE_D_ESSAI,
  exclusionsDeDeduction: EXCLUSIONS_DE_DEDUCTION_D_ESSAI,
  immobilisation: null,
  avoirs: null,
  mentionsObligatoires: [{ code: "DATE_FACTURE", libelle: troisFois("Date de la facture") }],
  seuilConfianceReserve: 0.7,
  seuilConfianceBloquant: 0.4,
  ecartDateJours: 60,
  ecartDateMaxJours: 366,
  doublonProbable: null,
  deviseDuDossier: DEVISE_D_ESSAI,
  change: null,
};

/** Le cas du pilote : tout est lu à 0,50 parce que la désignation l'est ; les jetons sont sains. */
const CHAMPS = ["issuer", "document_date", "totals.vat", "totals.ttc", "lines[0].base_ht"];
const toutA = (v: number) => Object.fromEntries(CHAMPS.map((c) => [c, v]));

function pilote(modif: Partial<PieceAControler> = {}): PieceAControler {
  return {
    documentKind: "facture_achat",
    titre: "FACTURE",
    emetteur: { nom: "FOURNISSEUR SA", identifiantFiscal: "1234567B/B/M/000" },
    destinataire: { nom: "ALGORIA FACTORY SARL", identifiantFiscal: "1856324K/A/M/000" },
    numero: "2026/142",
    date: "2026-09-10",
    montants: fermee,
    confianceParChamp: toutA(0.5),
    confianceDesJetons: toutA(0.98),
    reception: { doublonDe: null, recueLe: "2026-09-15" },
    ...modif,
  };
}

const confiance = (p: PieceAControler, ctx = CONTEXTE) =>
  controlerPiece(p, ctx).find((c) => c.code === "confiance_lecture")!;

type Etats = Record<string, { etat: string; preuve?: string; raison?: string }>;
const etats = (p: PieceAControler, ctx = CONTEXTE) => confiance(p, ctx).preuves["etats"] as Etats;

describe("la confiance se dit champ par champ", () => {
  it("la confiance globale garde son statut : la réserve protège toujours", () => {
    const c = confiance(pilote());
    assert.equal(c.statut, "reserve");
    assert.ok((c.preuves["aRelire"] ?? c.preuves["champs"]) !== undefined);
  });

  it("aucun champ n'est « à vérifier » quand seule la désignation est peu sûre", () => {
    const aVerifier = Object.entries(etats(pilote())).filter(([, e]) => e.etat === "a_verifier");
    assert.deepEqual(aVerifier, []);
  });

  it("la confiance globale se dit une fois, avec sa valeur", () => {
    assert.equal(confiance(pilote()).preuves["globale"], 0.5);
  });

  it("la TVA est prouvée par le calcul, la date par la période, l'émetteur par sa source", () => {
    const e = etats(pilote());
    assert.deepEqual(e["totals.vat"], { etat: "prouve", preuve: "calcul" });
    assert.deepEqual(e["document_date"], { etat: "prouve", preuve: "periode" });
    assert.deepEqual(e["issuer"], { etat: "prouve", preuve: "source" });
  });

  it("un émetteur mal lu sur la pièce reste « à vérifier », et dit pourquoi", () => {
    const e = etats(
      pilote({
        confianceParChamp: { ...toutA(0.5), issuer: 0.45 },
        confianceDesJetons: { ...toutA(0.98), issuer: 0.45 },
      }),
    );
    assert.deepEqual(e["issuer"], { etat: "a_verifier", raison: "lecture_peu_sure" });
    assert.equal(e["document_date"]?.etat, "prouve");
  });

  it("une date hors de la période reste « à vérifier » même bien lue", () => {
    const e = etats(pilote({ date: "2026-12-01" }));
    assert.deepEqual(e["document_date"], { etat: "a_verifier", raison: "date_hors_periode" });
  });

  it("une facture qui ne ferme pas : les montants sont « à vérifier », l'émetteur non", () => {
    const faux = normaliserMontants(
      { bases: [{ ht: "1 234,560", taux: "0.19" }], tva: "234,566", ttc: "2 000,000" },
      P,
    );
    const e = etats(pilote({ montants: faux }));
    assert.deepEqual(e["totals.vat"], { etat: "a_verifier", raison: "ne_ferme_pas" });
    assert.equal(e["issuer"]?.etat, "prouve");
  });

  it("une vente dont le matricule de l'émetteur est celui du dossier : l'émetteur est recoupé", () => {
    const e = etats(
      pilote({
        documentKind: "facture_vente",
        emetteur: { nom: "ALGORIA FACTORY SARL", identifiantFiscal: "1856324K/A/M/000" },
        destinataire: { nom: "CLIENT SA", identifiantFiscal: "1234567B/B/M/000" },
      }),
    );
    assert.deepEqual(e["issuer"], { etat: "prouve", preuve: "matricule" });
  });

  it("sans la confiance des seuls jetons (jugement d'avant), la prudence reste : à vérifier", () => {
    const sansJetons = pilote();
    delete sansJetons.confianceDesJetons;
    assert.deepEqual(etats(sansJetons)["issuer"], {
      etat: "a_verifier",
      raison: "lecture_peu_sure",
    });
    assert.equal(confiance(sansJetons).preuves["globale"], null);
  });

  it("le seuil de réserve vient du contexte, pas du contrôle", () => {
    const e = etats(pilote(), { ...CONTEXTE, seuilConfianceReserve: 0.99 });
    assert.deepEqual(e["issuer"], { etat: "a_verifier", raison: "lecture_peu_sure" });
  });

  it("une anomalie (champ sous le seuil bloquant) garde son statut et dit les états", () => {
    const p = pilote({
      confianceParChamp: { ...toutA(0.5), issuer: 0.2 },
      confianceDesJetons: { ...toutA(0.98), issuer: 0.2 },
    });
    const c = confiance(p);
    assert.equal(c.statut, "anomalie");
    assert.deepEqual((c.preuves["etats"] as Etats)["issuer"], {
      etat: "a_verifier",
      raison: "lecture_peu_sure",
    });
  });

  it("un nom d'émetteur corrigé au crayon est prouvé et ne bloque plus la pièce (3 décembre 2026)", () => {
    const malLu = {
      confianceParChamp: { ...toutA(0.98), issuer: 0.1 },
      confianceDesJetons: { ...toutA(0.98), issuer: 0.1 },
    };
    // sans correction : l'émetteur lu à 0,1 bloque la pièce
    assert.equal(confiance(pilote(malLu)).statut, "anomalie");
    // corrigé par la personne : prouvé par elle, plus rien à relire, la pièce ne bloque plus
    assert.equal(
      confiance(pilote({ ...malLu, donnesParLaPersonne: ["issuer"] })).statut,
      "conforme",
    );
  });
});
