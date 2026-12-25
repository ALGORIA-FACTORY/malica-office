/**
 * Le sens retenu d'une pièce : une seule règle, pour la fiche, la liste, le jugement et la
 * proposition (pilote du 12 décembre 2026, facture de vente déclarée et non lue).
 */
import { describe, expect, it } from "vitest";

import { sensDecide, sensRetenuDeLaPiece } from "../sens-de-la-piece.ts";

describe("le sens retenu est une seule règle", () => {
  it("le cas du pilote : déclarée vente, lecture muette → vente, déclarée", () => {
    expect(sensRetenuDeLaPiece({ type: "facture_vente", statut: "a_confirmer", lu: null })).toEqual(
      { sens: "facture_vente", source: "declare" },
    );
  });

  it("la lecture l'emporte sur la déclaration", () => {
    expect(
      sensRetenuDeLaPiece({ type: "facture_vente", statut: "a_confirmer", lu: "facture_achat" }),
    ).toEqual({ sens: "facture_achat", source: "lu" });
  });

  it("le type confirmé l'emporte sur la lecture", () => {
    expect(
      sensRetenuDeLaPiece({ type: "facture_vente", statut: "confirme", lu: "facture_achat" }),
    ).toEqual({ sens: "facture_vente", source: "confirme" });
  });

  it("l'écriture du cabinet l'emporte sur tout", () => {
    expect(
      sensRetenuDeLaPiece({
        cabinet: "facture_achat",
        type: "facture_vente",
        statut: "confirme",
        coteDit: "facture_vente",
        lu: "facture_vente",
      }),
    ).toEqual({ sens: "facture_achat", source: "cabinet" });
  });

  it("un avoir ne prend pas la place d'un sens : son côté dit, sinon proposé, sinon lu", () => {
    const avoir = { type: "avoir", statut: "confirme" } as const;
    expect(
      sensRetenuDeLaPiece({ ...avoir, coteDit: "facture_vente", lu: "facture_achat" }),
    ).toEqual({ sens: "facture_vente", source: "cote_dit" });
    expect(
      sensRetenuDeLaPiece({ ...avoir, cotePropose: "facture_vente", lu: "facture_achat" }),
    ).toEqual({ sens: "facture_vente", source: "propose" });
    expect(sensRetenuDeLaPiece({ ...avoir, lu: "facture_achat" })).toEqual({
      sens: "facture_achat",
      source: "lu",
    });
    expect(sensRetenuDeLaPiece(avoir)).toBeNull();
  });

  it("le côté déclaré à l'import sert quand rien d'autre ne le dit", () => {
    const avoir = { type: "avoir", statut: "a_confirmer", coteDeclare: "facture_vente" } as const;
    expect(sensRetenuDeLaPiece(avoir)).toEqual({ sens: "facture_vente", source: "declare" });
    expect(sensRetenuDeLaPiece({ ...avoir, lu: "facture_achat" })).toEqual({
      sens: "facture_achat",
      source: "lu",
    });
  });

  it("un type déclaré qui n'est pas une facture ne dit aucun sens", () => {
    expect(sensRetenuDeLaPiece({ type: "releve_bancaire", statut: "a_confirmer" })).toBeNull();
    expect(sensRetenuDeLaPiece({})).toBeNull();
  });

  it("une valeur hors vocabulaire est ignorée, jamais prise pour un sens", () => {
    expect(sensRetenuDeLaPiece({ cabinet: "vente", lu: "facture_achat" })).toEqual({
      sens: "facture_achat",
      source: "lu",
    });
  });

  it("seule une personne décide : ni le lu, ni le déclaré, ni le proposé", () => {
    expect(sensDecide(sensRetenuDeLaPiece({ type: "facture_vente", statut: "a_confirmer" }))).toBe(
      null,
    );
    expect(sensDecide(sensRetenuDeLaPiece({ lu: "facture_vente" }))).toBe(null);
    expect(sensDecide(sensRetenuDeLaPiece({ cotePropose: "facture_vente" }))).toBe(null);
    expect(sensDecide(sensRetenuDeLaPiece({ type: "facture_vente", statut: "confirme" }))).toBe(
      "facture_vente",
    );
    expect(sensDecide(sensRetenuDeLaPiece({ coteDit: "facture_achat" }))).toBe("facture_achat");
  });
});
