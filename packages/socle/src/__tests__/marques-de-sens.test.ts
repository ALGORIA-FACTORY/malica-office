/**
 * Les marques de sens d'écriture se retirent d'un nombre lu en arabe — et rien d'autre.
 *
 * Garantit que chaque marque invisible (droite-gauche, gauche-droite, lettre arabe,
 * encastrements, forçages, isolats) disparaît d'entre deux chiffres, et que chiffres
 * arabes, lettres, espaces et séparateurs restent intacts : une transcription, pas une
 * interprétation.
 */
import { describe, expect, it } from "vitest";

import { sansMarquesDeSens } from "../marques-de-sens.ts";

describe("les marques de sens d'écriture", () => {
  it("se retirent toutes, plage par plage", () => {
    const marques = ["‎", "‏", "؜", "‪", "‫", "‬", "‭", "‮"].concat(["⁦", "⁧", "⁨", "⁩"]);
    for (const m of marques)
      expect(sansMarquesDeSens(`1${m}9`), m.codePointAt(0)!.toString(16)).toBe("19");
  });

  it("ne touchent à rien d'autre : chiffres arabes, lettres, espaces et séparateurs restent", () => {
    const texte = "التاريخ : ٢٠٢٦/٠٢/١٩ — 25 107,734";
    expect(sansMarquesDeSens(texte)).toBe(texte);
  });
});
