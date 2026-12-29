/**
 * Une quittance qui règle une facture se prouve par ses propres lignes (OCR-38).
 *
 * Constat (recette du 27 novembre 2026, quittance NORVALINE, « Tickets et reçus ») : le net reçu
 * n'était pas lu. La grille `recu_quittance` ne connaît que la quittance de LOYER : sa preuve
 * « montant reçu = loyer + TVA + charges + timbre − retenue » prenait « Montant TTC de la facture »
 * pour un loyer, et la retenue imprimée pour une retenue sur loyer — deux valeurs que la pièce
 * n'imprime pas (mesuré au banc : 14 valeurs inventées sur 20 quittances en texte).
 *
 * Une quittance du jeu mensuel imprime : le TTC de la facture réglée, la retenue à la source
 * (certificat remis) OU l'avoir déduit, et le net reçu. Net reçu = TTC − retenue − avoir.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/la-quittance-d-une-facture-se-prouve.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible, type SortieDuSudoku } from "@malica/sudoku";

import { ClientEnFile } from "../../../client-en-file.ts";
import type { ContexteDuSudoku } from "../sudoku.ts";
import { chargerLePlan, contexteDeLaGrille, lireAvecLaGrille } from "./jeu.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("la quittance d'une facture", { skip: !(BASE && moteurDisponible()) }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;

  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    contexte = (await contexteDeLaGrille(pool, "recu_quittance")).contexte;
  });
  after(async () => {
    await pool.end();
  });

  const v = (s: SortieDuSudoku, champ: string) => {
    const c = s.champs[champ];
    return c && c.statut !== "absent" ? c.valeur : null;
  };

  it("net reçu = TTC − retenue : prouvé, chaque valeur citée", () => {
    const s = lireAvecLaGrille(chargerLePlan("quittance-retenue"), contexte);
    assert.equal(s.issue, "prouvee");
    assert.equal(v(s, "ttc_facture_reglee"), "50414905");
    assert.equal(v(s, "retenue_source_reglement"), "756224");
    assert.equal(v(s, "montant_recu"), "49658681");
    for (const c of ["ttc_facture_reglee", "retenue_source_reglement", "montant_recu"])
      assert.ok((s.champs[c]?.refs.length ?? 0) > 0, `${c} cite son jeton`);
  });

  it("net reçu = TTC − avoir", () => {
    const s = lireAvecLaGrille(chargerLePlan("quittance-avoir"), contexte);
    assert.equal(s.issue, "prouvee");
    assert.equal(v(s, "ttc_facture_reglee"), "33137550");
    assert.equal(v(s, "avoir_deduit"), "4342694");
    assert.equal(v(s, "montant_recu"), "28794856");
  });

  it("ni retenue ni avoir : net reçu = TTC, sans retenue inventée", () => {
    const s = lireAvecLaGrille(chargerLePlan("quittance-nette"), contexte);
    assert.equal(s.issue, "prouvee");
    assert.equal(v(s, "montant_recu"), v(s, "ttc_facture_reglee"));
    assert.equal(v(s, "retenue_source_reglement"), null);
    assert.equal(v(s, "avoir_deduit"), null);
  });

  it("aucune valeur de loyer n'est inventée : la pièce n'en imprime pas", () => {
    for (const nom of ["quittance-retenue", "quittance-avoir", "quittance-nette"] as const) {
      const s = lireAvecLaGrille(chargerLePlan(nom), contexte);
      assert.equal(v(s, "montant_loyer_principal"), null, `${nom} : loyer`);
      assert.equal(v(s, "retenue_source_loyer"), null, `${nom} : retenue sur loyer`);
    }
  });

  it("un net reçu qui ne tient pas l'arithmétique n'est pas affirmé", () => {
    const plan = chargerLePlan("quittance-retenue").map((t) =>
      t.text === "49" ? { ...t, text: "48" } : t,
    );
    // Le net reçu imprimé « 49 658,681 » est recollé en un jeton : on le fausse d'un dinar.
    const faux = plan.map((t) => (t.text.startsWith("49 658") ? { ...t, text: "48 658,681" } : t));
    const s = lireAvecLaGrille(faux, contexte);
    assert.notEqual(s.issue, "prouvee");
    assert.notEqual(v(s, "montant_recu"), "48658681");
  });
});
