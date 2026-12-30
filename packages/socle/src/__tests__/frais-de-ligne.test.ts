/**
 * Les frais bancaires d'un relevé (décision du dirigeant, 14 décembre 2026) : la TVA se prouve
 * par les montants imprimés ; sinon le frais reste reconnu, sa taxe à choisir.
 */
import { describe, expect, it } from "vitest";

import { fraisDesLignes, type LibelleDeFrais } from "../engines/banque/frais-de-ligne.ts";

const ligne = (id: string, montant: string, label: string, at = "2026-01-31") => ({
  id,
  at,
  label,
  montant,
  reference: null,
});
const libelles: LibelleDeFrais[] = [
  { code: "tva", motif: "^\\s*TVA\\b", grandeur: "tva", regime: null },
  { code: "frais", motif: "^\\s*(FRAIS|COMMISSIONS?)\\b", grandeur: "commission", regime: null },
  { code: "agios", motif: "^\\s*AGIOS\\b", grandeur: "agios", regime: null },
];
const taux = [
  { code: "EXO", taux: "0" },
  { code: "TVA07", taux: "0.07" },
  { code: "TVA19", taux: "0.19" },
];

describe("les frais bancaires d'un relevé", () => {
  it("frais de tenue de compte et TVA sur commissions : 22 × 19 % = 4,180, le mariage se prouve", () => {
    const r = fraisDesLignes(
      [
        ligne("v", "-15100.000", "VIR EMIS SALAIRES JANVIER 2026"),
        ligne("f", "-22.000", "FRAIS TENUE DE COMPTE"),
        ligne("t", "-4.180", "TVA SUR COMMISSIONS"),
      ],
      libelles,
      taux,
      3,
    );
    expect(r).toEqual([
      {
        ligneId: "f",
        libelle: "frais",
        grandeur: "commission",
        montant: "22",
        taxCode: "TVA19",
        mariee: "t",
        estUneTva: false,
      },
      {
        ligneId: "t",
        libelle: "tva",
        grandeur: "tva",
        montant: "4.18",
        taxCode: "TVA19",
        mariee: "f",
        estUneTva: true,
      },
    ]);
  });

  it("le libellé se lit sans accents ni casse", () => {
    const r = fraisDesLignes(
      [
        ligne("f", "-10.000", "Commissions sur virement"),
        ligne("t", "-1.900", "tva s/ commissions"),
      ],
      libelles,
      taux,
      3,
    );
    expect(r.map((x) => [x.ligneId, x.taxCode])).toEqual([
      ["f", "TVA19"],
      ["t", "TVA19"],
    ]);
  });

  it("une TVA qu'aucun taux ne prouve : les deux lignes restent seules, sans code de taxe", () => {
    const r = fraisDesLignes(
      [ligne("f", "-22.000", "FRAIS TENUE DE COMPTE"), ligne("t", "-4.000", "TVA SUR COMMISSIONS")],
      libelles,
      taux,
      3,
    );
    expect(r.length).toBeGreaterThan(1);
    expect(r.every((x) => x.mariee === null && x.taxCode === null)).toBe(true);
  });

  it("deux frais du jour que la même TVA prouverait : le doute ne marie rien", () => {
    const r = fraisDesLignes(
      [
        ligne("f1", "-22.000", "FRAIS TENUE DE COMPTE"),
        ligne("f2", "-22.000", "FRAIS SMS"),
        ligne("t", "-4.180", "TVA SUR COMMISSIONS"),
      ],
      libelles,
      taux,
      3,
    );
    expect(r.length).toBeGreaterThan(1);
    expect(r.every((x) => x.mariee === null && x.taxCode === null)).toBe(true);
  });

  it("la TVA d'un autre jour ne se marie pas", () => {
    const r = fraisDesLignes(
      [
        ligne("f", "-22.000", "FRAIS TENUE DE COMPTE", "2026-01-30"),
        ligne("t", "-4.180", "TVA SUR COMMISSIONS", "2026-01-31"),
      ],
      libelles,
      taux,
      3,
    );
    expect(r.length).toBeGreaterThan(1);
    expect(r.every((x) => x.mariee === null && x.taxCode === null)).toBe(true);
  });

  it("un frais sans TVA prend le régime que la comptabilité a dit pour ce libellé, sinon aucun", () => {
    const lignes = [ligne("a", "-35.250", "AGIOS DEBITEURS 4T")];
    expect(fraisDesLignes(lignes, libelles, taux, 3)[0]!.taxCode).toBeNull();
    const ditParLeCabinet = libelles.map((l) => (l.code === "agios" ? { ...l, regime: "EXO" } : l));
    expect(fraisDesLignes(lignes, ditParLeCabinet, taux, 3)).toEqual([
      {
        ligneId: "a",
        libelle: "agios",
        grandeur: "agios",
        montant: "35.25",
        taxCode: "EXO",
        mariee: null,
        estUneTva: false,
      },
    ]);
  });

  it("une entrée n'est jamais un frais : un remboursement de frais reste à saisir", () => {
    expect(fraisDesLignes([ligne("r", "22.000", "FRAIS REMBOURSES")], libelles, taux, 3)).toEqual(
      [],
    );
  });

  it("le premier motif par rang l'emporte : « TVA » avant « frais »", () => {
    const r = fraisDesLignes(
      [ligne("f", "-100.000", "COMMISSION ENCAISSEMENT"), ligne("t", "-19.000", "TVA COMMISSION")],
      libelles,
      taux,
      3,
    );
    expect(r.map((x) => [x.ligneId, x.grandeur])).toEqual([
      ["f", "commission"],
      ["t", "tva"],
    ]);
  });

  describe("une TVA dont le libellé ne nomme aucune commission", () => {
    const seule: LibelleDeFrais = { ...libelles[0]!, code: "seule", avecUnFraisDuJour: true };
    const avecSeule = [
      { ...libelles[0]!, motif: "^\\s*TVA\\b.*COMMISSION" },
      ...libelles.slice(1),
      seule,
    ];
    const reconnues = (lignes: ReturnType<typeof ligne>[], duJour?: ReturnType<typeof ligne>[]) =>
      fraisDesLignes(lignes, avecSeule, taux, 3, duJour).map((x) => x.ligneId);

    it("n'est pas un frais sans commission le même jour", () => {
      expect(reconnues([ligne("t", "-4.180", "TVA 19%")])).toEqual([]);
      expect(
        reconnues([
          ligne("f", "-22.000", "FRAIS TENUE DE COMPTE", "2026-01-30"),
          ligne("t", "-4.180", "TVA 19%"),
        ]),
      ).toEqual(["f"]);
    });

    it("se marie à la commission du jour", () => {
      const r = fraisDesLignes(
        [ligne("f", "-22.000", "FRAIS TENUE DE COMPTE"), ligne("t", "-4.180", "TVA 19%")],
        avecSeule,
        taux,
        3,
      );
      expect(r.map((x) => x.mariee)).toEqual(["t", "f"]);
    });

    it("n'est pas un frais quand elle dépasse les commissions du jour : une TVA est moindre que sa base", () => {
      expect(
        reconnues([ligne("f", "-5.000", "COMMISSION SMS"), ligne("t", "-12450.000", "TVA")]),
      ).toEqual(["f"]);
    });

    it("reste un frais quand la commission du jour est déjà inscrite", () => {
      const tva = ligne("t", "-4.180", "TVA 19%");
      expect(reconnues([tva], [ligne("f", "-22.000", "FRAIS TENUE DE COMPTE"), tva])).toEqual([
        "t",
      ]);
    });

    it("un libellé qui nomme la commission se suffit", () => {
      expect(reconnues([ligne("t", "-1.000", "TVA SUR COMMISSION")])).toEqual(["t"]);
    });
  });
});
