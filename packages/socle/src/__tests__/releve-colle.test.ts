import { describe, expect, it } from "vitest";

import {
  operationsDejaAuCompte,
  rangsDesNouvelles,
} from "../engines/banque/operations-du-releve.ts";
import { lireLeReleveColle } from "../engines/banque/releve-colle.ts";

/** Le montant lu de chaque texte, ou le motif de son refus. */
const montants = (textes: string[], decimales = 3) =>
  textes.map((m) => {
    const tout = lireLeReleveColle(
      textes.map((x, i) => `2026-12-0${i + 1};L${i};${x}`).join("\n"),
      decimales,
    );
    const i = textes.indexOf(m);
    return (
      tout.lignes.find((l) => l.label === `L${i}`)?.montant ??
      tout.refusees.find((r) => r.texte.includes(`;L${i};`))?.motif
    );
  });

describe("un relevé collé se lit, ou se rend", () => {
  it("lit les dates courantes et refuse celles qui n'existent pas", () => {
    const { lignes, refusees } = lireLeReleveColle(
      [
        "Date;Libellé;Montant",
        "2026-12-01;UN;-10,000",
        "3/12/2026;DEUX;-20,000;REF 7",
        "04.12.2026\tTROIS\t30,000",
        "30/02/2026;QUATRE;5,000",
        "03/12/26;CINQ;5,000",
        "SEPT;5,000",
      ].join("\n"),
      3,
    );
    expect(lignes).toEqual([
      { at: "2026-12-01", label: "UN", montant: "-10.000", reference: null },
      { at: "2026-12-03", label: "DEUX", montant: "-20.000", reference: "REF 7" },
      { at: "2026-12-04", label: "TROIS", montant: "30.000", reference: null },
    ]);
    expect(refusees.map((r) => [r.texte.split(";")[1], r.motif])).toEqual([
      ["QUATRE", "date"],
      ["CINQ", "date"],
      ["5,000", "colonnes"],
    ]);
  });

  it("lit les milliers, quel que soit leur signe", () => {
    expect(montants(["-1.200,000", "1 200,5", "\u2212 12\u00a0345,678", "+7"])).toEqual([
      "-1200.000",
      "1200.5",
      "-12345.678",
      "7",
    ]);
    expect(montants(["1,200.50", "3.25"])).toEqual(["1200.50", "3.25"]);
  });

  it("un montant que deux lectures se disputent suit son relevé, ou se refuse", () => {
    expect(montants(["1.200", "0.500"])).toEqual(["1.200", "0.500"]);
    expect(montants(["-1,190", "5,000"])).toEqual(["-1.190", "5.000"]);
    expect(montants(["1.200,000", "40.000"])).toEqual(["1200.000", "montant_ambigu"]);
    expect(montants(["1.200", "1,200"])).toEqual(["montant_ambigu", "montant_ambigu"]);
    expect(montants(["1.200.000"])).toEqual(["montant_ambigu"]);
  });

  it("une ligne sans argent se refuse : rien ne la rapprocherait jamais", () => {
    expect(montants(["0", "-0,000", "0.500"])).toEqual(["montant_nul", "montant_nul", "0.500"]);
  });

  it("dans une devise à deux décimales, trois chiffres sont des milliers", () => {
    expect(montants(["1.200", "3,50"], 2)).toEqual(["1200", "3.50"]);
    expect(montants(["3,5055"], 2)).toEqual(["montant"]);
  });

  it("refuse ce qui n'est pas un montant", () => {
    expect(montants(["", "abc", "12 5,000", "1,2,3"])).toEqual([
      "montant",
      "montant",
      "montant",
      "montant",
    ]);
  });
});

describe("une opération n'entre qu'une fois au compte", () => {
  const op = (label: string, montant = "-5.000", at = "2026-12-01") => ({ at, label, montant });

  it("deux opérations identiques le même jour sont deux opérations", () => {
    const lues = [op("COMMISSION"), op("COMMISSION")];
    expect(operationsDejaAuCompte(lues, [])).toEqual([null, null]);
    expect(operationsDejaAuCompte(lues, [op("Commission.")])).toEqual([op("Commission."), null]);
    expect(operationsDejaAuCompte(lues, lues)).toEqual(lues);
  });

  it("un libellé lu autrement se reconnaît quand le relevé recouvre le compte", () => {
    const auCompte = [op("LOYER", "-900.000"), op("FRAIS SMS")];
    expect(operationsDejaAuCompte([op("LOYER", "-900"), op("FRA1S SMS")], auCompte)).toEqual(
      auCompte,
    );
    expect(operationsDejaAuCompte([op("VIR AMEL")], auCompte)).toEqual([null]);
  });

  it("une opération nouvelle prend le rang suivant", () => {
    expect(rangsDesNouvelles([op("A"), op("B"), op("C", "1")], [op("X"), op("Y")])).toEqual([
      3, 4, 1,
    ]);
  });
});
