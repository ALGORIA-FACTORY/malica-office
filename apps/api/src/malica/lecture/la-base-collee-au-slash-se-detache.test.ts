/**
 * Le « / » d'assiette collé au nombre se détache au découpage en mots (pilote du 12 décembre
 * 2026, ticket de pharmacie à deux taux : « TVA 7% /22,020 »). Le nombre devient un mot, sa
 * citation le pointe ; un « / » de date, de conditionnement ou de matricule reste dans son mot.
 *
 *   node --experimental-strip-types --test src/malica/lecture/la-base-collee-au-slash-se-detache.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decouperEnMots, motsDuTexte } from "./mots.ts";

const BOITE = { x0: 0.1, y0: 0.5, x1: 0.5, y1: 0.52 };
const textes = (t: string) => decouperEnMots(t, BOITE, 1, 0).map((m) => m.text);

describe("la base collée au « / » se détache", () => {
  it("en début de mot : « TVA 7% /22,020 »", () => {
    assert.deepEqual(textes("TVA 7% /22,020"), ["TVA", "7%", "/", "22,020"]);
  });

  it("après un « % » : « TVA 19%/79,400 »", () => {
    assert.deepEqual(textes("TVA 19%/79,400"), ["TVA", "19%", "/", "79,400"]);
  });

  it("en chiffres arabes aussi", () => {
    assert.deepEqual(textes("/٢٢٫٠٢٠"), ["/", "٢٢٫٠٢٠"]);
  });

  it("une date, un conditionnement, un matricule, une fraction restent entiers", () => {
    for (const t of ["11/12/2026", "B/12", "1077315M/A/P/000", "1/2", "N°/123", "/A"])
      assert.deepEqual(textes(t), [t], t);
  });

  it("chaque mot garde sa place dans la boîte, et les ordinaux se suivent", () => {
    const mots = decouperEnMots("TVA 7% /22,020", BOITE, 1, 10);
    assert.deepEqual(
      mots.map((m) => m.ordinal),
      [10, 11, 12, 13],
    );
    const [, , slash, nombre] = mots;
    assert.ok(slash!.x1 <= nombre!.x0 + 1e-9, "le nombre est à droite du « / »");
    assert.ok(Math.abs(nombre!.x1 - BOITE.x1) < 1e-9, "le nombre finit la boîte");
  });

  it("la position de chaque mot est celle de son texte", () => {
    const t = "TVA 7% /22,020";
    for (const { debut, mot } of motsDuTexte(t))
      assert.equal(t.slice(debut, debut + mot.length), mot);
  });
});
