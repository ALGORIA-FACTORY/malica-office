/**
 * Les cibles tactiles mesurent au moins 24 px (WCAG 2.2, 2.5.8 ; recette du 3 décembre 2026, A-10).
 *
 * Mesuré : « Mot de passe oublié ? » 20 px de haut, le sélecteur de langue de la barre PME 17 px.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function regle(feuille: string, selecteur: string): string {
  const css = readFileSync(path.resolve(__dirname, "..", feuille), "utf8");
  const i = css.indexOf(`${selecteur} {`);
  expect(i, `${selecteur} dans ${feuille}`).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf("}", i));
}

describe("les petites cibles ont 24 px", () => {
  it("« Mot de passe oublié ? » et les liens de l'écran de connexion", () => {
    expect(regle("styles-connexion.css", ".cx-link-btn")).toMatch(/min-height:\s*24px/);
  });

  it("le sélecteur de langue de la barre PME", () => {
    const r = regle(
      "styles-pme-bureau-coque.css",
      '[data-surface="pme"] .nav .compte button[aria-pressed]',
    );
    expect(r).toMatch(/min-height:\s*24px/);
    expect(r).toMatch(/min-width:\s*24px/);
  });
});
