/**
 * Le défilement d'un texte trop long : son aller-retour, et sa fin sous cinq secondes (WCAG 2.2.2).
 */
import { describe, expect, it } from "vitest";

import {
  avanceeDuPassage,
  DEPART_DU_PASSAGE,
  dureeDeLAller,
  finDuPassage,
} from "@/lib/passage-du-texte";

describe("le passage d'un texte trop long", () => {
  it("part du début, va au bout, s'y arrête, revient", () => {
    const aller = dureeDeLAller(200);
    expect(avanceeDuPassage(-1, aller)).toBe(0);
    expect(avanceeDuPassage(aller / 2, aller)).toBeCloseTo(0.5);
    expect(avanceeDuPassage(aller, aller)).toBe(1);
    expect(avanceeDuPassage(aller + 300, aller)).toBe(1);
    expect(avanceeDuPassage(finDuPassage(aller), aller)).toBe(0);
  });

  it("tient sous cinq secondes, même pour un nom très long (WCAG 2.2.2)", () => {
    expect(DEPART_DU_PASSAGE + finDuPassage(dureeDeLAller(5000))).toBeLessThan(5000);
  });
});
