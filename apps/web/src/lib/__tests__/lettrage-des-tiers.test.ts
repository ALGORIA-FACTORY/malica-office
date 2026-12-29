import type { LigneDeTiers } from "@malica/socle/ports/repositories";
import { describe, expect, it } from "vitest";

import { groupesATraiter, groupesLettres, plusAncienneOuverte } from "../lettrage-des-tiers";

const ligne = (p: Partial<LigneDeTiers> & { id: string }): LigneDeTiers => ({
  ecritureId: p.id,
  pieceId: null,
  at: "2026-10-01",
  journal: "ACH",
  compte: "401",
  libelle: p.id,
  debit: "0.000",
  credit: "0.000",
  tiersCle: "a",
  tiersNom: "A",
  partielle: false,
  lettrage: null,
  ...p,
});

describe("les lignes d'un compte de tiers se rangent", () => {
  const lignes = [
    ligne({ id: "due", credit: "900.000", at: "2026-09-01" }),
    ligne({ id: "acompte", debit: "400.000", at: "2026-09-02" }),
    ligne({ id: "f", credit: "70.100", tiersCle: "b", tiersNom: "B" }),
    ligne({ id: "r", debit: "70.100", tiersCle: "b", tiersNom: "B" }),
    ligne({ id: "avance", debit: "5.000", tiersCle: null, tiersNom: null, at: "2026-08-01" }),
  ];

  it("ce qui tombe à zéro passe d'abord, puis le plus ancien", () => {
    const g = groupesATraiter(lignes, "facture_achat");
    expect(g.map((x) => [x.nom, x.total, x.solde, x.lettrable])).toEqual([
      ["B", "0.000", true, true],
      [null, "-5.000", false, false],
      ["A", "500.000", false, true],
    ]);
  });

  it("deux comptes d'un même tiers ne se mêlent pas", () => {
    const g = groupesATraiter(
      [ligne({ id: "x", credit: "1.000" }), ligne({ id: "y", debit: "1.000", compte: "4011" })],
      "facture_achat",
    );
    expect(g).toHaveLength(2);
  });

  it("la plus ancienne facture ouverte n'est jamais un paiement d'avance", () => {
    expect(plusAncienneOuverte(lignes, "facture_achat")).toBe("2026-09-01");
    expect(plusAncienneOuverte([], "facture_achat")).toBeNull();
  });

  it("un lettrage fait un groupe, au nom du tiers qu'une de ses lignes porte", () => {
    const lettrage = { id: "l", code: "A", le: "2026-10-02", origine: "manuel" as const };
    const g = groupesLettres([
      ligne({ id: "1", lettrage, tiersCle: null, tiersNom: null }),
      ligne({ id: "2", lettrage }),
      ligne({ id: "3" }),
    ]);
    expect(g.map((x) => [x.nom, x.lignes.length])).toEqual([["A", 2]]);
  });
});
