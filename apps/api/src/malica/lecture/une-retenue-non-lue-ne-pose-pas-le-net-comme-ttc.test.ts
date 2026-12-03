/**
 * Un net à payer dont la retenue n'est pas lue ne se pose pas comme TTC.
 *
 * ================================================================== POURQUOI
 *
 * Rejeu OCR réel du 2 décembre 2026 (norvaline/014, jeu mensuel fictif) : l'OCR lit la retenue
 * « 145.882 » avec un point. Lue seule elle a deux valeurs (145,882 ou 145 882,000) et la retenue
 * sortait sans valeur (`SEPARATEUR_AMBIGU`) — mais le total désigné, qui est alors le NET à payer
 * (« 9 579,617 »), sortait quand même en `totals.ttc`. Une valeur fausse, portée comme TTC :
 * HT + TVA + timbre font 9 725,499, pas 9 579,617.
 *
 * ================================================================ CE QUI SE TIENT
 *
 * - Quand l'arithmétique de la facture ferme avec UNE seule lecture de la retenue, elle la décide
 *   (`DECIDE_PAR_ARITHMETIQUE`) : le net et la retenue sont portés, comme avant.
 * - Quand la retenue est désignée mais ne se lit pas — illisible, ou ambiguë sans que l'arithmétique
 *   ferme —, le net n'est PAS porté comme TTC : `totals.ttc` reste vide, et un drapeau dit pourquoi.
 *   Le jugement relit les textes imprimés cités, il n'en dépend pas.
 * - Sans retenue désignée, le total désigné est le TTC : rien ne change.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { devisesDEssai } from "../../scan/devise-d-essai.ts";

import { buildExtractFromTokenPlan } from "./read-piece.ts";
import type { PageToken, TokenRef } from "./token-plan.ts";
import type { VisionSelection } from "./vision.ts";

const jeton = (ordinal: number, texte: string, colonne: number, y: number): PageToken => ({
  page: 1,
  ordinal,
  text: texte,
  x0: 0.05 + colonne * 0.25,
  y0: y,
  x1: 0.05 + colonne * 0.25 + texte.length * 0.012,
  y1: y + 0.014,
});
const ref = (ordinal: number): TokenRef => ({ page: 1, ordinal });

/** 8 171,848 HT + 1 552,651 TVA + 1,000 timbre = 9 725,499 ; moins 145,882 de retenue : 9 579,617. */
function piece(retenueImprimee: string, net: string): PageToken[] {
  return [
    jeton(0, "Total HT", 0, 0.66),
    jeton(1, "8 171,848", 2, 0.66),
    jeton(2, "TVA", 0, 0.69),
    jeton(3, "1 552,651", 2, 0.69),
    jeton(4, "Timbre", 0, 0.72),
    jeton(5, "1,000", 2, 0.72),
    jeton(6, "Retenue à la source", 0, 0.75),
    jeton(7, retenueImprimee, 2, 0.75),
    jeton(8, "Net à payer", 0, 0.78),
    jeton(9, net, 2, 0.78),
  ];
}

function lire(tokens: PageToken[], avecRetenue = true) {
  const lu = buildExtractFromTokenPlan({
    tokens,
    selection: {
      issuer: null,
      document_date: null,
      currency: "TND",
      document_kind: "facture_achat",
      lines: [],
      articles: [],
      other_charges: [{ code: "DROIT_TIMBRE", amount: ref(5) }],
      references: {},
      overall_confidence: 0.5,
      totals: {
        base_ht: ref(1),
        vat: ref(3),
        ttc: ref(9),
        ...(avecRetenue ? { withholding: ref(7) } : {}),
      },
      ...(avecRetenue ? { withholding_sign: "deducted" } : {}),
    } as unknown as VisionSelection,
    ...devisesDEssai(3),
    matriculeDossier: null,
  });
  return {
    totaux: lu.extract["totals"] as { ttc: string | null; withholding?: string },
    lignes: lu.extract["lines"] as Array<{ vat_amount: string; ttc: string }>,
    drapeaux: lu.flags.map((f) => `${f.field}:${f.code}`),
    detail: (champ: string, code: string) =>
      lu.flags.find((f) => f.field === champ && f.code === code)?.detail ?? null,
    citations: lu.citations.map((c) => c.field),
  };
}

describe("un net dont la retenue n'est pas lue ne se pose pas comme TTC", () => {
  it("la retenue lue avec un point, que l'arithmétique ferme : décidée, le net et la retenue sont portés", () => {
    const r = lire(piece("145.882", "9 579,617"));
    assert.equal(r.totaux.withholding, "145.882");
    assert.equal(r.totaux.ttc, "9579.617");
    assert.ok(r.drapeaux.includes("totals.withholding:DECIDE_PAR_ARITHMETIQUE"));
  });

  it("la retenue ambiguë et un net qui ne ferme avec aucune lecture : le net n'est pas posé comme TTC", () => {
    const r = lire(piece("145.882", "9 579,000"));
    assert.equal(r.totaux.withholding, undefined);
    assert.equal(r.totaux.ttc, null);
    assert.ok(r.drapeaux.includes("totals.withholding:SEPARATEUR_AMBIGU"));
    assert.match(
      String(r.detail("totals.ttc", "ARITHMETIQUE_INCOHERENTE")),
      /net.*retenue.*pas lue/u,
    );
  });

  it("la retenue illisible : le net n'est pas posé comme TTC", () => {
    const r = lire(piece("1x5,88z", "9 579,617"));
    assert.equal(r.totaux.withholding, undefined);
    assert.equal(r.totaux.ttc, null);
    assert.ok(r.drapeaux.some((d) => d.startsWith("totals.ttc:")));
  });

  it("la citation du total reste : le jugement relit le texte imprimé, il ne dépend pas du porté", () => {
    const r = lire(piece("145.882", "9 579,000"));
    assert.ok(r.citations.includes("totals.ttc"));
  });

  it("sans retenue désignée, le total désigné est le TTC : rien ne change", () => {
    const r = lire(
      [
        jeton(0, "Total HT", 0, 0.66),
        jeton(1, "8 171,848", 2, 0.66),
        jeton(2, "TVA", 0, 0.69),
        jeton(3, "1 552,651", 2, 0.69),
        jeton(4, "Timbre", 0, 0.72),
        jeton(5, "1,000", 2, 0.72),
        jeton(6, "Total TTC", 0, 0.75),
        jeton(7, "9 725,499", 2, 0.75),
        jeton(8, "Net à payer", 0, 0.78),
        jeton(9, "9 579,617", 2, 0.78),
      ],
      false,
    );
    // Le total désigné est le jeton 9 : sans retenue désignée, le moteur ne devine pas qu'il est un net.
    assert.equal(r.totaux.ttc, "9579.617");
  });

  it("une TVA absente n'est pas déduite d'un net : TVA = TTC − HT supposerait un TTC", () => {
    const tokens = piece("145.882", "9 579,000");
    const lu = buildExtractFromTokenPlan({
      tokens,
      selection: {
        issuer: null,
        document_date: null,
        currency: "TND",
        document_kind: "facture_achat",
        lines: [],
        articles: [],
        other_charges: [{ code: "DROIT_TIMBRE", amount: ref(5) }],
        references: {},
        overall_confidence: 0.5,
        totals: { base_ht: ref(1), vat: null, ttc: ref(9), withholding: ref(7) },
        withholding_sign: "deducted",
      } as unknown as VisionSelection,
      ...devisesDEssai(3),
      matriculeDossier: null,
    });
    assert.equal((lu.extract["totals"] as { vat: string | null }).vat, null);
    assert.ok(
      !lu.flags.some((f) => f.field === "lines[0].vat_amount" && f.code === "DERIVED_BY_SOCLE"),
    );
  });
});
