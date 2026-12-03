/**
 * La vue d'une pièce typée et les étapes de sa lecture se disent dans les trois langues, avec les mêmes
 * paramètres (OCR-26, OCR-27). Le type du dictionnaire garantit la présence des clés ; cette épreuve
 * garde leur sens : aucune phrase vide, aucun paramètre perdu, l'arabe n'est pas le français recopié.
 */
import { describe, expect, it } from "vitest";

import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";

const dico = (d: unknown) => d as Record<string, string>;
const parametres = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const CLES = Object.keys(fr).filter((k) => /^pme\.(vue|lecture\.hf)\./.test(k));

describe("la vue de la lecture se traduit", () => {
  it("porte des clés à traduire", () => {
    expect(CLES.length).toBeGreaterThan(50);
  });

  it.each(CLES)("%s : une phrase dans chaque langue, mêmes paramètres, arabe distinct", (cle) => {
    for (const d of [fr, en, ar]) {
      expect(dico(d)[cle]?.trim().length ?? 0).toBeGreaterThan(0);
      expect(parametres(dico(d)[cle]!)).toEqual(parametres(dico(fr)[cle]!));
    }
    expect(dico(ar)[cle]).not.toBe(dico(fr)[cle]);
  });
});
