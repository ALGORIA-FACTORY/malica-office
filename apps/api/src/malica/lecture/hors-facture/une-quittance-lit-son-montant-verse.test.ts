/**
 * Une quittance qui n'imprime qu'un montant le lit derrière sa phrase, et ses lettres le prouvent.
 *
 * Constat (25 décembre 2026) : la grille d'une quittance ne lisait un montant que par une somme
 * qui se ferme (loyer et charges, facture moins retenue, totaux). « Montant versé : 1 190,000 DT »
 * suivi de « Mille cent quatre-vingt-dix dinars » ne ferme aucune somme : ni le montant ni ses
 * lettres n'étaient lus. Pièces fictives.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/une-quittance-lit-son-montant-verse.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../../client-en-file.ts";
import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { recollerLesMilliers } from "../recoller-les-milliers.ts";
import { jetonsDuSudoku, type ContexteDuSudoku } from "../sudoku.ts";
import { contexteDeLaGrille, DOSSIER_FICTIF, lireAvecLaGrille } from "./jeu.ts";
import { lireLaPieceTypee } from "./lecture-typee.ts";
import { planDesLignes } from "./pieces-juridiques.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("le montant versé d'une quittance", { skip: !(BASE && moteurDisponible()) }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;
  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    contexte = (await contexteDeLaGrille(pool, "recu_quittance")).contexte;
  });
  after(async () => {
    await pool.end();
  });

  /** La quittance, ses lignes de montant données : ce que la pièce typée en lit. */
  const lire = (...montants: string[]) => {
    const jetons = recollerLesMilliers(
      planDesLignes(
        [
          DOSSIER_FICTIF.raisonSociale,
          `MF : ${DOSSIER_FICTIF.matricule}`,
          "QUITTANCE",
          "N° : Q-2026-031",
          "Date : 14/04/2026",
          "Reçu de : ATLAS VERGER CONSEIL",
          ...montants,
          "Mode de règlement : Virement",
          "Signature et cachet",
        ].map((texte) => ({ texte })),
      ),
    );
    const { champs } = lireLaPieceTypee(
      lireAvecLaGrille(jetons, contexte),
      jetonsDuSudoku(jetons, deviseDEssai(3), contexte, false),
      contexte,
      3,
    );
    const lu = (code: string) => (champs[code] ? [champs[code].valeur, champs[code].statut] : null);
    return { recu: lu("montant_recu"), lettres: lu("montant_en_lettres"), champs };
  };

  it("le montant et ses lettres s'accordent : prouvés tous deux, et cités", () => {
    for (const [libelle, chiffres, annonce, lettres, attendu] of [
      [
        "Montant versé",
        "1 190,000 DT",
        "Montant en lettres",
        "Mille cent quatre-vingt-dix dinars",
        "1190000",
      ],
      ["Montant reçu", "500,000", "Soit en lettres", "cinq cents dinars", "500000"],
      [
        "Somme payée",
        "845,300 TND",
        "Arrêtée la présente quittance à la somme de",
        "huit cent quarante-cinq dinars et trois cents millimes",
        "845300",
      ],
    ] as const) {
      const {
        recu,
        lettres: l,
        champs,
      } = lire(`${libelle} : ${chiffres}`, `${annonce} : ${lettres}`);
      assert.deepEqual(recu, [attendu, "prouve"], libelle);
      assert.deepEqual(l, [attendu, "prouve"], annonce);
      assert.ok(champs["montant_recu"]!.refs.length > 0, `${libelle} cite ses jetons`);
    }
  });

  it("le montant écrit dans la phrase, ses lettres entre parenthèses", () => {
    const { recu, lettres } = lire(
      "Reçu la somme de 845,300 DT (huit cent quarante-cinq dinars et trois cents millimes)",
    );
    assert.deepEqual(recu, ["845300", "prouve"]);
    assert.deepEqual(lettres, ["845300", "prouve"]);
  });

  it("sans lettres, le montant est lu, jamais prouvé", () => {
    assert.deepEqual(lire("Montant versé : 1 190,000 DT").recu, ["1190000", "conforme"]);
  });

  it("des lettres qui disent un autre montant : les deux sont signalés", () => {
    const { recu, lettres } = lire(
      "Montant versé : 1 190,000 DT",
      "Montant en lettres : Mille cent dinars",
    );
    assert.equal(recu?.[1], "signale");
    assert.equal(lettres?.[1], "signale");
  });

  it("un montant sans ses décimales ne se devine pas : « 1.190 » vaut un dinar ou mille", () => {
    assert.equal(lire("Montant versé : 1.190 DT").recu, null);
  });
});
