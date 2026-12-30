/**
 * Une date dont un caractère est douteux reste à vérifier.
 *
 * Une OCR rend certains chiffres par une lettre (`ref.glyphes_confondus`) : « 23/11/2026 » relevé
 * « Z3/11/2026 ». Le lire « 3/11/2026 » donnerait une date bien formée, et une autre date. Elle
 * reste vide, donc à vérifier. Un nombre complet, un mot collé (« le12/09/2026 ») ou le filet d'un
 * tableau (« |12/09/2026 ») ne laissent aucun doute : la date se lit.
 *
 *   node --experimental-strip-types --test src/malica/lecture/une-date-au-caractere-douteux-reste-a-verifier.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PageToken } from "@malica/socle/ports/malica";

import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { datesDuPlan } from "./experts.ts";
import { normalizeDate, resolveFromTokenPlan } from "./token-plan.ts";

const DATES = REGLES_DE_LECTURE_D_ESSAI.dates;

const jeton = (text: string): PageToken => ({
  page: 1,
  ordinal: 0,
  text,
  x0: 0.1,
  x1: 0.2,
  y0: 0.1,
  y1: 0.12,
});

const DOUTEUSES = [
  "Z3/11/2026",
  "l2/12/2026",
  "|3/11/2026",
  "S1/12/2026",
  "O5/12/2026",
  "2026-11-2l",
  "12/11/20Z6",
  "15/12/20 26",
  "l5 décembre 2026",
  "ll/12/2026",
  "Date|Z3/11/2026",
  "Date|3/11/2026",
  "115 décembre 2026",
];

const SURES: readonly (readonly [string, string])[] = [
  ["3/11/2026", "2026-11-03"],
  ["le12/09/2026", "2026-09-12"],
  ["le2/09/2026", "2026-09-02"],
  ["Échéance:3/11/2026", "2026-11-03"],
  ["|12/09/2026", "2026-09-12"],
  ["Date|12/09/2026", "2026-09-12"],
  ["12/11/2026|", "2026-11-12"],
  ["2026-11-12T10:00", "2026-11-12"],
  ["15/12/20", "2020-12-15"],
  ["15/12/26", "2026-12-15"],
  ["15 décembre 2026", "2026-12-15"],
  ["Tunis, le 5 décembre 2026", "2026-12-05"],
  ["15décembre2026", "2026-12-15"],
  ["15avril2026", "2026-04-15"],
  ["15 avril2026", "2026-04-15"],
];

describe("une date au caractère douteux reste à vérifier", () => {
  for (const texte of DOUTEUSES)
    it(`« ${texte} » ne rend aucune date`, () => {
      assert.equal(normalizeDate(texte, DATES), null);
      assert.equal(datesDuPlan([jeton(texte)], { dates: DATES })[0]!.date, null);
      const lue = resolveFromTokenPlan(
        [jeton(texte)],
        "document_date",
        { page: 1, ordinal: 0 },
        { date: DATES },
      );
      assert.equal(lue.value, null);
      assert.equal(lue.flag?.code, "DATE_UNREADABLE");
    });

  for (const [texte, attendue] of SURES)
    it(`« ${texte} » se lit ${attendue}`, () => {
      assert.equal(datesDuPlan([jeton(texte)], { dates: DATES })[0]!.date, attendue);
    });

  it("chaque mois en lettres se lit de même, collé au jour ou à l'année", () => {
    const lire = (texte: string) => datesDuPlan([jeton(texte)], { dates: DATES })[0]!.date;
    const lus = [...JSON.stringify(DATES.mois).matchAll(/"([\p{L}\p{M}]{3,})"/gu)]
      .map((m) => m[1]!)
      .filter((mois) => lire(`15 ${mois} 2026`));
    assert.ok(lus.length >= 12);
    for (const mois of lus)
      for (const texte of [`15${mois}2026`, `15 ${mois}2026`, `15${mois} 2026`])
        assert.equal(lire(texte), lire(`15 ${mois} 2026`), texte);
  });
});
