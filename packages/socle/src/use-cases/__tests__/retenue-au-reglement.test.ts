/**
 * Les épreuves de la retenue à la source — jamais devinée, toujours qualifiée.
 *
 * Garantissent qu'un écart entre le TTC et le payé ne prouve jamais une retenue : sans
 * qualification explicite du comptable, le cas reste « à confirmer ». Une retenue
 * qualifiée a le montant calculé sur sa base réglée (y compris pour un versement partiel),
 * exige sa justification, et la TVA retenue exige une TVA connue. Sous le seuil légal du
 * paramétrage, aucune question n'est posée ; au seuil exactement, elle l'est ; au-dessus,
 * « sans retenue » se motive. L'écriture de règlement s'équilibre toujours, et une retenue
 * sans compte au paramétrage est refusée, pas devinée. La qualification reçue est relue :
 * un champ étranger ou un montant non textuel est refusé.
 */
import { describe, expect, it } from "vitest";
import { construireReglement, type EntreeReglement } from "../ecriture-de-reglement.ts";
import {
  constaterLaRetenue,
  lireLaQualification,
  montantDeLaRetenueChoisie,
  netVerse,
  reconnaitreLaRetenueImprimee,
  RetenueNonQualifiee,
} from "../retenue-au-reglement.ts";

const BASE = {
  ttc: "2000.000",
  paye: "1970.000",
  seuil: null,
  decimales: 3,
  taux: [
    { code: "IR", taux: "0.015", libelle: "Retenue IR", seuil: "1000", famille: "ir" as const },
    {
      code: "TVA",
      taux: "0.25",
      libelle: "TVA retenue",
      base: "tva" as const,
      famille: "tva" as const,
    },
  ],
};
const q = {
  codes: ["IR"],
  baseReglee: "2000.000",
  justification: "Certificat RS-1, opération qualifiée",
};

describe("le net versé", () => {
  it("est la part réglée moins ses retenues, et le règlement de ce net se constate", () => {
    const net = netVerse(BASE, { ...q, baseReglee: "2000.000" });
    expect(net).toBe("1970.000");
    expect(
      constaterLaRetenue({ ...BASE, paye: net, qualification: { ...q, baseReglee: "2000.000" } }),
    ).toMatchObject({ cas: "operee", montant: "30.000" });
  });

  it("sans retenue, est la part réglée ; une saisie illisible est refusée", () => {
    expect(netVerse(BASE, { ...q, codes: [], baseReglee: "2000.000" })).toBe("2000.000");
    expect(() => netVerse(BASE, { ...q, baseReglee: "2 000" })).toThrow(RetenueNonQualifiee);
  });
});

describe("retenue explicitement qualifiée", () => {
  it("1970 sur 2000 ne prouve jamais une retenue de 30", () => {
    expect(constaterLaRetenue(BASE)).toEqual({ cas: "a_confirmer" });
  });
  it("le seuil ne suffit pas à rendre un impôt applicable", () => {
    expect(constaterLaRetenue({ ...BASE, paye: BASE.ttc })).toEqual({ cas: "a_confirmer" });
  });
  it("un paiement partiel sans retenue conserve 30 de dette", () => {
    expect(
      constaterLaRetenue({ ...BASE, qualification: { ...q, codes: [], baseReglee: "1970.000" } }),
    ).toEqual({ cas: "sans_objet" });
  });
  it("une retenue qualifiée a le montant calculé, sans ajustement", () => {
    expect(constaterLaRetenue({ ...BASE, qualification: q })).toMatchObject({
      cas: "operee",
      montant: "30.000",
    });
  });
  it("une retenue sur un versement partiel utilise sa part brute", () => {
    expect(
      constaterLaRetenue({
        ...BASE,
        paye: "985.000",
        qualification: { ...q, baseReglee: "1000.000" },
      }),
    ).toMatchObject({ cas: "operee", montant: "15.000", ttc: "1000.000" });
  });

  it("distingue l'assiette qualifiée de la dette brute, sans taxer une somme exclue", () => {
    expect(
      constaterLaRetenue({
        ...BASE,
        ttc: "2001.000",
        paye: "1971.000",
        qualification: { ...q, baseReglee: "2001.000", assietteIR: "2000.000" },
      }),
    ).toMatchObject({ cas: "operee", montant: "30.000", ttc: "2001.000" });
  });
  it("l'impôt et la TVA retenue sont explicitement cumulés", () => {
    const c = constaterLaRetenue({
      ...BASE,
      ttc: "2380.000",
      tva: "380.000",
      paye: "2249.300",
      qualification: { ...q, codes: ["IR", "TVA"], baseReglee: "2380.000", tvaReglee: "380.000" },
    });
    expect(c).toMatchObject({ cas: "operee", montant: "130.700" });
    if (c.cas === "operee") expect(c.retenues.map((r) => r.montant)).toEqual(["35.700", "95.000"]);
  });
  it.each([
    { ...q, codes: ["INCONNU"] },
    { ...q, codes: ["IR", "IR"] },
    { ...q, justification: " " },
    { ...q, baseReglee: "2100.000" },
    { ...q, baseReglee: "2000.0001" },
    { ...q, codes: ["TVA"], tvaReglee: "381.000" },
  ])("refuse une qualification invalide : %j", (qualification) => {
    expect(() => constaterLaRetenue({ ...BASE, tva: "380.000", qualification })).toThrow(
      RetenueNonQualifiee,
    );
  });
  it("ne modifie pas une taxe d'un millime pour expliquer le net", () => {
    expect(() => constaterLaRetenue({ ...BASE, paye: "1970.001", qualification: q })).toThrow(
      /net_et_retenues/,
    );
  });
  it("refuse la TVA retenue sans TVA connue", () => {
    expect(() => constaterLaRetenue({ ...BASE, qualification: { ...q, codes: ["TVA"] } })).toThrow(
      /tva_requise/,
    );
  });
});

const ACHAT: EntreeReglement = {
  sens: "facture_achat",
  montant: "1940.066",
  devise: "TND",
  decimales: 3,
  payeLe: "2026-10-13",
  moyenLibelle: "Chèque",
  tresorerieAccount: "532",
  journalCode: "BQ",
  counterpartyAccount: "401",
  tiers: "COMPTOIR DU CENTRE SUARL",
  reference: "4512871",
  referencePiece: "GS-2026-77120",
  retenue: { montant: "29.544", compte: "432", libelle: "RAS acquisitions 1,5 %" },
};

describe("l'écriture d'un règlement avec retenue", () => {
  it("achat : 401 au débit pour le TTC, 532 au crédit pour le net, 432 pour la retenue", () => {
    const e = construireReglement(ACHAT);
    expect(e.lignes).toEqual([
      expect.objectContaining({ account_code: "401", debit: "1969.610", credit: "0.000" }),
      expect.objectContaining({ account_code: "532", debit: "0.000", credit: "1940.066" }),
      expect.objectContaining({ account_code: "432", debit: "0.000", credit: "29.544" }),
    ]);
  });

  it("vente : la banque reçoit le net, la retenue subie est une créance, le client s'éteint au TTC", () => {
    const e = construireReglement({
      ...ACHAT,
      sens: "facture_vente",
      counterpartyAccount: "411",
      retenue: { montant: "29.544", compte: "4353", libelle: "RAS subie 1,5 %" },
    });
    expect(e.lignes).toEqual([
      expect.objectContaining({ account_code: "532", debit: "1940.066" }),
      expect.objectContaining({ account_code: "4353", debit: "29.544" }),
      expect.objectContaining({ account_code: "411", credit: "1969.610" }),
    ]);
  });

  it("s'équilibre toujours", () => {
    const e = construireReglement(ACHAT);
    const s = (k: "debit" | "credit") => e.lignes.reduce((a, l) => a + Number(l[k]) * 1000, 0);
    expect(s("debit")).toBe(s("credit"));
  });

  it("le libellé relie le règlement à sa facture et à son fournisseur", () => {
    const e = construireReglement(ACHAT);
    expect(e.libelle).toContain("COMPTOIR DU CENTRE SUARL");
    expect(e.libelle).toContain("GS-2026-77120");
  });

  it("une retenue sans compte au paramétrage est refusée, pas devinée", () => {
    expect(() =>
      construireReglement({ ...ACHAT, retenue: { montant: "29.544", compte: "", libelle: "x" } }),
    ).toThrow(/retenue/);
  });
});

/*
 * Décision du 24 octobre 2026 (Wissem Barouni) : sous le seuil légal, aucune
 * qualification n'est demandée. Un taux sans seuil (honoraires) ne déclenche
 * pas la question à lui seul : le règlement ne connaît pas la nature de
 * l'opération, le comptable la déclare s'il le faut.
 */
describe("sous le seuil, aucune question", () => {
  const AVEC_HONORAIRES = {
    ...BASE,
    taux: [
      ...BASE.taux,
      { code: "HON", taux: "0.10", libelle: "Honoraires", seuil: null, famille: "ir" as const },
    ],
  };
  it("un paiement de 50 sous le seuil de 1 000 n'appelle aucune qualification", () => {
    expect(constaterLaRetenue({ ...AVEC_HONORAIRES, ttc: "50.000", paye: "50.000" })).toEqual({
      cas: "sans_objet",
    });
  });
  it("au seuil exactement, la question est posée (montant égal ou supérieur)", () => {
    expect(constaterLaRetenue({ ...AVEC_HONORAIRES, ttc: "1000.000", paye: "1000.000" })).toEqual({
      cas: "a_confirmer",
    });
  });
  it("sous le seuil, le comptable peut quand même déclarer une retenue sans seuil", () => {
    expect(
      constaterLaRetenue({
        ...AVEC_HONORAIRES,
        ttc: "500.000",
        paye: "450.000",
        qualification: { codes: ["HON"], baseReglee: "500.000", justification: "Certificat H-1" },
      }),
    ).toMatchObject({ cas: "operee", montant: "50.000" });
  });
  it("sous le seuil, un paiement groupé qui l'atteint se déclare (note commune 4/2014)", () => {
    // Deux factures de 600 réglées par un seul virement : chacune porte sa part de la retenue.
    const part = {
      ...BASE,
      ttc: "600.000",
      paye: "591.000",
      qualification: { ...q, baseReglee: "600.000", justification: "Virement groupé de 1 200" },
    };
    expect(constaterLaRetenue(part)).toMatchObject({ cas: "operee", montant: "9.000" });
    expect(() =>
      constaterLaRetenue({ ...part, qualification: { ...part.qualification, justification: "" } }),
    ).toThrow(/refus\.retenue\.justification/);
  });
  it("sous le seuil, « sans retenue » n'exige aucun texte", () => {
    expect(
      constaterLaRetenue({
        ...BASE,
        ttc: "500.000",
        paye: "500.000",
        qualification: { codes: [], baseReglee: "500.000", justification: "" },
      }),
    ).toEqual({ cas: "sans_objet" });
  });
  it("au-dessus du seuil, « sans retenue » se motive", () => {
    expect(() =>
      constaterLaRetenue({
        ...BASE,
        paye: BASE.ttc,
        qualification: { codes: [], baseReglee: BASE.ttc, justification: "" },
      }),
    ).toThrow(/refus\.retenue\.motif_sans_retenue/);
    expect(
      constaterLaRetenue({
        ...BASE,
        paye: BASE.ttc,
        qualification: {
          codes: [],
          baseReglee: BASE.ttc,
          justification: "Attestation d'exonération n° 2026-118",
        },
      }),
    ).toEqual({ cas: "sans_objet" });
  });
  it("une retenue déclarée exige sa référence", () => {
    expect(() =>
      constaterLaRetenue({ ...BASE, qualification: { ...q, justification: "  " } }),
    ).toThrow(RetenueNonQualifiee);
  });
});

describe("la qualification reçue est relue", () => {
  it("garde ses seuls champs connus", () => {
    expect(lireLaQualification({ ...q, tvaReglee: null })).toEqual({ ...q, tvaReglee: null });
  });
  it("refuse un champ étranger, qui finirait sinon dans l'audit", () => {
    expect(() => lireLaQualification({ ...q, note: "<script>" })).toThrow(RetenueNonQualifiee);
  });
  it("refuse un montant qui n'est pas un texte", () => {
    expect(() => lireLaQualification({ ...q, baseReglee: 2000 })).toThrow(RetenueNonQualifiee);
  });
});

/*
 * La note d'honoraires de MAP (21 novembre 2026) imprime sa retenue : 3 % de
 * 476,000 = 14,280, déduite du net à payer. Le taux se reconnaît dans le
 * référentiel, jamais ici : seul celui dont le calcul tombe sur le montant
 * imprimé est retenu, et deux taux qui y tombent ne décident rien.
 */
describe("la retenue imprimée sur la facture se reconnaît au référentiel", () => {
  const TAUX = [
    {
      code: "RAS_15",
      taux: "0.015",
      libelle: "1,5 %",
      base: "ttc" as const,
      famille: "ir" as const,
    },
    { code: "RAS_3", taux: "0.03", libelle: "3 %", base: "ttc" as const, famille: "ir" as const },
    { code: "RAS_10", taux: "0.10", libelle: "10 %", base: "ttc" as const, famille: "ir" as const },
    {
      code: "TVA_25",
      taux: "0.25",
      libelle: "TVA 25 %",
      base: "tva" as const,
      famille: "tva" as const,
    },
  ];

  it("14,280 sur 476,000 de TTC : le seul taux qui tombe juste est 3 %", () => {
    expect(
      reconnaitreLaRetenueImprimee(
        { retenue: "14.280", ttc: "476.000", tva: "76.000", decimales: 3 },
        TAUX,
      ),
    ).toEqual({ code: "RAS_3", assiette: "476.000" });
  });

  it("une retenue de TVA se reconnaît sur la TVA : 25 % de 76,000 = 19,000", () => {
    expect(
      reconnaitreLaRetenueImprimee(
        { retenue: "19.000", ttc: "476.000", tva: "76.000", decimales: 3 },
        TAUX,
      ),
    ).toEqual({ code: "TVA_25", assiette: "76.000" });
  });

  it("un montant qu'aucun taux ne donne : rien n'est reconnu", () => {
    expect(
      reconnaitreLaRetenueImprimee(
        { retenue: "14.000", ttc: "476.000", tva: "76.000", decimales: 3 },
        TAUX,
      ),
    ).toBeNull();
  });

  it("deux taux qui tombent sur le même montant : rien n'est décidé", () => {
    expect(
      reconnaitreLaRetenueImprimee(
        { retenue: "15.000", ttc: "500.000", tva: "50.000", decimales: 3 },
        [
          ...TAUX,
          {
            code: "RAS_30_TVA",
            taux: "0.30",
            libelle: "30 %",
            base: "tva" as const,
            famille: "tva" as const,
          },
        ],
      ),
    ).toBeNull();
  });
});

describe("la retenue choisie dans la liste du référentiel se calcule, elle ne se saisit pas", () => {
  const IR = {
    code: "RAS_3",
    taux: "0.03",
    libelle: "3 %",
    base: "ttc" as const,
    famille: "ir" as const,
    seuil: null,
  };
  const TVA = {
    code: "TVA_25",
    taux: "0.25",
    libelle: "25 %",
    base: "tva" as const,
    famille: "tva" as const,
    seuil: "1000",
  };

  it("base TTC : 3 % de HT + TVA (400,000 + 76,000) = 14,280", () => {
    expect(montantDeLaRetenueChoisie({ ht: "400.000", tva: "76.000", decimales: 3 }, IR)).toEqual({
      cas: "calculee",
      montant: "14.280",
      assiette: "476.000",
    });
  });

  it("base TVA : 25 % de la TVA (76,000) = 19,000", () => {
    expect(montantDeLaRetenueChoisie({ ht: "1400.000", tva: "76.000", decimales: 3 }, TVA)).toEqual(
      { cas: "calculee", montant: "19.000", assiette: "76.000" },
    );
  });

  it("le montant a les décimales de la devise, arrondi comme le règlement", () => {
    expect(
      montantDeLaRetenueChoisie(
        { ht: "100.50", tva: "19.10", decimales: 2 },
        { ...IR, taux: "0.015" },
      ),
    ).toMatchObject({ montant: "1.79" });
  });

  it("sous le seuil du référentiel, rien n'est calculé", () => {
    expect(montantDeLaRetenueChoisie({ ht: "500.000", tva: "76.000", decimales: 3 }, TVA)).toEqual({
      cas: "sous_le_seuil",
      seuil: "1000",
    });
  });

  it("au seuil exactement, la retenue se calcule", () => {
    expect(
      montantDeLaRetenueChoisie({ ht: "924.000", tva: "76.000", decimales: 3 }, TVA),
    ).toMatchObject({ cas: "calculee", montant: "19.000" });
  });

  it("une retenue de TVA sans TVA connue, ou une base nulle : rien n'est calculé", () => {
    expect(montantDeLaRetenueChoisie({ ht: "400.000", tva: null, decimales: 3 }, TVA)).toEqual({
      cas: "base_inconnue",
    });
    expect(montantDeLaRetenueChoisie({ ht: "0.000", tva: "0.000", decimales: 3 }, IR)).toEqual({
      cas: "base_inconnue",
    });
  });

  it("même calcul que la reconnaissance d'une retenue imprimée", () => {
    const calcul = montantDeLaRetenueChoisie({ ht: "400.000", tva: "76.000", decimales: 3 }, IR);
    expect(
      reconnaitreLaRetenueImprimee(
        { retenue: "14.280", ttc: "476.000", tva: "76.000", decimales: 3 },
        [IR],
      ),
    ).toEqual({ code: "RAS_3", assiette: calcul.cas === "calculee" ? calcul.assiette : "" });
  });
});
