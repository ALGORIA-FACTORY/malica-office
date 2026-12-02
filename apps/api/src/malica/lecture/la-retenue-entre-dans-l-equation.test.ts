/**
 * La retenue entre dans l'équation du total avec le sens que la GRILLE lui donne.
 *
 * ================================================================== POURQUOI
 *
 * Rejeu du 1er décembre 2026 (jeu mensuel fictif, 12 factures à retenue lisibles) : depuis que la
 * retenue imprimée se lit (variantes M06 à M13 de la grille `facture`), 10 factures sur 12
 * sortaient avec un faux drapeau — « base_ht + vat + other_charges + withholding donne 38728.830,
 * la pièce porte 37584.136 ». L'équation du total additionnait la retenue avec son signe
 * imprimé, « imprimée en négatif, elle retranche » : une retenue imprimée SANS signe (la forme
 * courante) était donc ajoutée au lieu d'être retranchée, et le net ne se fermait jamais.
 *
 * ================================================================ CE QUI SE TIENT
 *
 * - Le sens vient de la preuve de variante, jamais d'une supposition sur le montant : la
 *   sélection porte `withholding_sign`, posé par le sudoku d'après la grille.
 *     « deducted » : la variante retranche le montant imprimé (« net = TTC − retenue »,
 *                    montant imprimé sans signe) ;
 *     « printed »  : la variante additionne le montant avec son signe imprimé (« net = TTC +
 *                    retenue », retenue imprimée en négatif).
 * - Le sens ne change pas ce que la pièce porte : `totals.withholding` reste le montant imprimé,
 *   `totals.ttc` reste le net (convention « le total est le net qu'elle laisse »).
 * - Une vraie incohérence se lève toujours : un net que HT + TVA + droits − retenue ne ferme pas
 *   porte son drapeau, quel que soit le sens.
 * - La convention « le total est le net » n'est pas une erreur de l'aval : le jugement des montants
 *   (`normaliserMontants`) relit la retenue en valeur absolue et rend le DÛ avant retenue
 *   (`montants.ttc`), qui est ce que l'écriture, l'avoir et la file lisent. Le test du bas le
 *   pose sur une retenue sans signe.
 * - Sans sens (une sélection du modèle, aucune preuve de grille), la retenue s'ajoute avec son
 *   signe imprimé, comme avant : le moteur ne devine pas le sens d'un montant.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { deviseDEssai, devisesDEssai } from "../../scan/devise-d-essai.ts";
import { normaliserMontants } from "../../scan/normaliser-montants.ts";

import { buildExtractFromTokenPlan } from "./read-piece.ts";
import type { PageToken, TokenRef } from "./token-plan.ts";
import type { VisionSelection } from "./vision.ts";

const DINAR = 3;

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

/** HT 400,000 + TVA 76,000 + timbre 1,000 = 477,000 ; retenue 3 % de 477,000 = 14,310. */
function piece(retenueImprimee: string, net: string): PageToken[] {
  return [
    jeton(0, "Total HT", 0, 0.66),
    jeton(1, "400,000", 2, 0.66),
    jeton(2, "TVA", 0, 0.69),
    jeton(3, "76,000", 2, 0.69),
    jeton(4, "Timbre", 0, 0.72),
    jeton(5, "1,000", 2, 0.72),
    jeton(6, "Retenue à la source", 0, 0.75),
    jeton(7, retenueImprimee, 2, 0.75),
    jeton(8, "Net à payer", 0, 0.78),
    jeton(9, net, 2, 0.78),
  ];
}

function lire(tokens: PageToken[], sens: "deducted" | "printed" | undefined) {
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
      totals: { base_ht: ref(1), vat: ref(3), ttc: ref(9), withholding: ref(7) },
      ...(sens ? { withholding_sign: sens } : {}),
    } as unknown as VisionSelection,
    ...devisesDEssai(DINAR),
    matriculeDossier: null,
  });
  return {
    totaux: lu.extract["totals"] as { ttc: string; withholding: string },
    arithmetique: lu.flags
      .filter((f) => f.code === "ARITHMETIQUE_INCOHERENTE")
      .map((f) => `${f.field} : ${f.detail}`),
  };
}

describe("la retenue entre dans l'équation avec le sens de la grille", () => {
  it("imprimée sans signe, la variante la retranche : le net se ferme", () => {
    const { totaux, arithmetique } = lire(piece("14,310", "462,690"), "deducted");
    assert.deepEqual(arithmetique, []);
    assert.equal(totaux.withholding, "14.310", "la retenue reste le montant imprimé");
    assert.equal(totaux.ttc, "462.690", "le total est le net qu'elle laisse (convention)");
  });

  it("imprimée en négatif, la variante l'additionne avec son signe : le net se ferme", () => {
    const { totaux, arithmetique } = lire(piece("-14,310", "462,690"), "printed");
    assert.deepEqual(arithmetique, []);
    assert.equal(totaux.withholding, "-14.310");
    assert.equal(totaux.ttc, "462.690");
  });

  it("sans sens (aucune preuve de grille), le signe imprimé décide, comme avant", () => {
    assert.deepEqual(lire(piece("-14,310", "462,690"), undefined).arithmetique, []);
  });

  it("une vraie incohérence se lève : le net ne se ferme pas, quel que soit le sens", () => {
    const retranchee = lire(piece("14,310", "462,000"), "deducted").arithmetique;
    assert.equal(retranchee.length, 1);
    assert.match(retranchee[0]!, /^totals\.ttc : .* donne 462\.690, la pièce porte 462\.000$/u);

    const signee = lire(piece("-14,310", "462,000"), "printed").arithmetique;
    assert.equal(signee.length, 1);
    assert.match(signee[0]!, /donne 462\.690, la pièce porte 462\.000$/u);
  });

  it("le sens est celui de la grille, pas celui du montant : un montant positif lu « signé » ne se ferme pas", () => {
    // La grille dit « additionné avec son signe » : 477,000 + 14,310 = 491,310, pas 462,690.
    const { arithmetique } = lire(piece("14,310", "462,690"), "printed");
    assert.equal(arithmetique.length, 1);
    assert.match(arithmetique[0]!, /donne 491\.310, la pièce porte 462\.690$/u);
  });

  it("le drapeau dit ce que l'équation a fait de la retenue", () => {
    const [drapeau] = lire(piece("14,310", "462,000"), "deducted").arithmetique;
    assert.match(
      drapeau!,
      /^totals\.ttc : totals\.base_ht \+ totals\.vat \+ other_charges\[0\]\.amount − totals\.withholding donne /u,
    );
  });

  it("convention : le total lu est le net, le jugement des montants en rend le dû avant retenue", () => {
    const { totaux } = lire(piece("14,310", "462,690"), "deducted");
    const jugement = normaliserMontants(
      {
        // Écrits comme la pièce les imprime (virgule décimale, trois décimales).
        bases: [{ ht: "400,000", taux: "0.19" }],
        tva: "76,000",
        autres: ["1,000"],
        retenue: totaux.withholding.replace(".", ","),
        ttc: totaux.ttc.replace(".", ","),
      },
      { ...deviseDEssai(DINAR), toleranceMineure: 1 },
    );
    assert.equal(jugement.etat, "tranche", jugement.raison);
    assert.equal(jugement.montants.retenue, 14_310);
    // 400,000 + 76,000 + 1,000 : ce que la facture doit AVANT la retenue, ce que l'écriture porte.
    assert.equal(jugement.montants.ttc, 477_000);
  });
  it("imprimée en négatif, le jugement des montants rend la même retenue et le même dû que sans signe", () => {
    // Rejeu OCR réel du 2 décembre 2026 (norvaline/034, et la note d'honoraires du dirigeant) : la retenue
    // lue « -14,310 » garde son signe dans la lecture ; l'aval (écriture, avoir, file, règlement)
    // lit `montants.retenue`, positive, et `montants.ttc`, le dû avant retenue.
    const rendu = (retenue: string) =>
      normaliserMontants(
        {
          bases: [{ ht: "400,000", taux: "0.19" }],
          tva: "76,000",
          autres: ["1,000"],
          retenue,
          ttc: "462,690",
        },
        { ...deviseDEssai(DINAR), toleranceMineure: 1 },
      );
    const signee = rendu("-14,310");
    const nue = rendu("14,310");
    assert.equal(signee.etat, "tranche", signee.raison);
    assert.equal(signee.montants.retenue, 14_310);
    assert.equal(signee.montants.ttc, 477_000);
    assert.deepEqual(signee.montants, nue.montants);
    assert.equal(signee.totalNonLu, null);
  });
});
