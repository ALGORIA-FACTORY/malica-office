/**
 * Une photo prise de travers : l'OCR lit la page redressée et remise d'aplomb, et ses jetons
 * portent leurs coordonnées dans CETTE page (le moteur y raisonne en rangées droites). L'écran,
 * lui, montre l'image reçue : la citation y est portée par l'homographie que l'OCR rend
 * (`versLaPhoto`). Sans homographie, rien ne change.
 *
 *   node --experimental-strip-types --test src/malica/lecture/la-citation-se-surligne-sur-l-image-montree.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PageToken } from "./token-plan.ts";
import { resolveFromTokenPlan } from "./token-plan.ts";

const jeton = (versLaPhoto?: readonly number[]): PageToken => ({
  page: 1,
  ordinal: 0,
  text: "Sahel",
  x0: 0.2,
  y0: 0.4,
  x1: 0.4,
  y1: 0.5,
  ...(versLaPhoto ? { versLaPhoto } : {}),
});

const cadre = (t: PageToken) =>
  resolveFromTokenPlan([t], "raison_sociale_emetteur", { page: 1, ordinal: 0 }, "text").citation
    ?.bbox;

const proche = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

describe("la citation se surligne sur l'image montrée", () => {
  it("sans homographie, le cadre du jeton tel quel", () => {
    assert.deepEqual(cadre(jeton()), { x0: 0.2, y0: 0.4, x1: 0.4, y1: 0.5 });
  });

  it("la page lue dans un cadre de la photo : le cadre suit (échelle et décalage)", () => {
    // la page occupe la photo de (0.1, 0.05) à (0.9, 0.85)
    const b = cadre(jeton([0.8, 0, 0.1, 0, 0.8, 0.05, 0, 0, 1]))!;
    proche(b.x0, 0.26);
    proche(b.y0, 0.37);
    proche(b.x1, 0.42);
    proche(b.y1, 0.45);
  });

  it("une rotation : le cadre rendu englobe les quatre coins tournés, borné à l'image", () => {
    const a = (10 * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const b = cadre(jeton([c, -s, 0, s, c, 0, 0, 0, 1]))!;
    const coins = [
      [0.2, 0.4],
      [0.4, 0.4],
      [0.4, 0.5],
      [0.2, 0.5],
    ].map(([x, y]) => [c * x! - s * y!, s * x! + c * y!]);
    proche(b.x0, Math.max(0, Math.min(...coins.map((p) => p[0]!))));
    proche(b.x1, Math.max(...coins.map((p) => p[0]!)));
    proche(b.y0, Math.min(...coins.map((p) => p[1]!)));
    proche(b.y1, Math.max(...coins.map((p) => p[1]!)));
  });
});
