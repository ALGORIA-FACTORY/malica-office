import { describe, expect, it } from "vitest";

import {
  cleDeLaLigneLue,
  releveAImporter,
  ribDuCompte,
  type ChampLuDuReleve,
  type StructureDuReleve,
} from "../engines/banque/releve-a-importer.ts";

/** Les codes tels que la preuve P12 du pack tunisien les nomme (fixture de test). */
const S: StructureDuReleve = {
  lignes: {
    date_operation: "ligne_date_operation",
    libelle: "ligne_libelle",
    debit: "ligne_debit",
    credit: "ligne_credit",
    solde: "ligne_solde_apres",
    reference: "ligne_reference",
  },
  soldes: { initial: "solde_initial", final: "solde_final" },
  en_tete: { rib: "compte_rib" },
};

const c = (
  champ: string,
  valeur: string | null,
  statut = "prouve",
  rang: number | null = null,
): ChampLuDuReleve => ({ champ, valeur, statut, rang });

const ferme = (): ChampLuDuReleve[] => [
  c("compte_rib", "12345678901234567890", "conforme"),
  c("solde_initial", "1000000"),
  c("solde_final", "1200000"),
  c("ligne_date_operation", "2026-04-02", "prouve", 1),
  c("ligne_libelle", "VIR CLIENT", "prouve", 1),
  c("ligne_credit", "300000", "prouve", 1),
  c("ligne_date_operation", "2026-04-09", "prouve", 2),
  c("ligne_libelle", "REGLEMENT FOURNISSEUR", "prouve", 2),
  c("ligne_debit", "100000", "prouve", 2),
  c("ligne_reference", "CHQ 0711", "prouve", 2),
];

describe("un relevé lu se propose à l'import", () => {
  it("fermé et prouvé : chaque ligne, débit négatif, à la précision de la devise", () => {
    const r = releveAImporter(ferme(), S, 3);
    expect(r).toEqual({
      importable: true,
      rib: "12345678901234567890",
      lignes: [
        { rang: 1, at: "2026-04-02", label: "VIR CLIENT", montant: "300.000", reference: null },
        {
          rang: 2,
          at: "2026-04-09",
          label: "REGLEMENT FOURNISSEUR",
          montant: "-100.000",
          reference: "CHQ 0711",
        },
      ],
    });
  });

  it("un solde non prouvé : rien ne s'importe", () => {
    const champs = ferme().map((x) =>
      x.champ === "solde_final" ? { ...x, statut: "conforme" } : x,
    );
    expect(releveAImporter(champs, S, 3)).toMatchObject({
      importable: false,
      motif: "solde_non_prouve",
    });
  });

  it("une ligne signalée (écart du solde progressif, lecture tronquée) : refus avec son rang", () => {
    const champs = ferme().map((x) =>
      x.rang === 2 && x.champ === "ligne_debit" ? { ...x, statut: "signale" } : x,
    );
    expect(releveAImporter(champs, S, 3)).toMatchObject({
      importable: false,
      motif: "ligne_signalee",
      rang: 2,
    });
  });

  it("une ligne sans date ou avec deux montants : incomplète", () => {
    const sansDate = ferme().filter((x) => !(x.rang === 1 && x.champ === "ligne_date_operation"));
    expect(releveAImporter(sansDate, S, 3)).toMatchObject({ motif: "ligne_incomplete", rang: 1 });
    const deux = [...ferme(), c("ligne_debit", "5000", "prouve", 1)];
    expect(releveAImporter(deux, S, 3)).toMatchObject({ motif: "ligne_incomplete", rang: 1 });
  });

  it("une grille sans structure de relevé ne se lit pas comme un relevé", () => {
    expect(releveAImporter(ferme(), { lignes: {}, soldes: {}, en_tete: {} }, 3)).toMatchObject({
      motif: "pas_un_releve",
    });
  });

  it("des soldes sans ligne : rien à importer", () => {
    expect(
      releveAImporter(
        ferme().filter((x) => x.rang === null),
        S,
        3,
      ),
    ).toMatchObject({
      motif: "aucune_ligne",
    });
  });
});

describe("la clé et le compte", () => {
  it("la clé tient au compte, à la date, au montant signé et au rang", () => {
    const l = { rang: 2, at: "2026-04-09", label: "X", montant: "-100.000", reference: null };
    expect(cleDeLaLigneLue("RIB", l)).toBe("releve_lu|RIB|2026-04-09|-100.000|2");
    expect(cleDeLaLigneLue("RIB", { ...l, rang: 3 })).not.toBe(cleDeLaLigneLue("RIB", l));
  });

  it("le RIB lu désigne le compte dont l'IBAN finit par ses chiffres", () => {
    expect(ribDuCompte("12 345 6789012345678 90", "TN59 1234 5678 9012 3456 7890")).toBe(true);
    expect(ribDuCompte("12345678901234567891", "TN5912345678901234567890")).toBe(false);
    expect(ribDuCompte(null, "TN5912345678901234567890")).toBeNull();
    expect(ribDuCompte("123", null)).toBeNull();
  });
});
