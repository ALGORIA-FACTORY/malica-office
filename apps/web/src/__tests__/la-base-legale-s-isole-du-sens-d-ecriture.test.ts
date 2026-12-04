/**
 * La base légale d'une échéance s'isole du sens d'écriture (recette H, H-02).
 *
 * La règle (« 15 premiers jours du mois suivant celui de réalisation du CA ») et l'article
 * viennent du pack fiscal, en français seulement : leur traduction juridique attend un juriste
 * arabophone (décision ouverte). En attendant, l'écran arabe les montre isolés (`<bdi>`, langue
 * déclarée) : le « 15 » ne passe plus en fin de phrase et la ligne ne casse plus l'écran RTL.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(__dirname, "../routes/_authenticated/cabinet.echeances.tsx"),
  "utf8",
);

describe("la base légale d'une échéance s'isole du sens d'écriture (H-02)", () => {
  it("la règle et l'article ne s'écrivent jamais hors d'un <bdi>", () => {
    const expressions = [
      "{e.regle}",
      "{e.regle ?? e.article}",
      '{e.article ?? e.texteSource ?? "—"}',
    ];
    for (const expr of expressions) {
      const occurrences = source.split(expr).length - 1;
      expect(occurrences, expr).toBeGreaterThan(0);
      const isolees = source.match(
        new RegExp(`<bdi[^>]*>\\s*${expr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*</bdi>`, "g"),
      );
      expect(isolees?.length ?? 0, expr).toBe(occurrences);
    }
  });
});
