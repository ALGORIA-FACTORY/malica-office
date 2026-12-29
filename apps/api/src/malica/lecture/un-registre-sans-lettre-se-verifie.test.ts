/**
 * Un registre de commerce lu sans sa lettre (« 8503… » pour « B503… ») se vérifie, il ne
 * s'affirme pas (`ref.grille_champs.forme_attendue`). Pièces fictives.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/un-registre-sans-lettre-se-verifie.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../client-en-file.ts";
import { contexteDeLaGrille, DOSSIER_FICTIF, lireAvecLaGrille } from "./hors-facture/jeu.ts";
import { planDesLignes } from "./hors-facture/pieces-juridiques.ts";
import { recollerLesMilliers } from "./recoller-les-milliers.ts";
import type { ContexteDuSudoku } from "./sudoku.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("le registre de commerce", { skip: !(BASE && moteurDisponible()) }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;
  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    contexte = (await contexteDeLaGrille(pool, "facture")).contexte;
  });
  after(async () => {
    await pool.end();
  });

  const registreLu = (registre: string) => {
    const montant = (texte: string, valeur: string) => ({
      texte: "",
      cellules: [
        { texte, x: 0.55 },
        { texte: valeur, x: 0.92, aDroite: true },
      ],
    });
    const plan = planDesLignes([
      { texte: DOSSIER_FICTIF.raisonSociale },
      { texte: `MF : ${DOSSIER_FICTIF.matricule}` },
      { texte: `RC : ${registre}` },
      { texte: "FACTURE N° 0196", taille: 1.5 },
      { texte: "Date : 06/07/2026" },
      montant("Total HT", "1 000,000"),
      montant("TVA 19 %", "190,000"),
      montant("Timbre fiscal", "1,000"),
      montant("Total TTC", "1 191,000"),
    ]);
    const c = lireAvecLaGrille(recollerLesMilliers(plan), contexte).champs[
      "registre_commerce_emetteur"
    ];
    return [c?.valeur, c?.statut];
  };

  it("avec sa lettre, il se lit", () => {
    assert.deepEqual(registreLu("B0011223344"), ["B0011223344", "conforme"]);
  });

  it("sans aucune lettre, la lecture reste, à vérifier", () => {
    assert.deepEqual(registreLu("80011223344"), ["80011223344", "signale"]);
  });
});
