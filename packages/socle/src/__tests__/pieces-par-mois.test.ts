/**
 * Le moteur des achats et des ventes par mois, source des graphiques de Malica.
 *
 * Il somme exactement par mois et par sens, garde visibles les mois sans pièce,
 * et dit ce qu'il écarte (total ou date non lus, autre devise) : un graphique
 * de la bulle ne montre que ce que ce moteur a compté (R3).
 */
import { describe, expect, it } from "vitest";

import { piecesParMois, type PieceLuePourLesMois } from "../engines/pieces/par-mois.ts";

const p = (
  kind: string | null,
  total: string | null,
  dateDocument: string | null,
  devise: string | null = "TND",
): PieceLuePourLesMois => ({ kind, total, dateDocument, devise });

describe("les achats et les ventes par mois", () => {
  const PIECES = [
    p("facture_achat", "100.500", "2026-09-03"),
    p("facture_achat", "0.500", "2026-09-28"),
    p("facture_vente", "1000.000", "2026-09-10"),
    p("facture_vente", "250.250", "2026-11-02"),
    // Hors fenêtre : ni comptée, ni écartée.
    p("facture_achat", "9999.000", "2026-01-15"),
    // Écartées.
    p("facture_achat", null, "2026-10-05"),
    p("facture_vente", "12.00", "2026-10-06", "EUR"),
    p("facture_achat", "5.000", null),
    // Ni achat ni vente : ignorée.
    p("releve", "77.000", "2026-10-07"),
  ];

  it("somme exactement par mois et par sens, et laisse vide le mois sans pièce", () => {
    const r = piecesParMois(PIECES, "TND", 3, "2026-11", 3);
    expect(r.mois).toEqual([
      { mois: "2026-09", achats: "101.000", ventes: "1000.000", piecesAchats: 2, piecesVentes: 1 },
      { mois: "2026-10", achats: null, ventes: null, piecesAchats: 0, piecesVentes: 0 },
      { mois: "2026-11", achats: null, ventes: "250.250", piecesAchats: 0, piecesVentes: 1 },
    ]);
    expect(r.totalAchats).toBe("101.000");
    expect(r.totalVentes).toBe("1250.250");
  });

  it("dit ce qu'il écarte : total non lu, autre devise, date non lue", () => {
    const r = piecesParMois(PIECES, "TND", 3, "2026-11", 3);
    expect(r.ecartees).toEqual({
      accompagnantes: 0,
      avoirs: 0,
      doublons: 0,
      sansTotal: 1,
      autreDevise: 1,
      sansDate: 1,
    });
  });

  it("laisse hors des sommes l'avoir, le double et le reçu joint, dans la fenêtre seulement", () => {
    const jour = "2026-11-02";
    const r = piecesParMois(
      [
        p("facture_achat", "1190.000", jour),
        { ...p("facture_achat", "1190.000", jour), doublon: true },
        { ...p("facture_achat", "119.000", jour), avoir: true },
        { ...p("facture_achat", "1190.000", jour), accompagne: true },
        { ...p("facture_vente", "50.000", jour), avoir: true, doublon: true },
        // Hors fenêtre : ni comptée, ni écartée.
        { ...p("facture_achat", "7.000", "2026-01-15"), avoir: true },
      ],
      "TND",
      3,
      "2026-11",
      3,
    );
    expect(r.totalAchats).toBe("1190.000");
    expect(r.totalVentes).toBe("0.000");
    expect(r.mois.at(-1)).toMatchObject({ piecesAchats: 1, piecesVentes: 0, ventes: null });
    expect(r.ecartees).toMatchObject({ avoirs: 2, doublons: 1, accompagnantes: 1 });
  });

  it("la fenêtre passe l'année, et un mois mal écrit se refuse", () => {
    expect(piecesParMois([], "TND", 3, "2026-02", 4).mois.map((m) => m.mois)).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
    ]);
    expect(() => piecesParMois([], "TND", 3, "novembre", 3)).toThrow(/mois illisible/);
  });

  it("sans pièce : une fenêtre de mois vides et des totaux nuls", () => {
    const r = piecesParMois([], "XOF", 0, "2026-03", 2);
    expect(r.mois.map((m) => [m.mois, m.achats, m.ventes])).toEqual([
      ["2026-02", null, null],
      ["2026-03", null, null],
    ]);
    expect([r.totalAchats, r.totalVentes]).toEqual(["0", "0"]);
  });
});
