/**
 * Aucun motif de lecture ne s'emballe (12 décembre 2026).
 *
 * Un motif de `ref.grille_motifs` s'applique au texte d'une image envoyée par l'utilisateur. Deux
 * formes s'emballent sur un texte qui ne correspond pas : un quantificateur imbriqué (exponentiel :
 * 26 lettres arabes collées après « Adresse » prenaient 1,7 s sur la carte de la DGI) et une suite
 * de blancs autour d'une valeur paresseuse qui contient elle-même des blancs (polynomial : 800
 * blancs prenaient 12 s). Chaque motif en base passe ici, compilé avec les drapeaux de la lecture
 * (`lecture-par-motifs.ts`), sur des textes hostiles bâtis à partir de ses propres mots : longues
 * suites de blancs, de lettres arabes collées, de mots courts, après chacun de ses libellés.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/aucun-motif-ne-s-emballe.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { ClientEnFile } from "../../../client-en-file.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

/** Le plus lent toléré pour un motif sur un texte, en millisecondes (meilleure de trois passes). */
const BUDGET_MS = 50;

/**
 * Les motifs élémentaires des suites qui font s'emballer un motif mal formé. Une suite grandit pas à
 * pas jusqu'à environ 3 000 signes, et l'essai s'arrête au premier pas trop lent : un motif
 * exponentiel échoue vers 24 signes en moins d'une seconde, au lieu de bloquer la suite des tests.
 */
const MOTIFS_ELEMENTAIRES = [" ", " \t", "ب", "ب ", "a ", "1 ", ".", `${" ".repeat(120)}\n`];
const LONGUEURS = [16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048, 3000];

/** Ce qui suit la suite : rien, un signe qu'aucun motif n'attend, un deux-points. */
const FINS = ["", "\u0000", ":"];

/** Entre le libellé et la suite. */
const JOINTS = [" ", "\n", " : "];

/** Les mots d'un motif (trois lettres ou plus), hors des classes `\p{…}` : ses libellés. */
function libelles(motif: string): string[] {
  const mots = motif.replace(/\\[pP]\{[^}]*\}/gu, " ").match(/\p{L}{3,}/gu) ?? [];
  return [...new Set(mots)];
}

/** Les textes hostiles à une longueur donnée, bâtis sur les libellés du motif. */
function textesHostiles(motif: string, longueur: number): string[] {
  const textes: string[] = [];
  for (const element of MOTIFS_ELEMENTAIRES) {
    const suite = element.repeat(Math.ceil(longueur / element.length));
    for (const fin of FINS) {
      textes.push(suite + fin);
      for (const libelle of libelles(motif))
        for (const joint of JOINTS) textes.push(libelle + joint + suite + fin);
    }
  }
  return textes;
}

function laPlusRapide(expression: RegExp, texte: string): number {
  let meilleure = Infinity;
  for (let passe = 0; passe < 3; passe++) {
    expression.lastIndex = 0;
    const debut = performance.now();
    if (expression.global) Array.from(texte.matchAll(expression));
    else expression.exec(texte);
    meilleure = Math.min(meilleure, performance.now() - debut);
    if (meilleure < BUDGET_MS) break;
  }
  return meilleure;
}

describe("aucun motif de lecture ne s'emballe", { skip: !BASE }, () => {
  let pool: pg.Pool;
  before(() => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
  });
  after(async () => {
    await pool.end();
  });

  it(`every motif of ref.grille_motifs answers a hostile text in under ${BUDGET_MS} ms`, async () => {
    const { rows } = await pool.query<{
      grille_code: string;
      ordre: number;
      motif: string;
      repete: boolean;
    }>(
      `select grille_code, ordre, motif, repete from ref.grille_motifs order by grille_code, ordre`,
    );
    assert.ok(rows.length > 0, "la base porte des motifs de lecture");
    const lents: string[] = [];
    for (const { grille_code, ordre, motif, repete } of rows) {
      // Les drapeaux de la lecture (lecture-par-motifs.ts).
      const expression = new RegExp(motif, repete ? "iudgs" : "iuds");
      let pire = 0;
      let lePire = "";
      for (const longueur of LONGUEURS) {
        for (const texte of textesHostiles(motif, longueur)) {
          const duree = laPlusRapide(expression, texte);
          if (duree > pire) [pire, lePire] = [duree, texte];
          if (duree >= BUDGET_MS) break;
        }
        if (pire >= BUDGET_MS) break;
      }
      if (pire >= BUDGET_MS)
        lents.push(
          `${grille_code} n° ${ordre} : ${pire.toFixed(0)} ms sur ${lePire.length} signes, ${JSON.stringify(lePire.slice(0, 40))}…`,
        );
    }
    assert.deepEqual(lents, []);
  });

  // Le motif du pourcentage d'une ligne (`ref.lexique_des_lignes`, Lot 2) est lu par le moteur en
  // Rust, dont la crate `regex` ne revient jamais en arrière ; il passe tout de même ici, pour qu'un
  // motif saisi en base reste sûr partout où on le relit.
  it(`the line percentage motif of ref.lexique_des_lignes answers a hostile text in under ${BUDGET_MS} ms`, async () => {
    const { rows } = await pool.query<{ forme: string }>(
      `select forme from ref.lexique_des_lignes where genre = 'motif_pourcentage' order by forme`,
    );
    assert.ok(rows.length > 0, "la base porte le motif du pourcentage d'une ligne");
    const lents: string[] = [];
    for (const { forme } of rows) {
      const expression = new RegExp(forme, "u");
      for (const longueur of LONGUEURS)
        for (const texte of textesHostiles(forme, longueur)) {
          const duree = laPlusRapide(expression, texte);
          if (duree >= BUDGET_MS) lents.push(`${duree.toFixed(0)} ms sur ${texte.length} signes`);
        }
    }
    assert.deepEqual(lents, []);
  });
});
