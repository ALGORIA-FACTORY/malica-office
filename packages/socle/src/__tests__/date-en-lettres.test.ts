/**
 * La date écrite en toutes lettres (audit OCR du 8 décembre 2026, E-14) : l'usage des PV.
 * Le lexique est celui du pack d'essai, tel que la base le porte (aucun mot recopié ici).
 */
import { describe, expect, it } from "vitest";

import { lireLaDateEnLettres, type LexiqueDesDates } from "../date-en-lettres.ts";

import { DATES_D_ESSAI, LEXIQUE_D_ESSAI } from "./regles-de-lecture-d-essai.ts";

const LEXIQUE: LexiqueDesDates = {
  mois: DATES_D_ESSAI.mois,
  suffixesOrdinaux: DATES_D_ESSAI.suffixesOrdinaux,
  nombres: LEXIQUE_D_ESSAI,
  mots: DATES_D_ESSAI.lettres!.mots,
};

const lire = (phrase: string) => lireLaDateEnLettres(phrase.split(" "), LEXIQUE);

describe("la date en toutes lettres", () => {
  it("jour, mois, année en lettres", () => {
    expect(lire("trente juin deux mille vingt-six")).toEqual({
      annee: 2026,
      mois: 6,
      jour: 30,
      mots: 5,
    });
  });
  it("un jour composé avec liaison, l'année en chiffres", () => {
    expect(lire("trente et un décembre 2025")).toMatchObject({ annee: 2025, mois: 12, jour: 31 });
  });
  it("l'ordinal du premier jour", () => {
    expect(lire("premier mars deux mille vingt-six")).toMatchObject({ jour: 1, mois: 3 });
  });
  it("l'année d'abord : « L'an deux mille vingt-six, le vingt-deux juin »", () => {
    expect(lire("deux mille vingt-six, le vingt-deux juin, à dix heures")).toEqual({
      annee: 2026,
      mois: 6,
      jour: 22,
      mots: 6,
    });
  });
  it("en arabe : ordinal, article, liaisons", () => {
    expect(lire("الثاني والعشرين من شهر جوان سنة ألفين وستة وعشرين")).toEqual({
      annee: 2026,
      mois: 6,
      jour: 22,
      mots: 9,
    });
  });
  it("une date qui n'existe pas n'est pas rendue", () => {
    expect(lire("trente février deux mille vingt-six")).toBeNull();
  });
  it("un montant en lettres n'est pas une date", () => {
    expect(lire("mille deux cents dinars")).toBeNull();
  });
  it("une date toute en chiffres n'est pas l'affaire de ce lecteur", () => {
    expect(lire("22 juin 2026")).toBeNull();
  });
  it("un mot inconnu entre deux parties arrête la lecture", () => {
    expect(lire("trente juin quelque deux mille vingt-six")).toBeNull();
  });
});
