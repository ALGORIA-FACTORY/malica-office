/**
 * Ce que la lecture apprend d'une pièce validée — le calcul, sans base.
 *
 * Décision du 9 décembre 2026 : la base n'apprend qu'après l'accord du comptable, et ce qu'elle
 * apprend est une position dans le plan de jetons, jamais une valeur (R2).
 *
 *   node --experimental-strip-types --test src/fabrique/apprendre-de-l-accord.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DeviseLue } from "@malica/socle/montant-imprime";

import { lecture } from "../scan/lecture-d-essai.ts";

import {
  ceQueLaPieceApprend,
  cleDuFormat,
  type EntreeDeLAccord,
  type Tranche,
} from "./apprendre-de-l-accord.ts";

/** Le dinar d'essai : trois décimales, la virgule imprimée. */
const DINAR: DeviseLue = { code: "TND", decimales: 3, separateurDecimal: ",", marques: [] };

const PROUVES = [
  "issuer",
  "document_date",
  "totals.base_ht",
  "totals.vat",
  "totals.ttc",
  "references.matricule_fiscal",
];

function entree(
  opts: {
    etats?: Record<string, string> | null;
    tranches?: Record<string, Tranche>;
    corriges?: Record<string, string>;
    matricule?: string | null;
    lu?: Parameters<typeof lecture>[0];
    ecriture?: EntreeDeLAccord["ecriture"];
  } = {},
): EntreeDeLAccord {
  const l = lecture(opts.lu);
  return {
    ecriture: opts.ecriture ?? null,
    codesDesDroitsLus: l.extract.other_charges.map((c) => c.code),
    documentKind: "facture_achat",
    tokens: l.tokens,
    citations: l.citations.map((c) => ({
      field: c.field,
      page: c.page,
      ordinal: c.ordinal,
      ordinalEnd: null,
    })),
    etats:
      opts.etats === null
        ? null
        : Object.fromEntries(
            Object.entries(
              opts.etats ?? Object.fromEntries(PROUVES.map((c) => [c, "prouve"] as const)),
            ).map(([c, etat]) => [c, { etat }]),
          ),
    tranches: new Map(Object.entries(opts.tranches ?? {})),
    corriges: new Map(Object.entries(opts.corriges ?? {})),
    matricule: opts.matricule === undefined ? "1234567B/B/M/000" : opts.matricule,
    devise: DINAR,
  };
}

describe("ce que la lecture apprend d'une pièce validée", () => {
  it("le format est la nature et le matricule de l'émetteur, sans séparateurs", () => {
    assert.equal(cleDuFormat("facture_achat", "1234567b/b/m/000"), "facture_achat:1234567BBM000");
    assert.equal(cleDuFormat("facture_achat", " / "), null);
    assert.equal(cleDuFormat(null, "1234567B/B/M/000"), null);
  });

  it("un champ prouvé apprend sa citation : des positions, aucune valeur", () => {
    const b = ceQueLaPieceApprend(entree());
    assert.ok(b.apprend);
    assert.equal(b.signatureCle, "facture_achat:1234567BBM000");
    assert.equal(b.provenance, "validation_humaine");
    assert.deepEqual(b.champs["totals.ttc"], { page: 1, ordinal: 11, ordinalEnd: 12 });
    assert.deepEqual(b.champs["issuer"], { page: 1, ordinal: 1, ordinalEnd: 2 });
    assert.deepEqual(b.champs["totals.vat"], { page: 1, ordinal: 9 });
    // R2 : l'exemple ne porte que des pages et des ordinaux.
    const texte = JSON.stringify(b.champs);
    for (const valeur of ["1470", "234", "FOURNISSEUR", "1234567"])
      assert.ok(!texte.includes(valeur), valeur);
  });

  it("sans matricule lisible, ou matricule à vérifier, rien n'est appris", () => {
    assert.deepEqual(ceQueLaPieceApprend(entree({ matricule: null })), {
      apprend: false,
      raison: "sans_format",
    });
    assert.deepEqual(
      ceQueLaPieceApprend(entree({ etats: { "references.matricule_fiscal": "a_verifier" } })),
      { apprend: false, raison: "sans_format" },
    );
  });

  it("un champ laissé « à vérifier » ou seulement cité n'est pas appris", () => {
    const b = ceQueLaPieceApprend(
      entree({ etats: { "totals.ttc": "prouve", "totals.vat": "a_verifier", issuer: "cite" } }),
    );
    assert.ok(b.apprend);
    assert.deepEqual(Object.keys(b.champs), ["totals.ttc"]);
    assert.equal(b.ecartes["totals.vat"], "non_prouve");
    assert.equal(b.ecartes["issuer"], "non_prouve");
  });

  it("un jugement d'avant les états n'apprend que ce qu'une personne a confirmé", () => {
    const b = ceQueLaPieceApprend(
      entree({ etats: null, tranches: { "totals.vat": { valeur: "234.566", confirme: true } } }),
    );
    assert.ok(b.apprend);
    assert.deepEqual(Object.keys(b.champs), ["totals.vat"]);
    assert.equal(b.provenance, "validation_humaine");
  });

  it("rien de prouvé ni de confirmé : rien à apprendre", () => {
    assert.deepEqual(ceQueLaPieceApprend(entree({ etats: {} })), {
      apprend: false,
      raison: "rien_a_designer",
    });
  });

  it("un montant corrigé apprend le seul endroit du plan qui l'imprime", () => {
    // Le solveur s'était trompé de jetons : la personne retient le TTC imprimé.
    const b = ceQueLaPieceApprend(
      entree({
        etats: {},
        tranches: { "totals.ttc": { valeur: "1470.126", confirme: false } },
      }),
    );
    assert.ok(b.apprend);
    assert.equal(b.provenance, "correction_humaine");
    assert.deepEqual(b.champs["totals.ttc"], { page: 1, ordinal: 11, ordinalEnd: 12 });
  });

  it("une valeur corrigée introuvable, ou imprimée deux fois, n'apprend rien", () => {
    const introuvable = ceQueLaPieceApprend(
      entree({ tranches: { "totals.ttc": { valeur: "9999.999", confirme: false } } }),
    );
    assert.ok(introuvable.apprend);
    assert.equal(introuvable.ecartes["totals.ttc"], "introuvable");
    assert.equal(introuvable.provenance, "validation_humaine");

    // La TVA et le timbre impriment le même montant : on ne choisit pas.
    const ambigu = ceQueLaPieceApprend(
      entree({
        lu: { tva: "1,000" },
        tranches: { "totals.vat": { valeur: "1.000", confirme: false } },
      }),
    );
    assert.ok(ambigu.apprend);
    assert.equal(ambigu.ecartes["totals.vat"], "ambigu");
  });

  /** Ce que l'écriture validée dit : les codes sont ceux de la lecture d'essai. */
  const valide = (droits: Record<string, string>, codesDeTaux = ["TVA19"]) => ({
    droits: new Map(Object.entries(droits)),
    codesDeTaux,
  });
  const TIMBRE = lecture().extract.other_charges[0]!.code;

  it("le timbre et le code de taux viennent de l'écriture validée", () => {
    const b = ceQueLaPieceApprend(entree({ ecriture: valide({ [TIMBRE]: "1" }) }));
    assert.ok(b.apprend);
    assert.deepEqual(b.droits, { [TIMBRE]: { page: 1, ordinal: 10 } });
    assert.deepEqual(b.codesDeTaux, ["TVA19"]);
  });

  it("un droit que l'écriture n'a pas retenu ne s'apprend pas, même lu", () => {
    const b = ceQueLaPieceApprend(entree({ ecriture: valide({}, []) }));
    assert.ok(b.apprend);
    assert.deepEqual(b.droits, {});
    assert.deepEqual(b.codesDeTaux, []);
  });

  it("un droit lu 7,000 et validé 1,000 n'apprend pas l'endroit mal lu", () => {
    const b = ceQueLaPieceApprend(
      entree({ lu: { timbre: "7,000" }, ecriture: valide({ [TIMBRE]: "1" }) }),
    );
    assert.ok(b.apprend);
    assert.deepEqual(b.droits, {});
    assert.equal(b.ecartes[`other_charges[${TIMBRE}].amount`], "introuvable");
  });

  it("un droit que le comptable a ajouté s'apprend là où il est seul imprimé", () => {
    const e = entree({ lu: { fodec: "12,346" }, ecriture: valide({ FODEC: "12.346" }) });
    const b = ceQueLaPieceApprend({ ...e, codesDesDroitsLus: [TIMBRE] });
    assert.ok(b.apprend);
    assert.deepEqual(b.droits, { FODEC: { page: 1, ordinal: 13 } });
  });

  it("une valeur que l'OCR a mal lue d'un signe apprend l'endroit cité", () => {
    const appris = (valeur: string, lu: string) => {
      const b = ceQueLaPieceApprend(
        entree({
          tranches: { "totals.vat": { valeur, confirme: false } },
          corriges: { "totals.vat": lu },
        }),
      );
      assert.ok(b.apprend);
      return b;
    };
    // Un signe changé, un signe avalé, un signe en trop : la place était bonne.
    for (const valeur of ["234.568", "2345.667", "23.456"]) {
      const b = appris(valeur, "234,566");
      assert.deepEqual(b.champs["totals.vat"], { page: 1, ordinal: 9 }, valeur);
      assert.equal(b.provenance, "correction_humaine");
    }
    // Deux signes : ce peut être un autre endroit de la pièce. Rien ne s'apprend.
    assert.equal(appris("234.588", "234,566").ecartes["totals.vat"], "introuvable");
    // Un seul signe de part et d'autre, différent : rien en commun, rien ne s'apprend.
    assert.equal(appris("7", "3").ecartes["totals.vat"], "introuvable");
  });

  it("un nom corrigé se retrouve mot pour mot ; une date dite ne se cherche pas", () => {
    const b = ceQueLaPieceApprend(
      entree({
        etats: {},
        tranches: {
          issuer: { valeur: "Fournisseur  sa", confirme: false },
          document_date: { valeur: "2026-01-02", confirme: false },
        },
      }),
    );
    assert.ok(b.apprend);
    assert.deepEqual(b.champs["issuer"], { page: 1, ordinal: 1, ordinalEnd: 2 });
    assert.equal(b.ecartes["document_date"], "date_dite");
    assert.equal(b.provenance, "correction_humaine");
  });
});
