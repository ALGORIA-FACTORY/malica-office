/**
 * « Doit M. / Sté : Société … » : la civilité du formulaire n'entre pas dans le nom du client.
 *
 * Banc sans IA du 25 décembre 2026 : une facture de souche imprime « Doit M. / Sté: » devant le
 * nom ; le nom lu commençait par « Sté: ». Pièces fictives.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/la-civilite-n-est-pas-le-nom.test.ts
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

describe("le nom du client d'un formulaire", { skip: !(BASE && moteurDisponible()) }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;
  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    contexte = (await contexteDeLaGrille(pool, "facture")).contexte;
  });
  after(async () => {
    await pool.end();
  });

  const nomLu = (client: string) => {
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
      { texte: "FACTURE N° 0196", taille: 1.5 },
      { texte: "Date : 06/07/2026" },
      { texte: client },
      { texte: "Adresse : 95, rue des Mimosas, Béja" },
      { texte: "M.F. : 1234567V/A/M/000" },
      montant("Total HT", "1 000,000"),
      montant("TVA 19 %", "190,000"),
      montant("Timbre fiscal", "1,000"),
      montant("Total TTC", "1 191,000"),
    ]);
    const s = lireAvecLaGrille(recollerLesMilliers(plan), contexte);
    return s.parties?.client.nom?.valeur ?? null;
  };

  it("la civilité devant le nom se retire, ponctuation collée ou non", () => {
    assert.equal(nomLu("Doit M. / Sté: Société Atlas Verger SARL"), "Société Atlas Verger SARL");
    assert.equal(nomLu("Doit M. / Sté : Société Atlas Verger SARL"), "Société Atlas Verger SARL");
  });

  it("sans civilité, le nom reste entier", () => {
    assert.equal(nomLu("Client : Sté Atlas Verger SARL"), "Sté Atlas Verger SARL");
  });
});
