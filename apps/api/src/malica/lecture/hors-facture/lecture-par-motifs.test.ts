/**
 * La lecture par motifs : ce que le moteur arithmétique ne lit pas, une phrase l'écrit.
 * Plans FICTIFS NORVALINE ; motifs et grilles lus en base (`ref.grille_motifs`).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/lecture-par-motifs.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { jetonsDuSudoku, type ContexteDuSudoku } from "../sudoku.ts";
import { chargerLePlan, contexteDeLaGrille } from "./jeu.ts";
import { lireParLesMotifs, type LectureParMotifs } from "./lecture-par-motifs.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("la lecture par motifs", { skip: !BASE }, () => {
  let pool: pg.Pool;
  const lire = async (grille: string, plan: Parameters<typeof chargerLePlan>[0]) => {
    const { contexte } = await contexteDeLaGrille(pool, grille);
    const jetons = jetonsDuSudoku(chargerLePlan(plan), deviseDEssai(3), contexte, false);
    return { contexte, jetons, lu: lireParLesMotifs(jetons, contexte, 3) };
  };
  before(() => {
    pool = new pg.Pool({ connectionString: BASE });
  });
  after(async () => {
    await pool.end();
  });
  const v = (l: LectureParMotifs, c: string) => l.champs[c]?.valeur ?? null;

  it("PV d'AGO : la date, l'exercice, les associés, le quorum", async () => {
    const { lu } = await lire("pv_ago", "pv-ago");
    assert.equal(v(lu, "date_assemblee"), "2026-06-23");
    assert.equal(v(lu, "date_cloture_exercice"), "2025-12-31");
    assert.equal(v(lu, "date_convocation"), "2026-06-06");
    assert.equal(v(lu, "nb_associes_presents"), "2");
    assert.equal(v(lu, "nb_associes_representes"), "1");
    assert.equal(v(lu, "titres_presents_representes"), "2000");
    assert.equal(v(lu, "total_titres_droit_vote"), "2000");
    assert.equal(v(lu, "quorum_taux"), "100");
    assert.equal(v(lu, "president_seance"), "Selma Varnouri");
    assert.equal(v(lu, "secretaire"), "Anis Belkhorze");
    assert.equal(v(lu, "total_bilan"), "296533934");
    assert.equal(v(lu, "resultat_exercice"), "95023829");
  });

  it("PV d'AGO : une valeur cite ses jetons (R2)", async () => {
    const { lu, jetons } = await lire("pv_ago", "pv-ago");
    const refs = lu.champs["nb_associes_presents"]!.refs;
    assert.ok(refs.length > 0);
    assert.ok(refs.some((r) => jetons.find((j) => j.ordinal === r.ordinal)?.texte === "2"));
  });

  it("PV d'AGO : quatre résolutions, chacune son numéro, son objet, ses voix", async () => {
    const { lu } = await lire("pv_ago", "pv-ago");
    assert.equal(lu.rangees.length, 4);
    assert.deepEqual(
      lu.rangees.map((r) => r["resolution_numero"]?.valeur),
      ["1", "2", "3", "4"],
    );
    assert.equal(lu.rangees[2]!["resolution_objet"]?.valeur, "Affectation du résultat");
    for (const r of lu.rangees) {
      assert.equal(r["votes_pour"]?.valeur, "2000");
      assert.equal(r["votes_contre"]?.valeur, "0");
      assert.equal(r["abstentions"]?.valeur, "0");
      assert.equal(r["resultat"]?.valeur, "adoptée");
    }
  });

  it("une valeur qui ne se normalise pas est refusée, jamais devinée", async () => {
    const { contexte } = await contexteDeLaGrille(pool, "pv_ago");
    const plan = chargerLePlan("pv-ago").map((t) =>
      t.text === "juin" ? { ...t, text: "junte" } : t,
    );
    const jetons = jetonsDuSudoku(plan, deviseDEssai(3), contexte, false);
    const lu = lireParLesMotifs(jetons, contexte, 3);
    assert.equal(lu.champs["date_assemblee"], undefined);
    assert.ok(lu.refuses.some((r) => r.champ === "date_assemblee"));
  });

  it("relevé : la période, le numéro, les soldes datés", async () => {
    const { lu } = await lire("releve_bancaire", "releve-debits");
    assert.equal(v(lu, "releve_numero"), "01/2026");
    assert.equal(v(lu, "periode_debut"), "2026-01-01");
    assert.equal(v(lu, "periode_fin"), "2026-01-31");
    assert.equal(v(lu, "solde_initial_date"), "2025-12-31");
    assert.equal(v(lu, "solde_final_date"), "2026-01-31");
    assert.equal(v(lu, "nombre_operations"), "5");
  });

  it("relevé au format « 29.879,203 » : le solde final et sa date se lisent aussi", async () => {
    const { contexte } = await contexteDeLaGrille(pool, "releve_bancaire");
    const plan = chargerLePlan("releve-credits").map((t) =>
      t.text === "29 879,203" ? { ...t, text: "29.879,203" } : t,
    );
    const lu = lireParLesMotifs(
      jetonsDuSudoku(plan, deviseDEssai(3), contexte, false),
      contexte,
      3,
    );
    assert.equal(v(lu, "solde_final_date"), "2026-03-31");
    assert.equal(v(lu, "solde_final_sens"), "C");
  });

  it("quittance : l'intitulé, le numéro, l'objet", async () => {
    const { lu } = await lire("recu_quittance", "quittance-retenue");
    assert.equal(v(lu, "numero_recu"), "Q-NS-2026-0001");
    assert.equal(v(lu, "objet_paiement"), "Règlement de la facture NS-2026-0001 du 06/01/2026");
  });
});
