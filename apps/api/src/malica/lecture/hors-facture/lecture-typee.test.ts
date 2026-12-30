/**
 * La pièce typée : le moteur arithmétique, les phrases et les lignes, réunis ; ce qui se ferme est
 * « prouvé », ce qui n'est que lu derrière sa phrase est « conforme », le reste est refusé.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/lecture-typee.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { ClientEnFile } from "../../../client-en-file.ts";
import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { jetonsDuSudoku, type ContexteDuSudoku } from "../sudoku.ts";
import { chargerLePlan, contexteDeLaGrille, lireAvecLaGrille, type NomDePlan } from "./jeu.ts";
import { planDesLignes } from "./pieces-juridiques.ts";
import {
  jetonsDuReleveARelire,
  lireLaPieceTypee,
  relireLesJetonsDuReleve,
  releveMieuxLu,
} from "./lecture-typee.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("la pièce typée", { skip: !BASE }, () => {
  let pool: pg.Pool;
  const contextes = new Map<string, ContexteDuSudoku>();
  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    for (const g of ["pv_ago", "releve_bancaire", "statuts"])
      contextes.set(g, (await contexteDeLaGrille(pool, g)).contexte);
  });
  after(async () => {
    await pool.end();
  });
  const lire = (
    grille: string,
    plan: NomDePlan,
    modifier?: (p: ReturnType<typeof chargerLePlan>) => ReturnType<typeof chargerLePlan>,
  ) => {
    const contexte = contextes.get(grille)!;
    const p = chargerLePlan(plan);
    const tokens = modifier ? modifier(p) : p;
    const sortie = lireAvecLaGrille(tokens, contexte);
    const jetons = jetonsDuSudoku(tokens, deviseDEssai(3), contexte, false);
    return lireLaPieceTypee(sortie, jetons, contexte, 3);
  };

  it("PV : les voix de chaque résolution se ferment sur les titres présents : prouvées", () => {
    const t = lire("pv_ago", "pv-ago");
    assert.equal(t.rangees.length, 4);
    for (const r of t.rangees) {
      assert.equal(r["votes_pour"]?.statut, "prouve");
      assert.equal(r["votes_contre"]?.statut, "prouve");
      assert.equal(r["abstentions"]?.statut, "prouve");
    }
  });

  it("PV : une voix qui ne se ferme pas est signalée, la ligne en écart seule", () => {
    let n = 0;
    const t = lire("pv_ago", "pv-ago", (p) =>
      p.map((x) => (x.text === "2000" && ++n === 6 ? { ...x, text: "1900" } : x)),
    );
    const statuts = t.rangees.map((r) => r["votes_pour"]?.statut);
    assert.equal(statuts.filter((s) => s === "signale").length, 1);
    assert.equal(statuts.filter((s) => s === "prouve").length, 3);
  });

  it("PV : l'affectation se ferme (à affecter = bénéfice + report ; nouveau report)", () => {
    const t = lire("pv_ago", "pv-ago");
    assert.equal(t.champs["resultat_a_affecter"]?.valeur, "107929934");
    assert.equal(t.champs["resultat_a_affecter"]?.statut, "prouve");
    assert.equal(t.champs["report_a_nouveau_nouveau"]?.valeur, "89178743");
    assert.equal(t.champs["report_a_nouveau_nouveau"]?.statut, "prouve");
  });

  it("statuts : un objet dont un mot a pu être mal lu reste à vérifier, bien lu il est conforme", () => {
    const contexte = contextes.get("statuts")!;
    const objet = (texte: string) => {
      const plan = planDesLignes([
        { texte: "STATUTS", taille: 1.5 },
        { texte: `La société a pour objet ${texte}.` },
      ]);
      const jetons = jetonsDuSudoku(plan, deviseDEssai(3), contexte, false);
      return lireLaPieceTypee(lireAvecLaGrille(plan, contexte), jetons, contexte, 3).champs[
        "objet_social"
      ];
    };
    assert.equal(objet("la formation et le conseil")?.statut, "conforme");
    assert.equal(objet("la fornstion et le conseil")?.valeur, "la fornstion et le conseil");
    assert.equal(objet("la fornstion et le conseil")?.statut, "signale");
  });

  it("PV : une phrase sans preuve est « conforme », jamais « prouvée »", () => {
    const t = lire("pv_ago", "pv-ago");
    assert.equal(t.champs["date_assemblee"]?.valeur, "2026-06-23");
    assert.equal(t.champs["date_assemblee"]?.statut, "conforme");
    assert.equal(
      t.champs["exercice_concerne"],
      undefined,
      "le début de l'exercice n'est pas imprimé : refusé",
    );
  });

  it("relevé : l'en-tête du moteur est gardé, le solveur du relevé le complète, les lignes s'ajoutent", () => {
    const t = lire("releve_bancaire", "releve-credits");
    assert.equal(t.champs["solde_initial"]?.statut, "prouve");
    assert.equal(t.champs["solde_initial"]?.valeur, "60991172");
    assert.equal(t.champs["periode_fin"]?.valeur, "2026-03-31");
    assert.equal(t.rangees.length, 7);
    assert.equal(t.rangees[3]!["ligne_lien_piece"]?.valeur, "0711");
    assert.equal(t.releve?.statut, "prouve");
  });

  it("relevé (R2) : l'en-tête mal lu se nomme à relire, et sa relecture juste se garde", () => {
    const credit = chargerLePlan("releve-credits").findIndex((t) => t.text === "Crédit");
    const malLu = lire("releve_bancaire", "releve-credits", (p) =>
      p.map((t, i) => (i === credit ? { ...t, text: "Crédt" } : t)),
    );
    assert.notEqual(malLu.releve?.statut, "prouve");
    const plan = chargerLePlan("releve-credits");
    // L'en-tête d'abord, puis les cases des lignes que la colonne perdue a cassées.
    assert.equal(jetonsDuReleveARelire(plan, malLu, 12)?.indices[0], credit);
    assert.deepEqual(jetonsDuReleveARelire(plan, malLu, 1), { page: 1, indices: [credit] });
    assert.equal(jetonsDuReleveARelire(plan, malLu, 0), null);
    const relu = lire("releve_bancaire", "releve-credits");
    assert.equal(relu.aRelire, undefined);
    assert.equal(releveMieuxLu(malLu, relu), true);
    assert.equal(releveMieuxLu(relu, relu), false);
    assert.equal(releveMieuxLu(relu, malLu), false);
  });

  it("relevé (R2) : une relecture qui change un champ prouvé n'est pas gardée", () => {
    const juste = lire("releve_bancaire", "releve-credits");
    const autre = { ...juste, champs: { ...juste.champs } };
    const [code, c] = Object.entries(juste.champs).find(([, v]) => v.statut === "prouve")!;
    autre.champs[code] = { ...c, valeur: `${c.valeur}1` };
    const { releve: _releve, ...sansReleve } = juste;
    assert.equal(releveMieuxLu(sansReleve, juste), true);
    assert.equal(releveMieuxLu({ ...sansReleve, champs: autre.champs }, juste), false);
  });

  it("relevé (R2) : le second lecteur échoue sur l'en-tête, le modèle de vision le relit, la fermeture décide", async () => {
    const credit = chargerLePlan("releve-credits").findIndex((t) => t.text === "Crédit");
    const malLuPlan = chargerLePlan("releve-credits").map((t, i) =>
      i === credit ? { ...t, text: "Crédt" } : t,
    );
    const avant = lire("releve_bancaire", "releve-credits", () => malLuPlan);
    const indices = jetonsDuReleveARelire(malLuPlan, avant, 12)!.indices;
    const lirePlan = async (plan: readonly (typeof malLuPlan)[number][]) =>
      lire("releve_bancaire", "releve-credits", () => [...plan]);
    const lecteur = (mot: string | null) => async (aLire: readonly number[]) =>
      mot === null
        ? null
        : malLuPlan.map((t, i) => (i === aLire[0] ? { ...t, text: mot, luPar: "modele" } : t));
    // Le second lecteur relit « Credt » (photo du 21 décembre) : le relevé ne ferme pas mieux,
    // le modèle de vision passe ensuite, et sa lecture « Crédit » est gardée.
    const garde = await relireLesJetonsDuReleve(malLuPlan, indices, avant, lirePlan, [
      lecteur("Credt"),
      lecteur("Crédit"),
    ]);
    assert.equal(garde?.lecteur, 1);
    assert.equal(garde?.changees, 1);
    assert.equal(garde?.tokens[credit]?.text, "Crédit");
    // Le second lecteur en panne : le modèle passe quand même.
    assert.equal(
      (
        await relireLesJetonsDuReleve(malLuPlan, indices, avant, lirePlan, [
          lecteur(null),
          lecteur("Crédit"),
        ])
      )?.lecteur,
      1,
    );
    // Un mot proposé qui ne ferme pas le relevé n'est jamais gardé, quel que soit le lecteur.
    assert.equal(
      await relireLesJetonsDuReleve(malLuPlan, indices, avant, lirePlan, [
        lecteur("Credt"),
        lecteur("Débit"),
      ]),
      null,
    );
    // Le premier lecteur qui ferme le relevé est gardé : le modèle n'est pas appelé.
    let appele = false;
    const premier = await relireLesJetonsDuReleve(malLuPlan, indices, avant, lirePlan, [
      lecteur("Crédit"),
      async () => {
        appele = true;
        return null;
      },
    ]);
    assert.equal(premier?.lecteur, 0);
    assert.equal(appele, false);
  });
});
