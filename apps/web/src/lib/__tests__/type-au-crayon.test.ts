/**
 * Le type choisi au crayon (10 décembre 2026) : la précision s'inscrit, PUIS la pièce se relit
 * sous ce type par le moteur seul — même quand le type ne change pas.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const appels: string[] = [];
const o = vi.hoisted(() => ({
  capture: { preciser: vi.fn() },
  malica: { relireSousLeType: vi.fn() },
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => o }));

import { poserLeType } from "../type-au-crayon";

const actuel = (
  type: string | null,
  sens: string | null = null,
  rangeSelonLeCote = false,
  confirme = true,
) => ({
  type,
  sens,
  rangeSelonLeCote,
  confirme,
});

describe("poserLeType", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appels.length = 0;
    o.capture.preciser.mockImplementation(async (_p: string, champ: string, valeur: string) => {
      appels.push(`${champ}=${valeur}`);
    });
    o.malica.relireSousLeType.mockImplementation(async () => {
      appels.push("relire");
      return { issue: "relue" };
    });
  });

  it("un type précis inscrit sa grille, puis la pièce se relit", async () => {
    await poserLeType(
      "p",
      { code: "document_fiscal_social", grille: "cheque" },
      actuel("facture_achat"),
    );
    expect(appels).toEqual(["grille=cheque", "relire"]);
  });

  it("un type nouveau s'inscrit, puis la pièce se relit", async () => {
    await poserLeType("p", { code: "pv_ago" }, actuel("autre_document"));
    expect(appels).toEqual(["document_kind=pv_ago", "relire"]);
  });

  it("le même type ne s'inscrit pas une seconde fois, mais la pièce se relit", async () => {
    await poserLeType("p", { code: "pv_ago" }, actuel("pv_ago"));
    expect(appels).toEqual(["relire"]);
  });

  it("le même type, seulement déclaré ou lu, s'inscrit : le redire le confirme", async () => {
    // Pilote du 12 décembre 2026 : « Ventes » rechoisi sur une vente déclarée, non lue.
    await poserLeType(
      "p",
      { code: "facture_vente" },
      actuel("facture_vente", "facture_vente", false, false),
    );
    expect(appels).toEqual(["document_kind=facture_vente", "relire"]);
  });

  it("« Ventes → Avoir » : le côté s'inscrit après le type, puis la pièce se relit", async () => {
    await poserLeType(
      "p",
      { code: "avoir", sens: "facture_vente" },
      actuel("facture_achat", "facture_achat", true),
    );
    expect(appels).toEqual(["document_kind=avoir", "sens=facture_vente", "relire"]);
  });

  it("le même côté, ou un type qui ne se range pas selon le côté, n'inscrit pas de côté", async () => {
    await poserLeType(
      "p",
      { code: "avoir", sens: "facture_vente" },
      actuel("avoir", "facture_vente", true),
    );
    await poserLeType(
      "p",
      { code: "pv_ago", sens: "facture_vente" },
      actuel("avoir", "facture_achat"),
    );
    expect(appels).toEqual(["relire", "document_kind=pv_ago", "relire"]);
  });

  it("une précision refusée n'est suivie d'aucune relecture", async () => {
    o.capture.preciser.mockRejectedValueOnce(new Error("refus.precision.grille_non_proposee"));
    await expect(poserLeType("p", { code: "x", grille: "y" }, actuel(null))).rejects.toThrow();
    expect(o.malica.relireSousLeType).not.toHaveBeenCalled();
  });
});
