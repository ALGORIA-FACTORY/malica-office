/**
 * « Vos factures », rangées : la plus récente devant, par année puis par mois ; les pilules
 * comptent ce que l'autre rangée retient ; le total de l'année est exact et par devise.
 */
import { describe, expect, it } from "vitest";

import type { FactureDuTitulaire } from "@malica/socle/ports/repositories";

import { compterLesFactures, estAPayer, rangerLesFactures } from "../mes-factures";

function f(id: string, periode: string, champs: Partial<FactureDuTitulaire> = {}) {
  return {
    facture_id: id,
    numero: `N-${id}`,
    periode,
    emise_le: periode,
    echeance_le: periode,
    montant_ttc: "10.000",
    reste_du: "0",
    devise: "TND",
    etat: "payee",
    societe_id: "org",
    cle_de_lecture: `cle-${id}`,
    piece_id: null,
    offre_code: "solo",
    objet: null,
    avoir_de: null,
    origine_numero: null,
    origine_le: null,
    motif: null,
    avoirs: [],
    ...champs,
  } satisfies FactureDuTitulaire;
}

const LOT = [
  f("a", "2025-12-01", { montant_ttc: "71.21" }),
  f("b", "2026-11-01", { etat: "a_echoir", reste_du: "10.000" }),
  f("c", "2026-12-01", { piece_id: "p-c", montant_ttc: "0.105" }),
  f("d", "2026-11-01", { emise_le: "2026-11-15", montant_ttc: "5", devise: "EUR" }),
];

describe("rangerLesFactures", () => {
  it("la plus récente devant, par année puis par mois", () => {
    const annees = rangerLesFactures(LOT, "toutes", null);
    expect(annees.map((a) => a.annee)).toEqual(["2026", "2025"]);
    expect(annees[0]!.mois.map((m) => m.mois)).toEqual(["2026-12", "2026-11"]);
    // Dans un mois, l'émise la plus tard devant.
    expect(annees[0]!.mois[1]!.factures.map((x) => x.facture_id)).toEqual(["d", "b"]);
  });

  it("le total de l'année est exact, par devise, sans décimale supposée", () => {
    const [a2026, a2025] = rangerLesFactures(LOT, "toutes", null);
    expect(a2026!.totaux).toEqual([
      { devise: "TND", total: "10.105" },
      { devise: "EUR", total: "5" },
    ]);
    expect(a2025!.totaux).toEqual([{ devise: "TND", total: "71.21" }]);
  });

  it("le total de l'année est net des avoirs : une facture annulée et son avoir se lisent tous deux", () => {
    const [annee] = rangerLesFactures(
      [
        f("payee", "2026-11-01", { montant_ttc: "10.000" }),
        f("annulee", "2026-12-01", { montant_ttc: "23.610", etat: "annulee", avoirs: ["N-avoir"] }),
        f("avoir", "2026-12-01", {
          montant_ttc: "-22.610",
          emise_le: "2026-12-20",
          etat: null,
          avoir_de: "annulee",
        }),
      ],
      "toutes",
      null,
    );
    expect(annee!.mois.flatMap((m) => m.factures.map((x) => x.facture_id))).toEqual([
      "avoir",
      "annulee",
      "payee",
    ]);
    // 10,000 payés, et le timbre de la facture annulée, qui reste dû : 1,000.
    expect(annee!.totaux).toEqual([{ devise: "TND", total: "11.000" }]);
  });

  it("un avoir suit la facture qu'il corrige dans chaque filtre de paiement", () => {
    const lot = [
      f("corrigee", "2026-11-01", { montant_ttc: "10.000", avoirs: ["N-partiel"] }),
      f("partiel", "2026-11-01", { montant_ttc: "-4.000", etat: null, avoir_de: "corrigee" }),
      f("annulee", "2026-10-01", { montant_ttc: "10.000", etat: "annulee", avoirs: ["N-total"] }),
      f("total", "2026-10-01", { montant_ttc: "-10.000", etat: null, avoir_de: "annulee" }),
    ];
    expect(compterLesFactures(lot, "toutes", null)).toMatchObject({
      toutes: 4,
      a_payer: 0,
      payees: 2,
    });
    const [annee] = rangerLesFactures(lot, "payees", null);
    expect(annee!.totaux).toEqual([{ devise: "TND", total: "6.000" }]);
    expect(rangerLesFactures(lot, "a_payer", null)).toEqual([]);
  });

  it("les deux rangées de filtres se combinent, et une année vide disparaît", () => {
    expect(
      rangerLesFactures(LOT, "a_payer", null).flatMap((a) =>
        a.mois.flatMap((m) => m.factures.map((x) => x.facture_id)),
      ),
    ).toEqual(["b"]);
    const envoyees = rangerLesFactures(LOT, "payees", "envoyees");
    expect(envoyees.map((a) => a.annee)).toEqual(["2026"]);
    expect(envoyees[0]!.mois.flatMap((m) => m.factures.map((x) => x.facture_id))).toEqual(["c"]);
    expect(rangerLesFactures(LOT, "a_payer", "envoyees")).toEqual([]);
  });
});

describe("compterLesFactures", () => {
  it("chaque rangée compte dans ce que l'autre retient", () => {
    expect(compterLesFactures(LOT, "toutes", null)).toEqual({
      toutes: 4,
      a_payer: 1,
      payees: 3,
      non_lues: 3,
      envoyees: 1,
    });
    expect(compterLesFactures(LOT, "a_payer", "envoyees")).toEqual({
      toutes: 1,
      a_payer: 0,
      payees: 1,
      non_lues: 1,
      envoyees: 0,
    });
  });

  it("« à payer » suit le bouton Payer : à échoir, en retard, partielle", () => {
    expect(
      ["a_echoir", "en_retard", "partielle"].every((etat) => estAPayer({ etat } as never)),
    ).toBe(true);
    expect(["payee", "annulee", "irrecouvrable"].some((etat) => estAPayer({ etat } as never))).toBe(
      false,
    );
  });
});
