/**
 * Chaque alerte de lecture se dit dans les trois langues, avec les mêmes paramètres (fr, en, ar).
 * Le type du dictionnaire garantit déjà la présence des clés ; cette épreuve garde leur sens :
 * aucune phrase vide, aucun paramètre perdu en route (RTL : l'arabe n'est pas un repli du français).
 */
import { describe, expect, it } from "vitest";

import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";

import { CLES_DE_LA_GARDE } from "../garde-de-verification";

const parametres = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("les alertes de lecture se traduisent", () => {
  it.each(CLES_DE_LA_GARDE)("%s : une phrase dans chaque langue, mêmes paramètres", (cle) => {
    for (const dict of [fr, en, ar] as Array<Record<string, string>>) {
      expect(dict[cle]?.trim().length ?? 0).toBeGreaterThan(0);
      expect(parametres(dict[cle]!)).toEqual(parametres((fr as Record<string, string>)[cle]!));
    }
  });

  it("l'arabe n'est pas le français recopié", () => {
    for (const cle of CLES_DE_LA_GARDE) {
      expect((ar as Record<string, string>)[cle]).not.toBe((fr as Record<string, string>)[cle]);
    }
  });
});
