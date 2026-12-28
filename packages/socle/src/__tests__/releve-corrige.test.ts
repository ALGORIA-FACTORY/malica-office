import { describe, expect, it } from "vitest";

import { releveAImporter, type StructureDuReleve } from "../engines/banque/releve-a-importer.ts";
import { rejugerLeReleve } from "../engines/banque/releve-corrige.ts";
import { appliquerLesCorrections, correctionDeLaPrecision } from "../lecture-corrigee.ts";

/** Les codes tels que la preuve P12 du pack tunisien les nomme (fixture de test). */
const S: StructureDuReleve = {
  lignes: {
    libelle: "ligne_libelle",
    debit: "ligne_debit",
    credit: "ligne_credit",
    solde: "ligne_solde_apres",
  },
  soldes: {
    initial: "solde_initial",
    final: "solde_final",
    sens_initial: "solde_initial_sens",
    sens_final: "solde_final_sens",
  },
  en_tete: { rib: "compte_rib" },
  totaux: { debits: "total_debits", credits: "total_credits", nombre: "nombre_operations" },
};

type Champ = {
  champ: string;
  rang: number | null;
  valeur: string | null;
  statut: string | null;
  corrige: boolean;
};
const c = (
  champ: string,
  valeur: string | null,
  statut = "conforme",
  rang: number | null = null,
  corrige = false,
): Champ => ({ champ, valeur, statut, rang, corrige });

const lu = (): Champ[] => [
  c("solde_initial", "1000000"),
  c("solde_initial_sens", "C"),
  c("solde_final", "1200000"),
  c("solde_final_sens", "C"),
  c("total_credits", "300000"),
  c("total_debits", "100000"),
  c("ligne_libelle", "VIR CLIENT", "prouve", 1),
  c("ligne_credit", "300000", "prouve", 1),
  c("ligne_solde_apres", "1300000", "prouve", 1),
  c("ligne_libelle", "REGLEMENT", "signale", 2),
  c("ligne_debit", "100000", "signale", 2, true),
];
const statut = (champs: readonly Champ[], champ: string, rang: number | null = null) =>
  champs.find((x) => x.champ === champ && x.rang === rang)?.statut;

describe("une date d'opération hors de la période (P07)", () => {
  const SP: StructureDuReleve = {
    ...S,
    lignes: { ...S.lignes, date_operation: "ligne_date" },
    en_tete: { ...S.en_tete, banque: "banque_nom" },
    periode: { debut: "periode_debut", fin: "periode_fin" },
  };
  const avecDates = (date2: string, statut2 = "signale"): Champ[] => [
    ...lu().map((x) => (x.rang === 2 ? { ...x, statut: "conforme", corrige: false } : x)),
    c("periode_debut", "2026-01-01"),
    c("periode_fin", "2026-01-31"),
    c("banque_nom", "BANQUE", "conforme", null, true),
    c("ligne_date", "2026-01-05", "prouve", 1),
    c("ligne_date", date2, statut2, 2),
  ];

  it("corriger le seul nom de la banque n'efface pas l'alerte, et l'import est refusé", () => {
    const r = rejugerLeReleve(avecDates("2025-01-20"), SP);
    expect(statut(r, "ligne_date", 2)).toBe("signale");
    expect(statut(r, "solde_final")).toBe("prouve");
    const i = releveAImporter(r, SP, 3, true);
    expect(i).toMatchObject({ importable: false, motif: "ligne_signalee", rang: 2 });
  });

  it("une date corrigée dans la période redevient conforme", () => {
    const r = rejugerLeReleve(avecDates("2026-01-20"), SP);
    expect(statut(r, "ligne_date", 2)).toBe("conforme");
  });

  it("une fin de période corrigée qui exclut une date la signale", () => {
    const r = rejugerLeReleve(
      avecDates("2026-01-20", "conforme").map((x) =>
        x.champ === "periode_fin" ? { ...x, valeur: "2026-01-15", corrige: true } : x,
      ),
      SP,
    );
    expect(statut(r, "ligne_date", 2)).toBe("signale");
  });

  it("sans période lue, le signal de la date venait de l'écart de sa ligne : elle redevient conforme", () => {
    const r = rejugerLeReleve(
      avecDates("2025-01-20").filter((x) => x.champ !== "periode_debut"),
      SP,
    );
    expect(statut(r, "ligne_date", 2)).toBe("conforme");
  });

  it("une date illisible garde le statut du solveur", () => {
    const r = rejugerLeReleve(avecDates("20/01/2026"), SP);
    expect(statut(r, "ligne_date", 2)).toBe("signale");
  });
});

describe("un relevé corrigé se rejuge", () => {
  it("des totaux qui reprennent l'ancien solde se retrouvent : le relevé corrigé reste prouvé", () => {
    const r = rejugerLeReleve(
      lu().map((x) => (x.champ === "total_credits" ? { ...x, valeur: "1300000" } : x)),
      S,
    );
    expect(statut(r, "total_credits")).toBe("prouve");
    expect(statut(r, "total_debits")).toBe("prouve");
    expect(statut(r, "solde_final")).toBe("prouve");
  });

  it("tout se ferme : soldes et montants prouvés, la ligne redevient conforme", () => {
    const r = rejugerLeReleve(lu(), S);
    expect(statut(r, "solde_final")).toBe("prouve");
    expect(statut(r, "ligne_debit", 2)).toBe("prouve");
    expect(statut(r, "ligne_libelle", 2)).toBe("conforme");
  });

  it("un solde final qui ne se retrouve pas : lui seul est signalé, rien n'est prouvé", () => {
    const r = rejugerLeReleve(
      lu().map((x) => (x.champ === "solde_final" ? { ...x, valeur: "1300000" } : x)),
      S,
    );
    expect(statut(r, "solde_final")).toBe("signale");
    expect(statut(r, "solde_initial")).toBe("conforme");
  });

  it("une ligne à la fois débitrice et créditrice est en cause entière", () => {
    const r = rejugerLeReleve([...lu(), c("ligne_credit", "1", "conforme", 2, true)], S);
    expect(statut(r, "ligne_debit", 2)).toBe("signale");
    expect(statut(r, "ligne_libelle", 2)).toBe("signale");
  });

  it("un total imprimé que les lignes ne donnent pas est signalé", () => {
    const r = rejugerLeReleve(
      lu().map((x) => (x.champ === "total_debits" ? { ...x, valeur: "90000" } : x)),
      S,
    );
    expect(statut(r, "total_debits")).toBe("signale");
  });
});

describe("les corrections se posent sur la lecture", () => {
  it("lit une précision du crayon, et seulement elle", () => {
    expect(correctionDeLaPrecision("lu.ligne_debit[2]", "100000")).toEqual({
      champ: "ligne_debit",
      rang: 2,
      valeur: "100000",
    });
    expect(correctionDeLaPrecision("lu.solde_final", "∅")).toEqual({
      champ: "solde_final",
      rang: null,
      valeur: null,
    });
    expect(correctionDeLaPrecision("totals.ttc", "1")).toBeNull();
  });

  it("remplace, ajoute, et retire une ligne dont toutes les cases sont vides", () => {
    const creer = (x: { champ: string; rang: number | null; valeur: string | null }) => ({
      ...x,
      statut: "conforme",
    });
    const lus = [
      { champ: "solde_final", rang: null, valeur: "1", statut: "prouve" },
      { champ: "ligne_debit", rang: 1, valeur: "5", statut: "prouve" },
    ];
    const r = appliquerLesCorrections(
      lus,
      [
        { champ: "solde_final", rang: null, valeur: "2" },
        { champ: "ligne_debit", rang: 1, valeur: null },
        { champ: "ligne_credit", rang: 3, valeur: "7" },
      ],
      creer,
    );
    expect(r.map((x) => [x.champ, x.rang, x.valeur, x.corrige])).toEqual([
      ["solde_final", null, "2", true],
      ["ligne_credit", 3, "7", true],
    ]);
  });
});
