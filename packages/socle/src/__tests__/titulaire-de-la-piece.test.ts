/**
 * Une pièce au nom d'une autre société se dit (OCR-38, recette du 27 novembre 2026).
 *
 * Une quittance adressée à une autre société se lisait comme celle du dossier : émetteur, date et
 * montant s'affichaient, aucun mot ne disait que le titulaire n'était pas la société. La règle est
 * déterministe : un matricule lu qui est celui du dossier, ou un nom lu qui est le sien (à la forme
 * juridique près), la place au nom de la société ; une partie lue et aucune qui soit la société la
 * dit « au nom d'une autre ». Rien de lu : elle ne dit rien (la lecture le dit déjà).
 *
 * Noms et matricules : fictifs.
 */
import { describe, expect, it } from "vitest";

import { auNomDeLaSociete } from "../titulaire-de-la-piece.ts";
import { FORMAT_D_ESSAI } from "./regles-de-lecture-d-essai.ts";

const FORMES = new Set(["sarl", "suarl", "sa", "societe", "responsabilite", "limitee"]);
const DOSSIER = { nom: "ZELVARIA SARL", matricule: "1876543W/A/M/000" };
const verdict = (
  lues: { noms?: string[]; matricules?: string[] },
  dossier: { nom: string | null; matricule: string | null } = DOSSIER,
) =>
  auNomDeLaSociete(
    dossier,
    { noms: lues.noms ?? [], matricules: lues.matricules ?? [] },
    FORMAT_D_ESSAI,
    FORMES,
  );

describe("la pièce est-elle au nom de la société du dossier", () => {
  it("oui quand un matricule lu est celui du dossier, quelle que soit son écriture", () => {
    expect(verdict({ matricules: ["MF : 1876543W/A/M/000"] })).toBe(true);
    expect(verdict({ matricules: ["1589037M/P/M/000", "1876543W"] })).toBe(true);
  });

  it("oui quand un nom lu est celui du dossier, à la forme juridique et à la casse près", () => {
    expect(verdict({ noms: ["Zelvaria"] })).toBe(true);
    expect(verdict({ noms: ["société ZELVARIA SUARL"] })).toBe(true);
  });

  it("non quand les parties lues sont toutes d'une autre société (OCR-38)", () => {
    expect(
      verdict({
        noms: ["NORVALINE SOLUTIONS SARL", "SELVANE COMMERCE SARL"],
        matricules: ["1589037M/P/M/000"],
      }),
    ).toBe(false);
  });

  it("non quand seul un matricule est lu et que ce n'est pas le sien", () => {
    expect(verdict({ matricules: ["1589037M/P/M/000"] })).toBe(false);
  });

  it("une forme juridique seule ne fait pas un nom : « SARL » n'est pas ZELVARIA", () => {
    expect(verdict({ noms: ["SARL"] })).toBe(false);
  });

  it("un autre nom qui contient un mot du dossier n'est pas le dossier", () => {
    expect(verdict({ noms: ["ZELVARIA IMMOBILIERE SA"] })).toBe(false);
  });

  it("rien de lu : rien à dire (la lecture dit déjà qu'elle n'a rien lu)", () => {
    expect(verdict({})).toBeNull();
  });

  it("une fiche de dossier sans nom ni matricule ne se compare pas : rien à dire", () => {
    expect(
      verdict({ noms: ["NORVALINE SOLUTIONS SARL"] }, { nom: null, matricule: null }),
    ).toBeNull();
  });

  it("le matricule fait foi même sans nom au dossier", () => {
    expect(
      verdict(
        { noms: ["Autre nom"], matricules: ["1589037M/P/M/000"] },
        { nom: null, matricule: DOSSIER.matricule },
      ),
    ).toBe(false);
    expect(
      verdict({ matricules: [DOSSIER.matricule] }, { nom: null, matricule: DOSSIER.matricule }),
    ).toBe(true);
  });
});
