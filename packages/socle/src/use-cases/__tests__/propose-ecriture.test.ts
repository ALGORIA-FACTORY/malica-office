/**
 * Les épreuves de l'écriture proposée — de la pièce lue à l'écriture que le comptable voit.
 *
 * Garantissent que `buildProposal` produit un libellé qui identifie l'opération sans
 * montant ni référence inventée ; qu'un acheteur non assujetti ne déduit pas la TVA (elle
 * rejoint la charge, au prorata et au millime près quand l'achat est ventilé, et les droits
 * au coût suivent) ; que les seuils de confiance et les décimales viennent de l'appelant,
 * et que sans décimales on REFUSE de proposer plutôt que de se replier sur deux (R4).
 * Une devise imprévue se propose très bien dès que le pack dit son échelle (R5).
 */
import { describe, expect, it } from "vitest";

import { factureAchatSimple, factureVenteSimple, TAX_RATES_TN } from "../../__tests__/fixtures.ts";
import type { AccountMapping, TaxRate } from "../../ports/repositories.ts";
import { buildProposal } from "../propose-ecriture.ts";

const taxRates: TaxRate[] = TAX_RATES_TN.map((r) => ({
  code: r.code,
  label: r.label,
  rate: r.rate,
  validFrom: r.valid_from,
  validTo: r.valid_to,
  jurisdiction: r.jurisdiction,
}));

const mappings: AccountMapping[] = [
  {
    documentKind: "facture_achat",
    taxCode: null,
    mainAccount: "6071",
    vatAccount: "43661",
    counterpartyAccount: "4011",
    // Le journal vient du pack : son absence fait REFUSER la proposition (R4).
    journalCode: "ACH",
  },
  {
    documentKind: "facture_vente",
    taxCode: null,
    mainAccount: "7071",
    vatAccount: "43671",
    counterpartyAccount: "4111",
    // Le journal vient du pack : son absence fait REFUSER la proposition (R4).
    journalCode: "ACH",
  },
];

/**
 * Les décimales sont EXIGÉES depuis le 11 octobre 2026 : une table de six
 * codes devise vivait dans le Socle, avec un repli implicite à 2, et quatre
 * écrans l'appelaient. R4 l'interdit, et son corollaire interdit le repli —
 * une juridiction à 2 décimales affichait un dinar pour un millime, sans
 * aucune erreur.
 *
 * Ce helper les passe donc, comme le fait l'appelant réel.
 */
function proposer(payload: unknown) {
  return buildProposal({
    pieceId: "11111111-1111-1111-1111-111111111111",
    payload,
    taxRates,
    mappings,
    currency: "TND",
    parametres: { decimals: 3, confianceReserve: 0.7, confianceBloquante: 0.4 },
  });
}

describe("l'écriture proposée", () => {
  it("porte un libellé qui identifie l'opération sans ouvrir la pièce", () => {
    // Il portait le seul nom de l'émetteur : deux factures du même fournisseur
    // dans le même mois donnaient deux écritures indiscernables en balance.
    expect(proposer(factureAchatSimple()).libelle).toBe(
      "Achat — Fournisseur SARL — Réf. F-2026-042 du 15/07/2026",
    );
  });

  it("ne met jamais de montant dans le libellé", () => {
    // Un montant recopié devient faux dès la première correction — c'est la
    // source d'incohérence la plus fréquente dans un grand livre.
    const { libelle, pivot } = proposer(factureAchatSimple());
    expect(pivot.totals.debit).toBeTruthy();
    expect(libelle).not.toContain(pivot.totals.debit);
    expect(libelle).not.toMatch(/TND|DT/);
  });

  it("omet la référence absente au lieu d'inventer", () => {
    expect(proposer(factureVenteSimple()).libelle).toBe("Vente — du 10/07/2026");
  });
});

describe("un acheteur non assujetti ne déduit pas la TVA (ANO-LIVE-001)", () => {
  const nonDeductible = (payload: unknown) =>
    buildProposal({
      pieceId: "11111111-1111-1111-1111-111111111111",
      payload,
      taxRates,
      mappings,
      currency: "TND",
      parametres: { decimals: 3, confianceReserve: 0.7, confianceBloquante: 0.4 },
      tvaNonDeductible: true,
    });

  it("la TVA payée rejoint la charge, et aucun compte de TVA n'est débité", () => {
    const deductible = proposer(factureAchatSimple());
    const charge = (l: { account_code: string }) => l.account_code === "6071";
    const tva = (l: { account_code: string }) => l.account_code === "43661";
    const ht = deductible.lignes.find(charge)!.debit;
    const montantTva = deductible.lignes.find(tva)!.debit;

    const r = nonDeductible(factureAchatSimple());
    expect(r.lignes.some(tva)).toBe(false);
    expect(Number(r.lignes.find(charge)!.debit)).toBeCloseTo(Number(ht) + Number(montantTva), 3);
    // Toujours équilibrée : même total au débit et au crédit.
    const somme = (k: "debit" | "credit") => r.lignes.reduce((s, l) => s + Number(l[k]), 0);
    expect(somme("debit")).toBeCloseTo(somme("credit"), 3);
  });

  it("un achat ventilé : la TVA rejoint chaque charge au prorata, au millime près", () => {
    // 1 000 HT à 19 % ventilés 600 / 400 : 190 de TVA, 114 et 76.
    const r = buildProposal({
      pieceId: "11111111-1111-1111-1111-111111111111",
      payload: factureAchatSimple(),
      taxRates,
      mappings,
      currency: "TND",
      parametres: { decimals: 3, confianceReserve: 0.7, confianceBloquante: 0.4 },
      tvaNonDeductible: true,
      ventilationDesBases: [
        [
          { account_code: "622", montant: "600.000" },
          { account_code: "613", montant: "400.000" },
        ],
      ],
    });
    expect(r.lignes.some((l) => l.account_code === "43661")).toBe(false);
    expect(
      r.lignes
        .filter((l) => l.account_code === "622" || l.account_code === "613")
        .map((l) => [l.account_code, l.debit]),
    ).toEqual([
      ["622", "714.000"],
      ["613", "476.000"],
    ]);
  });

  it("un droit au coût suit les charges ventilées, au prorata, sans 601 orphelin", () => {
    const avecFodec = {
      ...factureAchatSimple(),
      other_charges: [{ code: "FODEC", label: "FODEC", amount: "10.000" }],
      totals: { base_ht: "1000.000", vat: "190.000", ttc: "1200.000" },
    };
    const r = buildProposal({
      pieceId: "11111111-1111-1111-1111-111111111111",
      payload: avecFodec,
      taxRates,
      mappings,
      fiscalCharges: [
        {
          code: "FODEC",
          label: "FODEC",
          documentKind: "facture_achat",
          accountCode: "6652",
          fixedAmount: null,
          taxable: false,
          legalReference: null,
        },
      ],
      droitsAuCout: ["FODEC"],
      currency: "TND",
      parametres: { decimals: 3, confianceReserve: 0.7, confianceBloquante: 0.4 },
      ventilationDesBases: [
        [
          { account_code: "622", montant: "600.000" },
          { account_code: "613", montant: "400.000" },
        ],
      ],
    });
    expect(r.lignes.some((l) => l.account_code === "6071" || l.account_code === "6652")).toBe(
      false,
    );
    const somme = (compte: string) =>
      r.lignes
        .filter((l) => l.account_code === compte)
        .reduce((t, l) => t + Number(l.debit), 0)
        .toFixed(3);
    expect([somme("622"), somme("613")]).toEqual(["606.000", "404.000"]);
  });

  it("une vente ne bouge pas : il n'y a rien à déduire", () => {
    expect(nonDeductible(factureVenteSimple()).lignes).toEqual(
      proposer(factureVenteSimple()).lignes,
    );
  });
});

describe("un bien inscrit à l'actif : sa TVA et son fournisseur ont leurs comptes", () => {
  const immobilisation = { comptes: ["2282"], compteTva: "43662", compteTiers: "4041" };
  const acheter = (plus: Partial<Parameters<typeof buildProposal>[0]>) =>
    buildProposal({
      pieceId: "11111111-1111-1111-1111-111111111111",
      payload: factureAchatSimple(),
      taxRates,
      mappings,
      currency: "TND",
      parametres: { decimals: 3, confianceReserve: 0.7, confianceBloquante: 0.4 },
      immobilisation,
      ...plus,
    }).lignes.map((l) => [l.account_code, l.debit, l.credit]);

  it("tout l'achat : 2282, TVA 43662, fournisseur 4041", () => {
    expect(acheter({ compteDeNature: "2282" })).toEqual([
      ["2282", "1000.000", "0"],
      ["43662", "190.000", "0"],
      ["4041", "0", "1190.000"],
    ]);
  });

  it("une facture mêlée : la TVA se partage au prorata, au millime près, le fournisseur reste un", () => {
    expect(
      acheter({
        ventilationDesBases: [
          [
            { account_code: "2282", montant: "333.333" },
            { account_code: "606", montant: "666.667" },
          ],
        ],
      }),
    ).toEqual([
      ["2282", "333.333", "0"],
      ["606", "666.667", "0"],
      ["43662", "63.333", "0"],
      ["43661", "126.667", "0"],
      ["4011", "0", "1190.000"],
    ]);
  });

  it("sans TVA déductible, elle est dans le coût du bien", () => {
    expect(acheter({ compteDeNature: "2282", tvaNonDeductible: true })).toEqual([
      ["2282", "1190.000", "0"],
      ["4041", "0", "1190.000"],
    ]);
  });

  it("un achat sans bien à l'actif ne bouge pas", () => {
    expect(acheter({}).map(([compte]) => compte)).toEqual(["6071", "43661", "4011"]);
  });
});

describe("les paramètres viennent du paramétrage daté, quand l'appelant les donne (3B-6)", () => {
  const parametres = { decimals: 3, confianceReserve: 0.7, confianceBloquante: 0.4 };

  it("les seuils de confiance sont ceux de l'appelant, pas 0,7 et 0,4 en dur", () => {
    const payload = { ...factureAchatSimple(), field_confidence: { overall: 0.9 } };
    expect(proposer(payload).pivot.approvable).toBe(true);
    const severe = buildProposal({
      pieceId: "11111111-1111-1111-1111-111111111111",
      payload,
      taxRates,
      mappings,
      currency: "TND",
      parametres: { decimals: 3, confianceReserve: 0.99, confianceBloquante: 0.95 },
    });
    expect(severe.pivot.approvable).toBe(false);
  });

  it("les décimales viennent du pack, et sans elles on REFUSE de proposer", () => {
    /*
     * Cette épreuve comparait jadis la table de devises au paramètre, et
     * attendait deux décimales pour une devise inconnue : elle figeait donc
     * le repli implicite.
     *
     * La table est supprimée depuis le 11 octobre 2026. Ce qui compte
     * désormais est plus fort : sans décimales, on ne propose RIEN. Une
     * proposition dont on ne sait pas lire les montants vaut moins qu'une
     * erreur à l'appel — R4, corollaire : pas de repli implicite, parce
     * qu'un résultat plausible et faux est la pire forme d'erreur.
     */
    const payload = { ...factureAchatSimple(), currency: "XYZ" };
    expect(() =>
      buildProposal({
        pieceId: "11111111-1111-1111-1111-111111111111",
        payload,
        taxRates,
        mappings,
        currency: "XYZ",
        // @ts-expect-error — l'absence de paramètres est désormais un refus
        // du TYPE autant que de l'exécution : c'est la garantie la plus forte.
        parametres: undefined,
      }),
    ).toThrow();

    // Et une devise que personne n'avait prévue se propose très bien, dès
    // lors que le pack dit son échelle. C'est R5 : un pack, pas un fork.
    const avecParametres = buildProposal({
      pieceId: "11111111-1111-1111-1111-111111111111",
      payload,
      taxRates,
      mappings,
      currency: "XYZ",
      parametres,
    });
    expect(avecParametres.lignes[0]!.debit).toMatch(/\.\d{3}$/);
  });
});
