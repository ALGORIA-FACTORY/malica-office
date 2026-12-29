/**
 * Une date mise en forme par `Intl` porte ses propres marques de sens en arabe. Enfermée dans
 * `dir="ltr"`, « 31/12 » s'affiche « 3112/ » : une date se pose sans ce sens imposé, qui reste
 * réservé aux montants, aux matricules et aux périodes (`AAAA-MM`).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const DATE =
  "(?:dateEnChiffres|dateEnLettres|jourEtMois|jourOuInstant|jourDeLaPiece|DateTimeFormat)";
/** Un élément de sens imposé dont le contenu commence par une date, ou une date isolée en ltr. */
const FAUTES = [
  new RegExp(`dir="ltr"[^<>]*>\\s*\\{[^<]*?${DATE}\\b`, "g"),
  new RegExp(`isoleEnLtr\\([^)]*?${DATE}\\b`, "g"),
];

describe("une date en arabe", () => {
  it("n'est jamais enfermée dans un sens de gauche à droite", () => {
    const fautes = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx") && !f.includes("__tests__"))
      .flatMap((f) => {
        const source = readFileSync(join(SRC, f), "utf8");
        return FAUTES.flatMap((motif) =>
          [...source.matchAll(motif)].map(
            (m) => `${f}:${source.slice(0, m.index).split("\n").length}`,
          ),
        );
      });
    expect(fautes).toEqual([]);
  });
});
