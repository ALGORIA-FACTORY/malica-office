/**
 * Le micro de Malica s'éteint à la tour (décision du dirigeant, 31 décembre 2026).
 *
 * Livré éteint : l'écran lit « non » et ne montre pas de micro. L'opérateur l'allume et l'éteint
 * avec un motif, sans toucher aux autres fonctions du produit.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-micro-de-malica-s-eteint-a-la-tour.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { ClientEnFile } from "./client-en-file.ts";
import {
  enPersonne,
  FONCTION_NOTES,
  monterLeMondeDesNotes as monter,
  refusDuGeste as refuse,
  rpc,
} from "./notes-d-honoraires-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ Client: ClientEnFile, connectionString: ADMIN, max: 1 }) : null;
const FONCTION = "micro_malica";

type Etat = Record<string, { actif: boolean; motif: string; decide_par_email: string | null }>;

async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>): Promise<void> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

describe("le micro de Malica s'éteint à la tour", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("est livré éteint, motivé, sans auteur", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ actif: boolean; motif: string; decide_par: string | null }>(
        `select actif, motif, decide_par from plateforme.reglages_fonctions
          where fonction = $1 order by decide_le, rang limit 1`,
        [FONCTION],
      );
      assert.equal(rows[0]?.actif, false);
      assert.ok((rows[0]?.motif ?? "").length > 0);
      assert.equal(rows[0]?.decide_par, null);
    });
  });

  it("s'allume et s'éteint à la tour, sans toucher aux notes d'honoraires", async () => {
    await aBlanc(async (db) => {
      const m = await monter(db);
      await enPersonne(db, m.operateur);
      const notes = (await rpc<Etat>(db, "tour", "fonctions"))[FONCTION_NOTES];
      for (const actif of [true, false]) {
        await enPersonne(db, m.operateur);
        await rpc(db, "tour", "reglerFonction", [FONCTION, actif, "Essai du micro"]);
        const etat = await rpc<Etat>(db, "tour", "fonctions");
        assert.equal(etat[FONCTION]?.actif, actif);
        assert.deepEqual(etat[FONCTION_NOTES], notes);
        await enPersonne(db, m.expert);
        assert.equal(await rpc(db, "conversations", "microOuvert"), actif);
      }
    });
  });

  it("ne se règle pas sans être opérateur", async () => {
    await aBlanc(async (db) => {
      const m = await monter(db);
      await enPersonne(db, m.intrus);
      assert.equal(
        await refuse(db, () => rpc(db, "tour", "reglerFonction", [FONCTION, true, "Je veux"])),
        "refus.reserve.plateforme",
      );
    });
  });
});
