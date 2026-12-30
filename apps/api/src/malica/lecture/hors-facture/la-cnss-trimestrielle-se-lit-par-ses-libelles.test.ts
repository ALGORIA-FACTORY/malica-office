/**
 * La déclaration CNSS trimestrielle se lit par ses libellés, sans modèle et sans valeur fausse.
 *
 * Le cas 144 du jeu d'ALGORIA (fictif ; c'est aussi le fichier pilote `144.pdf`), par sa couche de
 * texte et le banc sans IA, vérité complète. Avant les motifs de la grille
 * (`20261231665180`), seuls le n° employeur et le matricule fiscal se lisaient (2 champs justes
 * sur 51) ; la masse salariale, le nombre de salariés, le régime et la date de dépôt, imprimés,
 * restaient muets. La nature de la déclaration n'est pas imprimée : elle reste vide.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/la-cnss-trimestrielle-se-lit-par-ses-libelles.test.ts
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../../client-en-file.ts";
import { chargerLeCorpus, mesurerLaPiece, type MesureDeLaPiece } from "../banc-sans-ia.ts";
import { readPdfTextLayer } from "../pdf-text.ts";
import { recollerLesMilliers } from "../recoller-les-milliers.ts";
import { lireLesReglesDeLecture } from "../regles-de-lecture.ts";
import { laCoucheSeCroit } from "../vision.ts";
import { DEVISE_D_ESSAI } from "../../../scan/referentiel-d-essai.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];
const JEU = fileURLToPath(new URL("../../../../../../outils/jeu-algoria", import.meta.url));

describe("la CNSS trimestrielle (cas 144)", { skip: !(BASE && moteurDisponible()) }, () => {
  let pool: pg.Pool;
  let cache: string;
  let m: MesureDeLaPiece;
  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    cache = mkdtempSync(join(tmpdir(), "cnss-144-"));
    const { rows } = await pool.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN' order by effective_from desc limit 1`,
    );
    const piece = chargerLeCorpus(`algoria:${JEU}`, cache, DEVISE_D_ESSAI, "paddle").find(
      (p) => p.id === "144",
    );
    assert.ok(piece, "le cas 144 est au jeu");
    // Le relevé de production (`relever`) : la couche de texte, que la page garde selon les
    // pertes admises du pack, les milliers recollés.
    const couche = await readPdfTextLayer(
      new Uint8Array(readFileSync(join(JEU, "rendus", "144.pdf"))),
    );
    const client = await pool.connect();
    const regles = await lireLesReglesDeLecture(client, rows[0]!.id, piece.jour).finally(() =>
      client.release(),
    );
    assert.ok(laCoucheSeCroit(couche, regles.couche));
    const tokens = recollerLesMilliers(couche.tokens);
    m = await mesurerLaPiece(pool, rows[0]!.id, {
      ...piece,
      releve: () => Promise.resolve({ tokens, lecteur: "pdf-text", millisecondes: 0 }),
    });
  });
  after(async () => {
    await pool.end();
    rmSync(cache, { recursive: true, force: true });
  });

  it("aucune valeur fausse, aucune inventée", () => {
    assert.notEqual(m.issue, "panne");
    assert.deepEqual(
      m.champs
        .filter((c) => c.issue === "faux" || c.issue === "invente")
        .map((c) => `${c.champ} ${c.issue} « ${c.lu} »`),
      [],
    );
  });

  it("ce qui est imprimé derrière son libellé se lit juste", () => {
    const issue = (champ: string) => m.champs.find((c) => c.champ === champ)?.issue;
    for (const champ of [
      "employeur_raison_sociale",
      "employeur_adresse",
      "regime",
      "masse_salariale_declaree",
      "nombre_salaries",
      "taux_global",
      "montant_cotisations",
      "montant_total_a_payer",
      "date_depot",
    ])
      assert.equal(issue(champ), "juste", champ);
    assert.equal(
      m.champs.filter((c) => c.champ === "rangee.ligne_salaire_trimestre" && c.issue === "juste")
        .length,
      5,
    );
    // Non imprimée sur la pièce : rien n'est lu.
    assert.equal(m.champs.find((c) => c.champ === "nature_declaration")?.lu ?? null, null);
  });
});
