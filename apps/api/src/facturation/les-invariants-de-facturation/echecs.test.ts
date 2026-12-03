/**
 * La mécanique des échecs connus, sans base : un échec hors liste est un échec, un échec listé qui
 * passe est une erreur (la ligne doit partir), un échec sur un invariant non déclaré est un échec,
 * et le mode strict tient la liste pour vide.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { classer, lireLesEchecsConnus, lireToutesLesLignes, type EntreeConnue } from "./echecs.ts";

const LIGNE: EntreeConnue = {
  id: "ligne-de-test",
  lot: "P1 (fixture de test)",
  titre: "Une ligne de fixture, pour éprouver la mécanique",
  selecteur: { famille: "b", n: [1, 2] },
  invariants: ["I3", "I24"],
};

describe("le classement des échecs face à la liste des échecs connus", () => {
  it("un cas qui passe et qu'aucune ligne ne vise est ok", () => {
    assert.equal(classer([], { famille: "a" }, [LIGNE]).sorte, "ok");
  });

  it("un échec visé par une ligne qui le déclare est connu", () => {
    assert.equal(classer(["I3"], { famille: "b", n: 2 }, [LIGNE]).sorte, "connu");
  });

  it("un échec qu'aucune ligne ne vise est inconnu : le test échoue", () => {
    assert.equal(classer(["I3"], { famille: "a", n: 2 }, [LIGNE]).sorte, "inconnu");
    assert.equal(classer(["I3"], { famille: "b", n: 3 }, [LIGNE]).sorte, "inconnu");
  });

  it("un échec sur un invariant que la ligne ne déclare pas est nouveau : le test échoue", () => {
    const s = classer(["I3", "I10"], { famille: "b", n: 1 }, [LIGNE]);
    assert.deepEqual(s.sorte === "nouveau" ? s.echecs : null, ["I10"]);
  });

  it("une erreur d'exécution n'est jamais connue d'avance", () => {
    assert.equal(classer(["ERR"], { famille: "b", n: 1 }, [LIGNE]).sorte, "nouveau");
  });

  it("un cas listé qui passe devient une erreur : la ligne doit partir", () => {
    assert.equal(classer([], { famille: "b", n: 1 }, [LIGNE]).sorte, "a_retirer");
  });
});

describe("le mode strict", () => {
  it("rend une liste vide : plus aucun défaut n'est connu", () => {
    assert.deepEqual(lireLesEchecsConnus(new Set(), true), []);
    // La liste du dépôt est vide : aucun défaut n'est connu, strict ou non (une ligne qui revient se voit ici).
    assert.deepEqual(lireLesEchecsConnus(new Set(), false), []);
  });

  it("chaque ligne de la liste a un lot, une raison nommée, et au moins un invariant", () => {
    for (const l of lireToutesLesLignes()) {
      assert.match(l.lot, /^P\d \(/, `${l.id} : le lot est nommé`);
      assert.ok(l.titre.length > 40, `${l.id} : la raison est nommée`);
      assert.ok(l.invariants.length > 0, `${l.id} : un invariant déclaré`);
    }
  });
});
