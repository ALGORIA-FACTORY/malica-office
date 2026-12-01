/**
 * Chaque raison de lecture se dit dans les trois langues, avec les mêmes paramètres (fr, en, ar), et
 * l'écran sait toutes les dire : une raison que le jugement pose sans phrase afficherait une clé nue.
 * L'arabe n'est pas un repli du français (RTL).
 */
import { describe, expect, it } from "vitest";

import { RAISONS_DE_LECTURE } from "@malica/socle/lecture-par-champ";
import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";

import { raisonDeLecture } from "@/lib/fiche-de-la-piece";

const parametres = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const dict = (d: unknown) => d as Record<string, string>;

const CLES = [
  ...RAISONS_DE_LECTURE.map((r) => `pme.lecture.raison.${r}`),
  "pme.lecture.globalePeuSure",
];

describe("les raisons de lecture se traduisent", () => {
  it.each(RAISONS_DE_LECTURE)("%s : l'écran sait la dire", (raison) => {
    expect(raisonDeLecture({ champ: raison }, "champ")).toBe(`pme.lecture.raison.${raison}`);
  });

  it.each(CLES)("%s : une phrase dans chaque langue, mêmes paramètres", (cle) => {
    for (const d of [fr, en, ar]) {
      expect(dict(d)[cle]?.trim().length ?? 0).toBeGreaterThan(0);
      expect(parametres(dict(d)[cle]!)).toEqual(parametres(dict(fr)[cle]!));
    }
  });

  it("l'arabe n'est pas le français recopié", () => {
    for (const cle of CLES) expect(dict(ar)[cle]).not.toBe(dict(fr)[cle]);
  });
});
