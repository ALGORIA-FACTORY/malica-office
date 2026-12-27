/** La TVA du mois côté société : estimée avant le dépôt, celle du dépôt après. */
import type { DeclarationDeTva } from "@malica/socle/ports/repositories";
import { describe, expect, it } from "vitest";

import { tvaDuMois } from "@/lib/tva-declaree";

const declaration = (periode: string, reste: Partial<DeclarationDeTva> = {}): DeclarationDeTva => ({
  id: periode,
  echeanceId: periode,
  pieceId: "pdf",
  periode,
  echeance: "2027-01-20",
  version: 1,
  derniere: true,
  collectee: "100.000",
  deductible: "200.000",
  creditAnterieur: "0.000",
  aPayer: "0.000",
  creditReporte: "100.000",
  motif: null,
  deposeeLe: "2027-01-15",
  parNom: "Leïla",
  ...reste,
});
const CALCUL = { collectee: "350.000", deductible: "200.000", solde: "150.000" };

describe("la TVA du mois", () => {
  it("sans déclaration, l'estimation est le calcul, sans crédit inventé", () => {
    expect(tvaDuMois("2027-01", CALCUL, [], 3)).toEqual({
      ...CALCUL,
      credit: null,
      declaration: null,
    });
    expect(tvaDuMois("2027-01", null, [], 3).solde).toBeNull();
  });

  it("le crédit de la dernière version du mois d'avant se déduit de l'estimation", () => {
    const decembre = [
      declaration("2026-12", { id: "v2", version: 2, creditReporte: "70.000" }),
      declaration("2026-12", { derniere: false }),
    ];
    const janvier = tvaDuMois("2027-01", CALCUL, decembre, 3);
    expect([janvier.credit, janvier.solde]).toEqual(["70.000", "80.000"]);
  });

  it("déposée, ses montants remplacent le calcul ; un crédit est négatif", () => {
    const d = declaration("2026-12");
    expect(tvaDuMois("2026-12", CALCUL, [d], 3)).toEqual({
      collectee: "100.000",
      deductible: "200.000",
      credit: null,
      solde: "-100.000",
      declaration: d,
    });
  });
});
