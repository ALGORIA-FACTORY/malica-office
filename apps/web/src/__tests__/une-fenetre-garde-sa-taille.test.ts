/**
 * Une fenêtre garde sa taille (16 décembre 2026).
 *
 * La fenêtre « Préparer le téléchargement » d'une pièce de la bibliothèque s'ouvrait en un petit
 * carré de 58 px, avec ses barres de défilement : elle est rangée dans `.cb-piece-gestes`, à côté
 * des boutons, et la règle qui donne 36 × 36 px à chaque enfant de cette rangée la touchait aussi.
 *
 * Verrou : une règle qui dimensionne TOUS les enfants d'une rangée de gestes (`> *`) n'existe
 * plus ; elle laisse les fenêtres (`dialog`) hors de son champ.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "styles-comptabilite-bureau.css"), "utf8");

describe("une fenêtre rangée parmi des boutons", () => {
  it("n'est pas dimensionnée comme un bouton", () => {
    const fautives = css.match(/\.cb-[a-z-]*gestes\s*>\s*\*/g) ?? [];
    expect(fautives).toEqual([]);
    expect(css).toMatch(/\.cb-piece-gestes > :not\(dialog\)/);
  });
});
