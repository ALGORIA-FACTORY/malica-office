/**
 * Le comptable règle un doute de lecture depuis la revue (14 décembre 2026, maquette validée).
 *
 * « Confirmer » redit la valeur, « Corriger » en inscrit une autre : une précision à son nom,
 * auditée « par le cabinet ». Redire la valeur déjà dite n'écrit rien ; une date à venir est
 * refusée comme au crayon de la PME ; une personne qui ne prépare pas le dossier est refusée.
 *
 * Sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { fermerLePool, fermerLePoolDuJournal } from "./db.ts";
import {
  enPersonne,
  monterLeMondeDesNotes,
  refusDuGeste,
  rpc,
  sceller,
} from "./notes-d-honoraires-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Regle {
  id: string | null;
  champ: string;
  valeur: string;
}

describe("le comptable règle un doute de lecture", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
    await fermerLePool();
    await fermerLePoolDuJournal();
  });

  it("confirme, corrige, ne réécrit pas, et refuse qui ne prépare pas le dossier", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      const { rows: types } = await db.query<{ code: string }>(
        `select code from ref.document_types where porte_ecriture and issue = 'proposee'
          order by code limit 1`,
      );
      await enPersonne(db, m.expert);
      const { pieceId } = await rpc<{ pieceId: string }>(db, "collab", "deposerDocument", [
        {
          clientId: m.client,
          type: types[0]!.code,
          visible: true,
          idempotencyKey: randomUUID(),
          echeanceId: null,
          aSaisir: true,
        },
      ]);
      await sceller(db, pieceId);

      const regler = (valeur: string) =>
        rpc<Regle>(db, "office", "reglerUnDouteDeLecture", [pieceId, "document_date", valeur]);

      const premiere = await regler("2026-11-27");
      assert.ok(premiere.id, "la date s'inscrit");
      assert.equal(premiere.valeur, "2026-11-27");

      const redite = await regler("2026-11-27");
      assert.equal(redite.id, null, "redire la même date n'écrit rien");

      const corrigee = await regler("2026-11-26");
      assert.ok(corrigee.id, "une autre date s'inscrit");

      assert.equal(
        (await refusDuGeste(db, () => regler("2999-01-01")))?.split("?")[0],
        "refus.precision.date_a_venir",
      );

      const { rows: audit } = await db.query<{ n: number }>(
        `select count(*)::int as n from audit.event_log
          where action = 'piece.precisee' and payload ->> 'piece_id' = $1
            and (payload ->> 'par_le_cabinet')::boolean`,
        [pieceId],
      );
      assert.equal(audit[0]!.n, 2, "deux précisions, auditées par le cabinet");

      await enPersonne(db, m.intrus);
      assert.match(
        (await refusDuGeste(db, () => regler("2026-11-25"))) ?? "",
        /^refus\.(supervision\.reservee|introuvable\.piece)$/,
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
