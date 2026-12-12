/**
 * Un matricule imprimé groupe par groupe (« 1958330 | V | A | M | 000 ») tient en cinq jetons :
 * la fenêtre de lecture s'arrêtait à quatre, il ne se lisait pas (banc du 12 décembre 2026).
 * Elle se calcule désormais sur la forme du pack (le noyau, la lettre, puis chaque groupe).
 *
 * Garde : le matricule commence dans le jeton qui le porte. Un nombre voisin de la rangée
 * (« 12 | 1958330V/A/M/000 ») ne s'attribue pas un matricule que les jetons suivants portent
 * déjà seuls.
 *
 * L'identifiant unique RNE (décision du dirigeant, 12 décembre 2026) : ses étiquettes se
 * retirent comme « MF », et il ne sert d'identité au dossier que si sa lettre tient la règle.
 *
 *   node --experimental-strip-types --test src/malica/lecture/le-matricule-en-cinq-morceaux-et-le-rne-se-lisent.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { identiteDuDossier, normaliserMatricule } from "@malica/socle/matricule";

import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { identifiantsDuPlan } from "./experts.ts";

const jeton = (ordinal: number, text: string, x0: number, x1: number) => ({
  page: 1,
  ordinal,
  text,
  x0,
  x1,
  y0: 0.2,
  y1: 0.224,
});

const format = REGLES_DE_LECTURE_D_ESSAI.matricule;
const MATRICULE = "1958330V/A/M/000";

describe("un matricule imprimé en morceaux se lit", () => {
  it("en cinq jetons, groupe par groupe", () => {
    const plan = [
      jeton(0, "1958330", 0.1, 0.16),
      jeton(1, "V", 0.17, 0.18),
      jeton(2, "A", 0.19, 0.2),
      jeton(3, "M", 0.21, 0.22),
      jeton(4, "000", 0.23, 0.26),
    ];
    const lus = identifiantsDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI);
    assert.deepEqual(lus[0], [
      { format: REGLES_DE_LECTURE_D_ESSAI.codeDuMatricule, valeur: MATRICULE, fin: 4 },
    ]);
    assert.equal(lus.flat().length, 1, JSON.stringify(lus));
  });

  it("en cinq jetons séparés par des « / » seuls, qui ne comptent pas", () => {
    const plan = [
      jeton(0, "1958330", 0.1, 0.16),
      jeton(1, "V", 0.17, 0.18),
      jeton(2, "/", 0.185, 0.19),
      jeton(3, "A", 0.195, 0.2),
      jeton(4, "/", 0.205, 0.21),
      jeton(5, "M", 0.215, 0.22),
      jeton(6, "/", 0.225, 0.23),
      jeton(7, "000", 0.235, 0.26),
    ];
    const lus = identifiantsDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI);
    assert.equal(lus[0]?.[0]?.valeur, MATRICULE);
    assert.equal(lus[0]?.[0]?.fin, 7);
  });

  it("un nombre voisin ne s'attribue pas le matricule du jeton suivant", () => {
    const plan = [jeton(0, "12", 0.05, 0.08), jeton(1, MATRICULE, 0.1, 0.26)];
    const lus = identifiantsDuPlan(plan, REGLES_DE_LECTURE_D_ESSAI);
    assert.deepEqual(lus[0], []);
    assert.equal(lus[1]?.[0]?.valeur, MATRICULE);
  });
});

describe("l'identifiant unique RNE", () => {
  it("son étiquette se retire comme « MF »", () => {
    assert.equal(normaliserMatricule(`RNE : ${MATRICULE}`, format).complet, MATRICULE);
    assert.equal(normaliserMatricule(`R.N.E 1958330V`, format).cle, "1958330V");
    assert.equal(normaliserMatricule(`Identifiant unique : 1958330V`, format).cle, "1958330V");
    assert.equal(normaliserMatricule(`المعرف الوحيد 1958330V`, format).cle, "1958330V");
  });

  it("le matricule inscrit reste l'identité du dossier", () => {
    assert.equal(identiteDuDossier(MATRICULE, "1234567X", format), MATRICULE);
  });

  it("sans matricule, l'identifiant dont la lettre tient la règle prend sa place", () => {
    assert.equal(identiteDuDossier(null, "1958330V", format), "1958330V");
    assert.equal(identiteDuDossier("  ", "1958330 v", format), "1958330V");
  });

  it("une lettre discordante ne prouve rien : pas d'identité", () => {
    assert.equal(identiteDuDossier(null, "1958330W", format), null);
    assert.equal(identiteDuDossier(null, null, format), null);
  });

  it("sans règle de lettre au pack, il ne sert pas", () => {
    assert.equal(identiteDuDossier(null, "1958330V", { ...format, controle: null }), null);
  });
});
