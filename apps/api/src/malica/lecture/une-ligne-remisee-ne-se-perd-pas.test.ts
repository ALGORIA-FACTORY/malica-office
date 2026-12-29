/**
 * Un tableau à colonne de remise se lit en entier : aucune ligne remisée ne se perd.
 *
 * Deux présentations en perdaient une sur deux, la pièce restant prouvée par ses totaux :
 *
 * - le prix NET imprimé à côté du prix brut et de la remise : la ligne ferme deux fois sur le même
 *   montant (brut × remise, ou net seul), et passait pour ambiguë ;
 * - un en-tête aux intitulés abrégés : la colonne « Rem.% » n'était pas reconnue, et « 5 » sans
 *   « % » sur la ligne n'était pas une remise.
 *
 * Sous un intitulé que rien ne nomme, la ligne remisée ne ferme pas : elle reste lue, à vérifier.
 *
 *   node --experimental-strip-types --test src/malica/lecture/une-ligne-remisee-ne-se-perd-pas.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";
import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../client-en-file.ts";
import { contexteDeLaGrille, lireAvecLaGrille } from "./hors-facture/jeu.ts";
import { planDUneFacture } from "./hors-facture/pieces-juridiques.ts";
import type { ContexteDuSudoku } from "./sudoku.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

/** Une facture fictive : l'en-tête du tableau, ses rangées, le même total pour toutes. */
const facture = (x: readonly number[], entete: readonly string[], rangees: readonly string[][]) =>
  planDUneFacture({
    x,
    entete,
    rangees,
    totaux: [
      ["Total HT", "4050,000"],
      ["TVA 19%", "769,500"],
      ["Timbre fiscal", "1,000"],
      ["Total TTC", "4820,500"],
    ],
  });

describe("les lignes d'un tableau à remise", { skip: !(moteurDisponible() && BASE) }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;
  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    ({ contexte } = await contexteDeLaGrille(pool, "facture"));
  });
  after(async () => pool.end());

  const lues = (plan: ReturnType<typeof facture>) => {
    const s = lireAvecLaGrille(plan, contexte);
    assert.equal(s.issue, "prouvee");
    return {
      statut: s.lignes?.statut,
      lignes: s.lignes?.instances.map((l) => [
        l.quantite?.valeur,
        l.prix?.valeur,
        l.remise?.valeur ?? null,
        l.montant.valeur,
      ]),
    };
  };
  const VRAIES = {
    statut: "prouve",
    lignes: [
      ["2000", "1500000", "5000", "2850000"],
      ["1000", "1200000", null, "1200000"],
    ],
  };

  it("le prix net imprimé à côté du prix brut ne fait pas deux lectures", () => {
    const plan = facture(
      [0.08, 0.42, 0.54, 0.64, 0.78, 0.95],
      ["Désignation", "Qté", "P.U.", "Rem.%", "Net", "Montant"],
      [
        ["Ordinateur portable", "2", "1500,000", "5%", "1425,000", "2850,000"],
        ["Ordinateur de bureau", "1", "1200,000", "0%", "1200,000", "1200,000"],
      ],
    );
    assert.deepEqual(lues(plan), VRAIES);
  });

  for (const entete of [
    ["Produit", "Qté", "Px unit.", "Rem.", "Montant"],
    ["Produit", "Nb", "Px unit.", "Rem.%", "Montant"],
    ["Description", "Nb", "Prix", "Rem", "Montant HT"],
  ])
    it(`la colonne de remise se reconnaît sous « ${entete.join(" | ")} »`, () => {
      const plan = facture([0.08, 0.45, 0.6, 0.72, 0.95], entete, [
        ["Ordinateur portable", "2", "1500,000", "5", "2850,000"],
        ["Ordinateur de bureau", "1", "1200,000", "0", "1200,000"],
      ]);
      assert.deepEqual(lues(plan), VRAIES);
    });

  // Ce que les logiciels de gestion impriment : l'intitulé de la colonne, puis la même remise de
  // 5 % et de 0 % avec ou sans signe, en décimales, ou la cellule laissée vide.
  for (const intitule of [
    "Rem.%",
    "Rem. %",
    "Remise",
    "Remise %",
    "R%",
    "R %",
    "Disc.",
    "Disc.%",
    "Discount",
    "Rabais",
    "Ristourne",
    "%",
  ])
    it(`« ${intitule} » : la remise se lit avec ou sans « % », à 0 %, ou absente`, () => {
      for (const [remise, aucune] of [
        ["5%", "0%"],
        ["5 %", "0 %"],
        ["5", "0"],
        ["5,00", "0,00"],
        ["5%", ""],
        ["5", ""],
        ["5", "-"],
      ] as const)
        assert.deepEqual(
          lues(
            facture(
              [0.08, 0.45, 0.6, 0.72, 0.95],
              ["Désignation", "Qté", "P.U. HT", intitule, "Montant HT"],
              [
                ["Ordinateur portable", "2", "1500,000", remise, "2850,000"],
                ["Ordinateur de bureau", "1", "1200,000", aucune, "1200,000"],
              ],
            ),
          ),
          VRAIES,
          `${intitule} [${remise}|${aucune}]`,
        );
    });

  it("sous un intitulé inconnu, la ligne remisée reste lue, à vérifier", () => {
    const plan = facture(
      [0.08, 0.45, 0.6, 0.72, 0.95],
      ["Désignation", "Qté", "P.U. HT", "Gestes", "Montant HT"],
      [
        ["Ordinateur portable", "2", "1500,000", "5", "2850,000"],
        ["Ordinateur de bureau", "1", "1200,000", "0", "1200,000"],
      ],
    );
    assert.deepEqual(lues(plan), {
      statut: "signale",
      lignes: [
        ["2000", "1500000", null, "2850000"],
        ["1000", "1200000", null, "1200000"],
      ],
    });
    const lignes = lireAvecLaGrille(plan, contexte).lignes;
    assert.equal(lignes?.pourquoi, "lignes_non_fermees");
    assert.equal(lignes?.complet, true);
  });

  it("un rang de totaux qui nomme une remise n'est pas une colonne de remise", () => {
    // « 5 » sous « Remise » au-dessous des totaux ne se prend pas pour la remise d'une ligne :
    // une ligne qui ne ferme pas reste sans preuve.
    const plan = facture(
      [0.08, 0.45, 0.6, 0.72, 0.95],
      ["Article 3", "", "", "Remise", "2026"],
      [
        ["Ordinateur portable", "2", "1500,000", "5", "2850,000"],
        ["Ordinateur de bureau", "1", "1200,000", "0", "1200,000"],
      ],
    );
    const { statut, lignes } = lues(plan);
    assert.notEqual(statut, "prouve");
    assert.ok(lignes?.every(([, , remise]) => remise === null));
  });
});
