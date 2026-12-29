/**
 * La TVA payée et non déduite entre dans le coût (CTVA art. 9, 10 et 18) : jamais dans un compte de
 * TVA déductible, et la déclaration la montre hors taxe dans ses « Autres indications ».
 */
import { describe, expect, it } from "vitest";

import { computeTva, type DeclarationInput } from "../engines/tva/compute.ts";
import type { AccountMapping, TaxRate } from "../ports/repositories.ts";
import { buildProposal } from "../use-cases/propose-ecriture.ts";
import { lignesDeTaxe, type TvaAuCout } from "../use-cases/tva-non-deductible.ts";

const taux = (code: string, rate: string): TaxRate => ({
  code,
  label: code,
  rate,
  validFrom: "2026-01-01",
  validTo: null,
  jurisdiction: "XX",
});
const TAUX = [taux("T19", "0.1900"), taux("T7", "0.0700"), taux("ND", "0"), taux("EX", "0")];

const IMPUTATIONS: AccountMapping[] = [
  {
    documentKind: "facture_achat",
    taxCode: null,
    mainAccount: "CHARGE",
    vatAccount: "TVA_DED",
    counterpartyAccount: "FOURN",
    journalCode: "ACH",
  },
];

const REGLE = {
  code: "ND",
  libelle: "TVA non déductible",
  motif: "TOURISME",
  exclusions: [],
  prorata: null,
};

/** Une ligne par taux : [code, HT, TVA]. */
const proposer = (
  bases: ReadonlyArray<readonly [string, string, string]>,
  regle: Partial<TvaAuCout>,
  comptes = bases.map(() => [{ account_code: "CHARGE", montant: null as string | null }]),
) => {
  const somme = (i: 1 | 2) => bases.reduce((s, b) => s + Number(b[i]), 0);
  const p = buildProposal({
    pieceId: "piece-essai",
    payload: {
      contract: "extract.v1",
      document_kind: "facture_achat",
      document_date: "2026-09-01",
      currency: "TND",
      issuer: "FOURNISSEUR D'ESSAI",
      lines: bases.map(([code, ht, tva]) => ({
        label: "Achat",
        tax_code: code,
        base_ht: ht,
        vat_amount: tva,
        ttc: (Number(ht) + Number(tva)).toFixed(3),
      })),
      totals: {
        base_ht: somme(1).toFixed(3),
        vat: somme(2).toFixed(3),
        ttc: (somme(1) + somme(2)).toFixed(3),
      },
    },
    taxRates: TAUX,
    mappings: IMPUTATIONS,
    fiscalCharges: [],
    currency: "TND",
    parametres: { decimals: 3, confianceReserve: 0.7, confianceBloquante: 0.4 },
    ventilationDesBases: comptes,
    tvaAuCout: { ...REGLE, ...regle },
  });
  return p.lignes.map((l) =>
    [l.account_code, l.tax_code, Number(l.debit) ? l.debit : `-${l.credit}`, l.motif_tva].filter(
      (x) => x !== undefined,
    ),
  );
};
const exclure = (exclu: string, base: string, account_code = "CHARGE", tax_code = "T19") => ({
  account_code,
  tax_code,
  exclu,
  base,
});

describe("la TVA non déductible entre dans le coût", () => {
  it("un achat exclu : le hors taxe et sa TVA sur la même charge, rien à déduire", () => {
    expect(proposer([["T19", "200.000", "38.000"]], { exclusions: [exclure("1", "1")] })).toEqual([
      ["CHARGE", "ND", "200.000", "TOURISME"],
      ["CHARGE", "ND", "38.000", "TOURISME"],
      ["FOURN", null, "-238.000"],
    ]);
  });

  it("un prorata de 60 % : 114 se déduisent, 76 rejoignent la charge", () => {
    expect(
      proposer([["T19", "1000.000", "190.000"]], {
        prorata: { deductible: "0.6", motif: "PRORATA" },
      }),
    ).toEqual([
      ["CHARGE", "T19", "1000.000"],
      ["CHARGE", "ND", "76.000", "PRORATA"],
      ["TVA_DED", "T19", "114.000"],
      ["FOURN", null, "-1190.000"],
    ]);
  });

  it("une facture mêlée : seule la part exclue garde sa TVA, l'autre taux ne bouge pas", () => {
    expect(
      proposer(
        [
          ["T19", "500.000", "95.000"],
          ["T7", "100.000", "7.000"],
        ],
        { exclusions: [exclure("200000", "500000")] },
      ),
    ).toEqual([
      ["CHARGE", "T19", "300.000"],
      ["CHARGE", "ND", "200.000", "TOURISME"],
      ["CHARGE", "ND", "38.000", "TOURISME"],
      ["CHARGE", "T7", "100.000"],
      ["TVA_DED", "T19", "57.000"],
      ["TVA_DED", "T7", "7.000"],
      ["FOURN", null, "-702.000"],
    ]);
  });

  it("deux comptes, un seul exclu : la TVA suit son compte, au millime près", () => {
    const lignes = proposer(
      [["T19", "100.001", "19.000"]],
      { exclusions: [exclure("33.334", "33.334", "ENTRETIEN")] },
      [
        [
          { account_code: "ENTRETIEN", montant: "33.334" },
          { account_code: "FOURNITURES", montant: "66.667" },
        ],
      ],
    );
    expect(lignes).toEqual([
      ["ENTRETIEN", "ND", "33.334", "TOURISME"],
      ["ENTRETIEN", "ND", "6.333", "TOURISME"],
      ["FOURNITURES", "T19", "66.667"],
      ["TVA_DED", "T19", "12.667"],
      ["FOURN", null, "-119.001"],
    ]);
  });
});

describe("parmi les lignes au coût, celles qui sont la taxe", () => {
  const ligne = (debit: string, motif_tva: string, account_code = "CHARGE", credit = "0") => ({
    account_code,
    libelle: "",
    debit,
    credit,
    tax_code: "ND",
    motif_tva,
  });
  const taxes = (...lignes: Array<ReturnType<typeof ligne>>) => [
    ...lignesDeTaxe(lignes, {
      codes: new Set(["ND"]),
      motifsDeTaxe: new Set(["PRORATA"]),
      taux: ["0.19", "0.07"],
      decimales: 3,
    }),
  ];

  it("celle qu'un taux du référentiel tire d'une base du même compte, à l'endroit ou à rebours", () => {
    expect(taxes(ligne("200.000", "TOURISME"), ligne("38.000", "TOURISME"))).toEqual([1]);
    expect(
      taxes(
        ligne("0", "TOURISME", "CHARGE", "200.000"),
        ligne("0", "TOURISME", "CHARGE", "38.000"),
      ),
    ).toEqual([1]);
    expect(taxes(ligne("76.000", "PRORATA"))).toEqual([0]);
  });

  it("rien ne le dit : ni un montant seul, ni celui d'un autre compte ou d'un autre motif", () => {
    expect(taxes(ligne("100.000", "TICKET"))).toEqual([]);
    expect(taxes(ligne("200.000", "TOURISME"), ligne("38.000", "TOURISME", "AUTRE"))).toEqual([]);
    expect(taxes(ligne("200.000", "TOURISME"), ligne("38.000", "TICKET"))).toEqual([]);
  });
});

describe("les autres indications de la déclaration", () => {
  const DECLARATION: DeclarationInput = {
    nature_par_defaut: "AUTRE",
    affectations: [{ sens: "deductible", nature: "AUTRE", ligne: "DED" }],
    lignes: [
      { code: "DED", label: "", sens: "deductible", nature: null, ordinal: 1, incertain: false },
      {
        code: "SANS_DROIT",
        label: "",
        sens: "information",
        nature: null,
        tax_code: "ND",
        taxe_supportee: true,
        ordinal: 2,
        incertain: false,
      },
      {
        code: "EXONERES",
        label: "",
        sens: "information",
        nature: null,
        tax_code: "EX",
        ordinal: 3,
        incertain: false,
      },
    ],
  };
  const achat = (tax_code: string, base: string, vat: string, taxe?: string) => ({
    item_id: null,
    extract: {
      contract: "extract.v1" as const,
      issuer: "F",
      document_date: "2026-09-10",
      currency: "TND",
      document_kind: "facture_achat" as const,
      lines: [{ label: "x", tax_code, base_ht: base, vat_amount: vat, ttc: base }],
      articles: [],
      other_charges: [],
      totals: { base_ht: base, vat, ttc: base },
      references: {},
      field_confidence: {},
      ...(taxe ? { vat_non_deductible: { [tax_code]: taxe } } : {}),
    },
  });

  const calculer = (achats: ReturnType<typeof achat>[]) =>
    computeTva({
      period: "2026-09",
      currency: { code: "TND", decimals: 3 },
      tax_rates: TAUX.map((t) => ({
        code: t.code,
        label: t.label,
        rate: t.rate,
        valid_from: t.validFrom,
        valid_to: t.validTo,
        jurisdiction: t.jurisdiction,
      })),
      declaration: DECLARATION,
      achats,
      ventes: [],
    });

  it("reçoivent les achats sans droit à déduction, hors TVA ; la ligne déductible ne gonfle plus", () => {
    const r = calculer([
      achat("T19", "1000.000", "190.000"),
      achat("ND", "238.000", "0.000", "38.000"),
      achat("ND", "100.000", "0.000"),
      achat("EX", "50.000", "0.000"),
    ]);
    expect(r.declaration.map((l) => [l.code, l.base, l.vat, l.a_completer])).toEqual([
      ["DED", "1000.000", "190.000", undefined],
      ["SANS_DROIT", "300.000", "0.000", 1],
      ["EXONERES", "50.000", "0.000", undefined],
    ]);
    expect(r.totals.deductible).toBe("190.000");
    expect([r.sans_ligne, r.par_defaut, r.refused]).toEqual([[], [], []]);
  });

  it("un achat daté d'avant le taux est refusé en entier : sa taxe ne se retranche pas seule", () => {
    const vieux = achat("ND", "1520.000", "0.000", "1520.000");
    vieux.extract.document_date = "2001-01-01";
    const r = calculer([achat("ND", "238.000", "0.000", "38.000"), vieux]);
    expect(r.declaration.find((l) => l.code === "SANS_DROIT")?.base).toBe("200.000");
    expect(r.refused.map((x) => x.reason)).toEqual(["MISSING_TAX_RATE:ND@2001-01-01"]);
  });
});
