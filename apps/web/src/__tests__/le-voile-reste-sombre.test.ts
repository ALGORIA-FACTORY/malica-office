// @vitest-environment node
/**
 * Derrière un tiroir ou une fenêtre, le voile assombrit la page, en clair comme en sombre.
 *
 * La couleur du texte s'inverse en sombre : un voile tiré d'elle blanchissait la page au lieu de
 * l'éteindre. Le voile a sa propre couleur (`bg-voile`, `styles.css`).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
/** Une surface qui couvre la page (`inset-0`) ou le reste d'un tiroir (`flex-1`), teintée du texte. */
const VOILE_DU_TEXTE =
  /className="(?=[^"]*\b(?:inset-0|flex-1)\b)(?=[^"]*\bbg-foreground\/\d)[^"]*"/;

describe("le voile", () => {
  it("n'est jamais tiré de la couleur du texte", () => {
    const fautifs = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx") && !f.includes("__tests__"))
      .filter((f) => VOILE_DU_TEXTE.test(readFileSync(join(SRC, f), "utf8")));
    expect(fautifs).toEqual([]);
  });
});
