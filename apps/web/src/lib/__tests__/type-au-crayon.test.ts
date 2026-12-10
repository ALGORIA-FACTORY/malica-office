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
    await poserLeType("p", { code: "document_fiscal_social", grille: "cheque" }, "facture_achat");
    expect(appels).toEqual(["grille=cheque", "relire"]);
  });

  it("un type nouveau s'inscrit, puis la pièce se relit", async () => {
    await poserLeType("p", { code: "pv_ago" }, "autre_document");
    expect(appels).toEqual(["document_kind=pv_ago", "relire"]);
  });

  it("le même type ne s'inscrit pas une seconde fois, mais la pièce se relit", async () => {
    await poserLeType("p", { code: "pv_ago" }, "pv_ago");
    expect(appels).toEqual(["relire"]);
  });

  it("une précision refusée n'est suivie d'aucune relecture", async () => {
    o.capture.preciser.mockRejectedValueOnce(new Error("refus.precision.grille_non_proposee"));
    await expect(poserLeType("p", { code: "x", grille: "y" }, null)).rejects.toThrow();
    expect(o.malica.relireSousLeType).not.toHaveBeenCalled();
  });
});
