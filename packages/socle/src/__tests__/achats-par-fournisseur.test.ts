/**
 * Le moteur des achats par fournisseur, celui que Malica cite (#345).
 *
 * Une somme exacte en décimal, un classement stable, et ce qui est écarté
 * (total non lu, autre devise, émetteur absent) dit au lieu d'être tu : un
 * chiffre que l'assistant affiche doit venir d'un moteur, jamais du modèle (R3).
 */
import { describe, expect, it } from "vitest";

import {
  achatsParFournisseur,
  type PieceLuePourLesAchats,
} from "../engines/achats/par-fournisseur.ts";

const achat = (emetteur: string | null, total: string | null, devise: string | null = "TND") =>
  ({ emetteur, kind: "facture_achat", total, devise }) satisfies PieceLuePourLesAchats;

describe("les achats par fournisseur", () => {
  it("somme exactement, classe du plus gros au plus petit, et rend le total", () => {
    const r = achatsParFournisseur(
      [
        achat("Sismara Plasturgie SA", "7872.677"),
        achat("Electro Import", "4999.000"),
        achat("Sismara Plasturgie SA", "0.100"),
        achat("Sismara Plasturgie SA", "0.200"),
      ],
      "TND",
      3,
    );
    expect(r.lignes).toEqual([
      { fournisseur: "Sismara Plasturgie SA", total: "7872.977", pieces: 3, refs: [] },
      { fournisseur: "Electro Import", total: "4999.000", pieces: 1, refs: [] },
    ]);
    expect(r.total).toBe("12871.977");
    expect(r.pieces).toBe(4);
  });

  it("la casse, les accents et la ponctuation ne séparent pas un fournisseur ; une forme juridique, si", () => {
    const r = achatsParFournisseur(
      [
        achat("KORDANE DIGITAL", "100.000"),
        achat("Kordane Digital", "50.000"),
        achat("Kordane-Digital", "25.000"),
        achat("Kordane Digital SUARL", "10.000"),
        achat("Société Générale", "1.000"),
        achat("SOCIETE GENERALE", "1.000"),
      ],
      "TND",
      3,
    );
    expect(r.lignes.map((l) => [l.fournisseur, l.total, l.pieces])).toEqual([
      // L'écriture affichée : la plus fréquente, la première à égalité.
      ["KORDANE DIGITAL", "175.000", 3],
      ["Kordane Digital SUARL", "10.000", 1],
      ["Société Générale", "2.000", 2],
    ]);
  });

  it("ne compte que les achats : une vente n'entre nulle part", () => {
    const r = achatsParFournisseur(
      [
        achat("A", "10.000"),
        { emetteur: "Nous", kind: "facture_vente", total: "999.000", devise: "TND" },
      ],
      "TND",
      3,
    );
    expect(r.total).toBe("10.000");
    expect(r.ecartees).toEqual({
      accompagnantes: 0,
      avoirs: 0,
      doublons: 0,
      sansTotal: 0,
      autreDevise: 0,
      sansEmetteur: 0,
    });
  });

  it("dit ce qu'il écarte, au lieu de le taire : sans total, autre devise, sans émetteur", () => {
    const r = achatsParFournisseur(
      [
        achat("A", "10.000"),
        achat("B", null),
        achat("C", "illisible"),
        achat("D", "20.00", "EUR"),
        achat(null, "5.000"),
        achat("  ", "5.000"),
        // Sans devise relevée, la pièce est tenue pour celle du dossier.
        achat("E", "1.000", null),
      ],
      "TND",
      3,
    );
    expect(r.ecartees).toMatchObject({ sansTotal: 2, autreDevise: 1, sansEmetteur: 2 });
    expect(r.total).toBe("11.000");
    expect(r.pieces).toBe(2);
  });

  it("suit les décimales de la devise, et rend un classement vide sans achat", () => {
    expect(
      achatsParFournisseur([achat("A", "1500", "XOF"), achat("A", "250", "XOF")], "XOF", 0),
    ).toMatchObject({
      total: "1750",
      lignes: [{ fournisseur: "A", total: "1750", pieces: 2, refs: [] }],
    });
    expect(achatsParFournisseur([], "TND", 3)).toMatchObject({
      total: "0.000",
      lignes: [],
      pieces: 0,
    });
  });

  it("rend les références des pièces sommées, pour que l'appelant puisse les ouvrir", () => {
    const r = achatsParFournisseur(
      [
        { ...achat("A", "1.000"), ref: "p1" },
        { ...achat("B", "9.000"), ref: "p2" },
        { ...achat("a", "2.000"), ref: "p3" },
        { ...achat("A", null), ref: "p4" },
      ],
      "TND",
      3,
    );
    expect(r.lignes.map((l) => [l.fournisseur, l.refs])).toEqual([
      ["B", ["p2"]],
      ["A", ["p1", "p3"]],
    ]);
  });

  it("ne somme ni l'avoir, ni le double, ni le reçu joint, et compte chacun une fois", () => {
    const r = achatsParFournisseur(
      [
        { ...achat("Alpha", "1190.000"), ref: "facture" },
        { ...achat("Alpha", "1190.000"), ref: "double", doublon: true },
        { ...achat("Alpha", "119.000"), ref: "avoir", avoir: true, doublon: true },
        // Écartée pour ce qu'elle est, avant son total non lu.
        { ...achat("Alpha", null), ref: "recu", accompagne: true },
      ],
      "TND",
      3,
    );
    expect(r.total).toBe("1190.000");
    expect(r.lignes).toEqual([
      { fournisseur: "Alpha", total: "1190.000", pieces: 1, refs: ["facture"] },
    ]);
    expect(r.ecartees).toMatchObject({ avoirs: 1, doublons: 1, accompagnantes: 1, sansTotal: 0 });
  });

  it("à total égal, classe par nom", () => {
    const r = achatsParFournisseur([achat("Zed", "5.000"), achat("Alpha", "5.000")], "TND", 3);
    expect(r.lignes.map((l) => l.fournisseur)).toEqual(["Alpha", "Zed"]);
  });

  it("les ventes se classent par la même règle, sans mêler les achats", () => {
    const vente = (client: string, total: string) => ({
      ...achat(client, total),
      kind: "facture_vente",
    });
    const pieces = [vente("Oméga", "10.000"), vente("OMEGA", "5.000"), achat("Alpha", "7.000")];
    const ventes = achatsParFournisseur(pieces, "TND", 3, "facture_vente");
    expect(ventes.lignes).toEqual([{ fournisseur: "Oméga", total: "15.000", pieces: 2, refs: [] }]);
    expect(achatsParFournisseur(pieces, "TND", 3).total).toBe("7.000");
  });
});
