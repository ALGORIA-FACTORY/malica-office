/**
 * Recette du 27 novembre 2026 (UX-07) : « mêmes mots partout ». Côté PME, la structure qui tient la comptabilité
 * s'appelle « votre comptabilité » (fr), « your accounting team » (en), « محاسبتكم » (ar) — jamais « le cabinet »,
 * mot du métier de l'autre côté. Un nom propre se passe par la variable `{cabinet}`, qui n'est pas ce mot.
 */
import { MESSAGES } from "@malica/socle/messages";
import { describe, expect, it } from "vitest";

const SANS_VARIABLES = (s: string) => s.replace(/\{[^}]*\}/g, "");

describe("la PME ne lit pas « cabinet » dans sa propre langue (UX-07)", () => {
  const MOTS = { fr: /\bcabinets?\b/i, en: /\b(the firm|cabinet)\b/i, ar: /المكتب(?!ة)/ } as const;
  for (const l of ["fr", "en", "ar"] as const) {
    it(l, () => {
      const dict = MESSAGES[l] as Record<string, string>;
      const fautes = Object.entries(dict)
        .filter(([k, v]) => k.startsWith("pme.") && MOTS[l].test(SANS_VARIABLES(v)))
        .map(([k]) => k);
      expect(fautes).toEqual([]);
    });
  }
});
