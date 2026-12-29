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

  it("une facture annulée reste dans la liste, mais ne compte pas dans le total de l'année", () => {
    const [annee] = rangerLesFactures(
      [
        f("payee", "2026-11-01", { montant_ttc: "10.000" }),
        f("annulee", "2026-12-01", { montant_ttc: "23.610", etat: "annulee" }),
      ],
      "toutes",
      null,
    );
    expect(annee!.mois.flatMap((m) => m.factures.map((x) => x.facture_id))).toEqual([
      "annulee",
      "payee",
    ]);
    expect(annee!.totaux).toEqual([{ devise: "TND", total: "10.000" }]);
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
