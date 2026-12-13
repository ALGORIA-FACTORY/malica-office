/**
 * Une facture étrangère imprime sa date en anglais (jeu du dirigeant, 50/18 : « Invoice date :
 * Jul 1, 2026 »). Les mois anglais et l'ordre mois-jour-année d'une date en lettres sont au pack
 * (`ref.mois_en_lettres`, `ref.conventions_de_date.ordres_en_lettres`) : le nom du mois dit son
 * rang, rien n'est deviné. Une date numérique garde l'ordre du pack.
 *
 *   node --experimental-strip-types --test src/malica/lecture/la-date-anglaise-se-lit.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { datesDuPlan } from "./experts.ts";
import { normalizeDate } from "./token-plan.ts";

const dates = REGLES_DE_LECTURE_D_ESSAI.dates;

/** Une phrase, un jeton par mot, sur une rangée de gauche à droite. */
const phrase = (texte: string) =>
  texte.split(" ").map((text, ordinal) => ({
    page: 1,
    ordinal,
    text,
    x0: 0.05 + ordinal * 0.06,
    x1: 0.1 + ordinal * 0.06,
    y0: 0.2,
    y1: 0.22,
  }));

describe("la date anglaise", () => {
  it("mois abrégé, jour, virgule, année", () => {
    assert.equal(normalizeDate("Jul 1, 2026", dates), "2026-07-01");
    assert.equal(normalizeDate("Sept. 30, 2026", dates), "2026-09-30");
    assert.equal(normalizeDate("December 3rd, 2026", dates), "2026-12-03");
  });

  it("jour, mois anglais, année", () => {
    assert.equal(normalizeDate("1st July 2026", dates), "2026-07-01");
    assert.equal(normalizeDate("15 Oct 2026", dates), "2026-10-15");
  });

  it("une date qui n'existe pas, ou sans année entière, reste absente", () => {
    assert.equal(normalizeDate("Feb 30, 2026", dates), null);
    assert.equal(normalizeDate("Jul 1, 26", dates), null);
    assert.equal(normalizeDate("Jul 2026", dates), null);
  });

  it("l'ordre d'une date numérique reste celui du pack", () => {
    assert.equal(normalizeDate("03/07/2026", dates), "2026-07-03");
  });

  it("sur le plan : portée par le mois, citée jusqu'à l'année", () => {
    const lues = datesDuPlan(phrase("Invoice date : Jul 1, 2026"), REGLES_DE_LECTURE_D_ESSAI);
    assert.deepEqual(lues[3], { date: "2026-07-01", date_fin: 5 });
    assert.equal(lues.filter((l) => l.date !== null).length, 1, JSON.stringify(lues));
  });

  it("un mois sans jour ni année n'est pas une date", () => {
    const lues = datesDuPlan(
      phrase("Payment due in May for 2026 orders"),
      REGLES_DE_LECTURE_D_ESSAI,
    );
    assert.ok(
      lues.every((l) => l.date === null),
      JSON.stringify(lues),
    );
  });
});
