/**
 * Une pièce se classe sans écriture (13 décembre 2026).
 *
 * « Pas d'écriture » classe le document sous un type qui ne porte pas d'écriture : la pièce
 * sort de la file, « Classée » au cabinet, « Prise en charge » chez le client, sans le nom du
 * comptable. Un type qui porte une écriture, un intrus ou un client sont refusés par la porte.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { enPersonne, monterLeMondeDesNotes, rpc } from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("une pièce se classe sans écriture", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("classée : hors de la file, sans nom chez le client ; les refus de la porte", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      const dirigeant = randomUUID();
      await personnesDEssai(db, dirigeant);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [m.client, dirigeant],
      );
      // Une société sans licence ouverte ne transmet rien (30/11/2026) : la sienne s'ouvre.
      await db.query("select facturation.licence_naitre($1, $2)", [m.client, dirigeant]);
      const marque = randomUUID();
      const { rows } = await db.query<{ id: string }>(
        `insert into capture.pieces (tenant_id, source, vis, storage_path, idempotency_key,
                                     created_by, transmise_le)
         values ($1, 'pdf', 'partage', $2, $3, $4, now()) returning id`,
        [m.client, `essai/${marque}.pdf`, marque, dirigeant],
      );
      const piece = rows[0]!.id;
      // Un type sans écriture qui se propose, et un qui en porte une : lus au référentiel.
      const types = await db.query<{ code: string; porte: boolean }>(
        `select distinct on (porte_ecriture) code, porte_ecriture as porte
           from ref.document_types
          where propose_a_la_capture or propose_en_correction
          order by porte_ecriture, code`,
      );
      const sansEcriture = types.rows.find((r) => !r.porte)!.code;
      const avecEcriture = types.rows.find((r) => r.porte)!.code;

      const classer = async (qui: string, type: string) => {
        await enPersonne(db, qui);
        const r = await rpc<{ id: string }>(db, "supervision", "classerSansEcriture", [
          piece,
          type,
        ]);
        await db.query("reset role");
        return r;
      };
      const refuse = async (promesse: () => Promise<unknown>, motif: RegExp, message: string) => {
        await db.query("savepoint refus");
        await assert.rejects(promesse(), motif, message);
        await db.query("rollback to savepoint refus");
        await db.query("reset role");
      };
      const suivi = async (qui: string) => {
        await enPersonne(db, qui);
        const { rows: s } = await db.query<{ prise: string | null; prise_par: string | null }>(
          "select prise, prise_par from app.suivi_de_la_piece($1)",
          [piece],
        );
        await db.query("reset role");
        return s[0];
      };

      await refuse(
        () => classer(m.expert, avecEcriture),
        /refus\.classement\.type/,
        "un type qui porte une écriture ne classe pas",
      );
      await refuse(
        () => classer(dirigeant, sansEcriture),
        /refus\.classement\.reserve/,
        "le client ne classe pas sans écriture",
      );
      await refuse(
        () => classer(m.intrus, sansEcriture),
        /refus\.introuvable\.piece/,
        "un intrus ne voit pas la pièce",
      );

      await classer(m.expert, sansEcriture);
      const auCabinet = await suivi(m.expert);
      assert.equal(auCabinet?.prise, "classee", "au cabinet : classée");
      assert.ok(auCabinet?.prise_par, "au cabinet : le nom de qui a classé");
      const chezLeClient = await suivi(dirigeant);
      assert.equal(chezLeClient?.prise, "classee", "chez le client : prise en charge");
      assert.equal(chezLeClient?.prise_par, null, "chez le client : sans le nom du comptable");

      const { rows: piecePosee } = await db.query<{ document_kind: string }>(
        "select document_kind from capture.pieces where id = $1",
        [piece],
      );
      assert.equal(piecePosee[0]!.document_kind, sansEcriture, "le type est posé");
      const { rows: audit } = await db.query(
        "select 1 from audit.event_log where action = 'piece.classee' and payload ->> 'piece' = $1",
        [piece],
      );
      assert.equal(audit.length, 1, "le classement est journalisé");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
