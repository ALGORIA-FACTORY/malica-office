/**
 * La date d'un procès-verbal s'écrit en toutes lettres (audit OCR du 8 décembre 2026, E-14) :
 * « L'an deux mille vingt-six, le vingt-deux juin », « الثاني والعشرين من شهر جوان سنة ألفين
 * وستة وعشرين ». Elle se lit avec le lexique du pack (mois, nombres, mots des dates), portée par
 * son premier jeton et citée jusqu'au dernier (R2). Ce qui n'est pas une date reste sans date.
 *
 *   node --experimental-strip-types --test src/malica/lecture/la-date-en-lettres-d-un-pv-se-lit.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { datesDuPlan } from "./experts.ts";
import { normalizeDate } from "./token-plan.ts";

/** Une phrase, un jeton par mot, sur une rangée de gauche à droite. */
const phrase = (texte: string, y = 0.2) =>
  texte.split(" ").map((text, ordinal) => ({
    page: 1,
    ordinal,
    text,
    x0: 0.05 + ordinal * 0.06,
    x1: 0.1 + ordinal * 0.06,
    y0: y,
    y1: y + 0.02,
  }));

describe("la date en toutes lettres d'un PV", () => {
  it("l'année d'abord, portée par son premier mot et citée jusqu'au mois", () => {
    const plan = phrase("L'an deux mille vingt-six, le vingt-deux juin, à dix heures");
    const lues = datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI);
    assert.deepEqual(lues[1], { date: "2026-06-22", date_fin: 6 });
    assert.equal(lues.filter((l) => l.date !== null).length, 1, JSON.stringify(lues));
  });

  it("jour, mois, année en lettres", () => {
    const plan = phrase("réunie le trente juin deux mille vingt-six au siège");
    assert.deepEqual(datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI)[2], {
      date: "2026-06-30",
      date_fin: 6,
    });
  });

  it("en arabe", () => {
    const plan = phrase("بتاريخ الثاني والعشرين من شهر جوان سنة ألفين وستة وعشرين");
    assert.deepEqual(datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI)[1], {
      date: "2026-06-22",
      date_fin: 9,
    });
  });

  it("un montant en lettres n'est pas une date", () => {
    const plan = phrase("à la somme de mille deux cents dinars");
    assert.ok(datesDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI).every((l) => l.date === null));
  });

  it("une phrase de motif se normalise entière, ou pas du tout", () => {
    assert.equal(
      normalizeDate("trente juin deux mille vingt-six", REGLES_DE_LECTURE_D_ESSAI.dates),
      "2026-06-30",
    );
    assert.equal(
      normalizeDate("trente juin deux mille vingt-six au siège", REGLES_DE_LECTURE_D_ESSAI.dates),
      null,
    );
  });
});
