/**
 * Une date arabe en mots, « 25 جوان 2026 », s'imprime de droite à gauche : son premier jeton
 * (le jour) est à DROITE, le mois et l'année à sa gauche, et l'OCR glisse un deux-points seul
 * entre le jour et le mois (« التاريخ | 25 | : | جوان | 2026 »). Jeu des factures tunisiennes
 * du 5 décembre 2026 : aucune date arabe en mots n'était lue.
 *
 * Ce qui ne change pas : une rangée de gauche à droite se lit de gauche à droite, et des
 * morceaux qui ne font pas une date restent sans date.
 *
 *   node --experimental-strip-types --test src/malica/lecture/la-date-arabe-en-mots-se-lit-de-droite-a-gauche.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { datesDuPlan } from "./experts.ts";

const jeton = (ordinal: number, text: string, x0: number, x1: number) => ({
  page: 1,
  ordinal,
  text,
  x0,
  x1,
  y0: 0.2,
  y1: 0.224,
});

describe("une date en mots se lit dans le sens de sa rangée", () => {
  it("de droite à gauche, le deux-points glissé entre le jour et le mois sauté", () => {
    const plan = [
      jeton(32, "التاريخ", 0.891, 0.937),
      jeton(33, "25", 0.857, 0.871),
      jeton(34, ":", 0.877, 0.884),
      jeton(35, "جوان", 0.815, 0.851),
      jeton(36, "2026", 0.769, 0.807),
    ];
    const lues = datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI);
    assert.deepEqual(lues[1], { date: "2026-06-25", date_fin: 36 });
    assert.ok(lues.filter((l) => l.date !== null).length === 1, JSON.stringify(lues));
  });

  it("de droite à gauche, le deux-points collé au jour relu sans lui (FACT_068)", () => {
    const plan = [
      jeton(28, "التارخ", 0.888, 0.93),
      jeton(29, "27:", 0.851, 0.88),
      jeton(30, "جويلية", 0.805, 0.844),
      jeton(31, "2026", 0.758, 0.796),
    ];
    const lues = datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI);
    assert.deepEqual(lues[1], { date: "2026-07-27", date_fin: 31 });
    assert.ok(lues.filter((l) => l.date !== null).length === 1, JSON.stringify(lues));
  });

  it("un deux-points ne fabrique pas une date chiffrée", () => {
    const plan = [jeton(0, "10:05:2026", 0.1, 0.2)];
    assert.equal(datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI)[0]!.date, null);
  });

  it("de gauche à droite, comme avant", () => {
    const plan = [
      jeton(0, "Le", 0.1, 0.13),
      jeton(1, "25", 0.14, 0.16),
      jeton(2, "juin", 0.17, 0.2),
      jeton(3, "2026", 0.21, 0.25),
    ];
    assert.deepEqual(datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI)[1], {
      date: "2026-06-25",
      date_fin: 3,
    });
  });

  it("des morceaux qui ne font pas une date restent sans date", () => {
    const plan = [
      jeton(0, "25", 0.857, 0.871),
      jeton(1, "قطعة", 0.815, 0.851),
      jeton(2, "2026", 0.769, 0.807),
    ];
    assert.ok(datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI).every((l) => l.date === null));
  });
});
