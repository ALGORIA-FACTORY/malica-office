/**
 * Relever, d'une base migrée, ce que les épreuves du moteur reçoivent de la base : la grille
 * « facture » et le pack (`grille_facture_en_base.json`), et les dates des jetons des deux jeux
 * du dirigeant (`jeux_dirigeant_jetons.json`, `jeux_dirigeant_ocr.json`), lues par le chemin de
 * production.
 *
 * ===================================================================== USAGE
 *
 *   node db/migrer.mjs --base <url d'une base vide>
 *   DATABASE_URL_ADMIN=<même url> \
 *     node --experimental-strip-types outils/relever-les-jeux-du-dirigeant.mjs [AAAA-MM-JJ]
 *
 * Le jour des règles est celui du relevé précédent, sinon celui donné : jamais l'horloge (R11).
 * L'URL n'est jamais affichée. Le test « la fixture suit la base » (`sudoku.test.ts`) rejoue
 * le même relevé en base et refuse tout écart avec les fichiers.
 */
import { readFileSync, writeFileSync } from "node:fs";

import pg from "pg";

import {
  grilleDuReleve,
  jeuDuReleve,
} from "../apps/api/src/malica/lecture/releve-des-jeux-du-dirigeant.ts";
import {
  GRILLE_DE_LA_LECTURE_CITEE,
  lireLeContexteDuSudoku,
} from "../apps/api/src/malica/lecture/sudoku.ts";

const url = process.env.DATABASE_URL_ADMIN;
if (!url) throw new Error("DATABASE_URL_ADMIN absente : la base migrée à relever.");

const donnees = new URL("../packages/sudoku/tests/donnees/", import.meta.url);
const fichierDeLaGrille = new URL("grille_facture_en_base.json", donnees);
const precedent = JSON.parse(readFileSync(fichierDeLaGrille, "utf8"));
const jour = process.argv[2] ?? precedent.jour;
if (!/^\d{4}-\d{2}-\d{2}$/u.test(jour ?? "")) {
  throw new Error("le jour des règles (AAAA-MM-JJ) : en argument, le relevé précédent n'en a pas");
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const { rows } = await client.query(
    `select id from ref_packs_v where jurisdiction = 'TN'
      and effective_from <= $1::date order by effective_from desc limit 1`,
    [jour],
  );
  if (rows.length !== 1) throw new Error(`aucun pack TN en vigueur au ${jour}`);
  const contexte = await lireLeContexteDuSudoku(
    client,
    rows[0].id,
    GRILLE_DE_LA_LECTURE_CITEE,
    "TND",
    jour,
  );
  writeFileSync(fichierDeLaGrille, `${JSON.stringify(grilleDuReleve(jour, contexte), null, 1)}\n`);
  for (const nom of ["jeux_dirigeant_jetons.json", "jeux_dirigeant_ocr.json"]) {
    const fichier = new URL(nom, donnees);
    const jeu = jeuDuReleve(JSON.parse(readFileSync(fichier, "utf8")), contexte);
    writeFileSync(fichier, JSON.stringify(jeu));
    const datees = jeu.filter((p) => p.jetons.some((j) => j[8])).length;
    console.log(`${nom} : ${jeu.length} pièces, ${datees} avec au moins une date`);
  }
  console.log(`grille relevée au ${jour}`);
} finally {
  await client.end();
}
