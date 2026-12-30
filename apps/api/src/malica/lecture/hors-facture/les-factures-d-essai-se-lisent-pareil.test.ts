/**
 * Les factures d'essai se lisent pareil depuis que les pièces juridiques ont leurs grilles.
 *
 * Les 45 factures PDF du jeu synthétique (`outils/jeu-synthetique`) passent par le banc sans IA,
 * grille « facture », vérité complète. `lectures-des-factures-d-essai.json` est ce que chacune
 * lisait AVANT les titres juridiques, les dates hors pièce et la lecture sans grille (capturé sur
 * e50615e, base sans les migrations 20261231661800 et suivantes) : l'issue du moteur, la grille
 * que le titre désigne, et chaque champ lu avec son jugement. Il ne se régénère pas pour faire
 * passer l'épreuve : une lecture qui change est une régression tant qu'on n'a pas montré qu'elle
 * progresse. Seule retouche, le 9 décembre 2026 : les glyphes perdus U+0000 des désignations
 * arabes s'y écrivent U+FFFD, le même mot perdu dit autrement (`glypheNulRemplace`, `mots.ts`) —
 * aucune autre valeur n'a changé. Seconde retouche, le 16 décembre 2026 : les passes promues
 * (`lecture.promue_*`) prouvent 042 (aucune → prouvée : 9 champs signalés deviennent justes, dont
 * le total HT 3 015,556 au lieu du 3 045,712 signalé, qui comptait le FODEC ; le FODEC est lu
 * juste ; seul le taux de ligne signalé « 19 » se tait) et 046 (ambiguë → prouvée : 3 champs
 * signalés deviennent justes, HT et TTC lus justes). Aucune valeur fausse ni inventée.
 *
 * Un PDF arabe ou hybride dont la couche a perdu ses mots se relit en image en production ; sans
 * OCR ici, il se mesure sur sa couche crue, comme le diagnostic du jeu (`diagnostic_couche_crue`).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/les-factures-d-essai-se-lisent-pareil.test.ts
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
import { DEVISE_D_ESSAI } from "../../../scan/referentiel-d-essai.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];
const JEU = fileURLToPath(new URL("../../../../../../outils/jeu-synthetique", import.meta.url));

interface Lecture {
  issue: string;
  titre: string | null;
  champs: Record<string, [string, string | null]>;
}
const AVANT = JSON.parse(
  readFileSync(new URL("./lectures-des-factures-d-essai.json", import.meta.url), "utf8"),
) as Record<string, Lecture>;

const enLecture = (m: MesureDeLaPiece): Lecture => ({
  issue: m.issue,
  titre: m.classification?.lue ?? null,
  champs: Object.fromEntries(
    m.champs
      .filter((c) => c.lu !== null || c.issue !== "silence")
      .map((c) => [c.champ, [c.issue, c.lu]]),
  ),
});

describe("les factures d'essai", { skip: !(BASE && moteurDisponible()) }, () => {
  let pool: pg.Pool;
  let cache: string;
  const lues: Record<string, Lecture> = {};
  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    cache = mkdtempSync(join(tmpdir(), "factures-d-essai-"));
    const { rows } = await pool.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN' order by effective_from desc limit 1`,
    );
    const packId = rows[0]!.id;
    const pdf = chargerLeCorpus(`synthetique:${JEU}`, cache, DEVISE_D_ESSAI, "paddle").filter(
      (p) => p.rendu === "pdf",
    );
    for (const p of pdf) {
      let m = await mesurerLaPiece(pool, packId, p);
      if (m.issue === "panne") {
        const couche = await readPdfTextLayer(
          new Uint8Array(readFileSync(join(JEU, "rendus", `${p.id}.pdf`))),
        );
        const tokens = recollerLesMilliers(couche!.tokens);
        m = await mesurerLaPiece(pool, packId, {
          ...p,
          releve: () => Promise.resolve({ tokens, lecteur: "pdf-text", millisecondes: 0 }),
        });
      }
      lues[p.id] = enLecture(m);
    }
  });
  after(async () => {
    await pool.end();
    rmSync(cache, { recursive: true, force: true });
  });

  it("chacune est mesurée, aucune en panne", () => {
    assert.deepEqual(Object.keys(lues).sort(), Object.keys(AVANT).sort());
    assert.deepEqual(
      Object.entries(lues)
        .filter(([, l]) => l.issue === "panne")
        .map(([id]) => id),
      [],
    );
  });

  it("chacune se lit exactement comme avant : même issue, même titre, mêmes champs", () => {
    const changees = Object.keys(AVANT)
      .filter((id) => JSON.stringify(lues[id]) !== JSON.stringify(AVANT[id]))
      .map((id) => `${id} : ${JSON.stringify(AVANT[id])} → ${JSON.stringify(lues[id])}`);
    assert.deepEqual(changees, []);
  });

  it("aucun glyphe nul ne sort de la lecture", () => {
    assert.ok(!JSON.stringify(lues).includes("\\u0000"));
  });

  it("aucune valeur fausse ni inventée", () => {
    const fausses = Object.entries(lues).flatMap(([id, l]) =>
      Object.entries(l.champs)
        .filter(([, [issue]]) => issue === "faux" || issue === "invente")
        .map(([champ, [issue, lu]]) => `${id} ${champ} ${issue} « ${lu} »`),
    );
    assert.deepEqual(fausses, []);
  });
});
