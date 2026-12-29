/** L'avoir en devise d'une facture : au cours de la facture pour ce qu'elle doit, du jour pour le reste. */
import { describe, expect, it } from "vitest";

import {
  autreCoursDeLAvoir,
  avoirDansLesLivres,
  conversionDUnAvoir,
  garderLAutreCours,
  lignesDansLaDevise,
  type FaitsDeLAvoir,
} from "../avoir-en-devise.ts";

const COMPTES = {
  autresAvoirs: "40971",
  perte: { compte: "655", libelle: "Pertes de change" },
  gain: { compte: "756", libelle: "Gains de change" },
};
/** 1 190,00 à 3,4 : 4 046,000. */
const FAITS: FaitsDeLAvoir = {
  devise: "EUR",
  compteTiers: "401",
  total: "1190.00",
  valeur: "4046.000",
  reste: "1190.00",
  valeurDuReste: "4046.000",
  partDue: "238.00",
  partRendue: "0.00",
  reevaluee: false,
};
const ligne = (
  account_code: string,
  debit: string,
  credit: string,
  tax_code: string | null = null,
) => ({
  account_code,
  libelle: account_code,
  debit,
  credit,
  tax_code,
});
const composer = (o: {
  faits?: Partial<FaitsDeLAvoir>;
  sens?: "facture_achat" | "facture_vente";
  jour?: string | null;
  lignes?: ReturnType<typeof ligne>[];
}) => {
  const r = avoirDansLesLivres({
    lignes: o.lignes ?? [ligne("401", "238.00", "0"), ligne("607", "0", "238.00")],
    sens: o.sens ?? "facture_achat",
    comptesDeTva: new Set(["43666"]),
    faits: { ...FAITS, ...o.faits },
    facture: { taux: "3.4", id: "cours-facture" },
    jour: o.jour === null ? null : { taux: o.jour ?? "3.6", id: "cours-du-jour" },
    comptes: COMPTES,
    decimalesDOrigine: 2,
    decimales: 3,
  });
  return r.ok
    ? r.lignes.map((l) => [l.account_code, l.debit, l.credit, l.taux_de_change ?? null])
    : r.manque;
};

describe("l'avoir en devise dans les livres", () => {
  it("la facture est encore due : son cours, aucun écart de change", () => {
    expect(composer({ jour: null })).toEqual([
      ["401", "809.200", "0", "3.4"],
      ["607", "0", "809.200", "3.4"],
    ]);
  });

  it("une TVA restée au coût garde son motif et le code imprimé", () => {
    const r = avoirDansLesLivres({
      lignes: [
        ligne("401", "119.00", "0"),
        ligne("607", "0", "100.00", "TVA_19"),
        { ...ligne("607", "0", "19.00", "TVA_ND"), motif_tva: "vehicule", code_lu: "TVA_19" },
      ],
      sens: "facture_achat",
      comptesDeTva: new Set(["43666"]),
      faits: { ...FAITS, partDue: "119.00" },
      facture: { taux: "3.4", id: "cours-facture" },
      jour: null,
      comptes: COMPTES,
      decimalesDOrigine: 2,
      decimales: 3,
    });
    expect(r.ok && r.lignes.map((l) => [l.tax_code, l.motif_tva, l.code_lu])).toEqual([
      [null, undefined, undefined],
      ["TVA_19", undefined, undefined],
      ["TVA_ND", "vehicule", "TVA_19"],
    ]);
  });

  it("la dette a été réévaluée : le tiers à sa valeur du jour de clôture, la charge à l'origine", () => {
    // Réévaluée à 3,5 : 4 165,000. L'avoir en éteint 833,000, et la charge revient pour 809,200.
    expect(composer({ faits: { valeurDuReste: "4165.000", reevaluee: true } })).toEqual([
      ["401", "833.000", "0", "3.4"],
      ["607", "0", "809.200", "3.4"],
      ["756", "0", "23.800", null],
    ]);
    // Le même fait côté client : une créance qui valait plus disparaît, c'est une perte.
    expect(
      composer({
        faits: { compteTiers: "411", valeurDuReste: "4165.000", reevaluee: true },
        sens: "facture_vente",
        lignes: [ligne("411", "0", "238.00"), ligne("707", "238.00", "0")],
      }),
    ).toEqual([
      ["707", "809.200", "0", "3.4"],
      ["655", "23.800", "0", null],
      ["411", "0", "833.000", "3.4"],
    ]);
  });

  it("la facture est payée : les autres avoirs, au cours du jour ; sans ce cours, rien", () => {
    const payee = { reste: "0.00", valeurDuReste: "0.000", partDue: "0.00", partRendue: "238.00" };
    expect(composer({ faits: payee })).toEqual([
      ["40971", "856.800", "0", "3.6"],
      ["607", "0", "856.800", "3.6"],
    ]);
    expect(composer({ faits: payee, jour: null })).toBe("cours_du_jour");
  });

  it("l'avoir dépasse le reste dû : deux parts, la dernière unité de la dette comprise", () => {
    const reste = {
      reste: "100.00",
      valeurDuReste: "340.001",
      partDue: "100.00",
      partRendue: "138.00",
    };
    expect(composer({ faits: reste })).toEqual([
      ["401", "340.001", "0", "3.4"],
      ["40971", "496.800", "0", "3.6"],
      ["607", "0", "340.001", "3.4"],
      ["607", "0", "496.800", "3.6"],
    ]);
  });

  it("la TVA reprend le cours de la facture, même rendue après le paiement", () => {
    const payee = { reste: "0.00", valeurDuReste: "0.000", partDue: "0.00", partRendue: "238.00" };
    const lignes = [
      ligne("401", "238.00", "0"),
      ligne("607", "0", "200.00", "TVA19"),
      ligne("43666", "0", "38.00", "TVA19"),
    ];
    expect(composer({ faits: payee, lignes })).toEqual([
      ["40971", "856.800", "0", "3.6"],
      ["607", "0", "720.000", "3.6"],
      ["43666", "0", "129.200", "3.4"],
      ["756", "0", "7.600", null],
    ]);
  });

  it("une écriture sans son montant d'origine se rapporte au total de la pièce", () => {
    const l = (
      account_code: string,
      debit: string,
      credit: string,
      nature: "base" | "tiers" | "autre",
    ) => ({
      ...ligne(account_code, debit, credit),
      nature,
      droit_code: null,
      montant_origine: null,
    });
    expect(
      lignesDansLaDevise(
        [
          l("401", "809.200", "0", "tiers"),
          l("655", "47.600", "0", "autre"),
          l("607", "0", "856.800", "base"),
        ],
        "238.00",
        2,
      ).map((x) => [x.account_code, x.debit, x.credit]),
    ).toEqual([
      ["401", "238.00", "0"],
      ["607", "0", "238.00"],
    ]);
  });
});

describe("une saisie à un autre cours", () => {
  const attendu = {
    compte: "401",
    montant: "809.200",
    origine: "238.00",
    perte: COMPTES.perte,
    gain: COMPTES.gain,
  };
  const saisie = (m: string) => [
    { account_code: "401", libelle: "F", debit: m, credit: "" },
    { account_code: "607", libelle: "F", debit: "", credit: m },
  ];
  const VIERGE = { account_code: "", libelle: "", debit: "", credit: "" };
  const garder = (m: string) =>
    garderLAutreCours(saisie(m), "facture_achat", attendu, 3, VIERGE).map((l) => [
      l.account_code,
      l.debit,
      l.credit,
    ]);

  it("dit le cours et ce qu'il laisse au compte du tiers", () => {
    expect(autreCoursDeLAvoir(saisie("809.200"), "facture_achat", attendu, 3)).toBeNull();
    expect(autreCoursDeLAvoir(saisie("856.800"), "facture_achat", attendu, 3)).toEqual({
      cours: "3.6",
      reste: "47.600",
    });
  });

  it("gardé, l'écart va au compte de change et le tiers se solde", () => {
    expect(garder("856.800")).toEqual([
      ["401", "809.200", ""],
      ["607", "", "856.800"],
      ["655", "47.600", ""],
    ]);
    expect(garder("785.400")).toEqual([
      ["401", "809.200", ""],
      ["607", "", "785.400"],
      ["756", "", "23.800"],
    ]);
  });
});

describe("les chiffres du mois d'un avoir en devise", () => {
  const a = (taux: string) => ({
    de: { code: "EUR", decimals: 2 },
    vers: { code: "TND", decimals: 3 },
    cours: { id: taux, date: "2026-11-20", source: "BCT", taux, unite: 1 },
    ecart: "base_la_plus_grande",
  });
  const taux = (due: string, rendue: string, pour: "tva" | "base", jour = true) =>
    conversionDUnAvoir({ due, rendue }, a("3.4"), jour ? a("3.6") : undefined, pour)?.cours.taux ??
    null;

  it("la TVA au cours de la facture ; le reste au cours de chaque part", () => {
    expect(taux("238", "0", "base", false)).toBe("3.4");
    expect(taux("0", "238", "tva", false)).toBe("3.4");
    expect(taux("0", "238", "base")).toBe("3.6");
    expect(taux("119", "119", "base")).toBe("3.5");
    expect(taux("119", "119", "base", false)).toBeNull();
  });
});
