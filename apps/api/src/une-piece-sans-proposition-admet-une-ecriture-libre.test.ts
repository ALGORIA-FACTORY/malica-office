/**
 * Une pièce sans proposition admet une écriture libre (décision du dirigeant, 14 décembre 2026).
 *
 * Chaque type a son issue au référentiel (`ref.document_types.issue`). Une pièce d'un type
 * « libre » (un ticket, un PV, une déclaration...) ne reçoit aucune proposition, mais le
 * comptable peut y saisir une écriture, dans le seul journal que le référentiel donne au type
 * (`journal_libre`) : le type s'établit et l'écriture s'inscrit. Dans un autre journal, ou sur
 * un type « jamais », la base refuse.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { office } from "./depots/office.ts";
import { enPersonne, monterLeMondeDesNotes, rpc, sceller } from "./notes-d-honoraires-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("une pièce sans proposition admet une écriture libre", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le référentiel dit l'issue de chaque type, et la base la tient", async () => {
    const db = await pool!.connect();
    try {
      const { rows } = await db.query<{ issue: string; n: number; sans_journal: number }>(
        `select issue, count(*)::int as n,
                count(*) filter (where journal_libre is null)::int as sans_journal
           from ref.document_types group by issue`,
      );
      const par = Object.fromEntries(rows.map((r) => [r.issue, r]));
      assert.ok(par["proposee"]!.n > 0, "des types reçoivent une proposition");
      assert.ok(par["libre"]!.n > 0, "des types admettent une écriture libre");
      assert.equal(par["libre"]!.sans_journal, 0, "un type libre a son journal");
      const { rows: incoherents } = await db.query(
        `select d.code from ref.document_types d join ref.dossiers x on x.code = d.dossier
          where (d.porte_ecriture and d.issue <> 'proposee')
             or (d.famille = 'non_comptable' and d.issue <> 'jamais'
                 and x.geste_comptable is distinct from 'ecriture_libre')`,
      );
      assert.deepEqual(
        incoherents,
        [],
        "un type qui porte l'écriture est proposé ; le non comptable, seulement où l'écriture est libre",
      );
    } finally {
      db.release();
    }
  });

  it("une écriture libre s'inscrit dans son journal, pas dans un autre", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      const { rows: types } = await db.query<{ code: string; journal: string }>(
        `select code, journal_libre as journal from ref.document_types
          where issue = 'libre' and famille = 'comptable' order by rang limit 1`,
      );
      const libre = types[0]!;
      const { rows: autres } = await db.query<{ code: string }>(
        "select code from ref.journals where code <> $1 and code not in ('ACH', 'VEN') order by code limit 1",
        [libre.journal],
      );
      const autreJournal = autres[0]!.code;

      await enPersonne(db, m.expert);
      const { pieceId } = await rpc<{ pieceId: string }>(db, "collab", "deposerDocument", [
        {
          clientId: m.client,
          type: libre.code,
          visible: true,
          idempotencyKey: randomUUID(),
          echeanceId: null,
          aSaisir: true,
        },
      ]);
      await sceller(db, pieceId);
      const ecriture = (journal: string) =>
        rpc(db, "office", "forcer", [
          {
            pieceId,
            journal,
            date: "2026-12-05",
            libelle: "Écriture libre d'essai",
            lignes: [
              { account_code: "601", libelle: "Charge", debit: "10", credit: "0", tax_code: "EXO" },
              { account_code: "401", libelle: "Tiers", debit: "0", credit: "10", tax_code: null },
            ],
            typeDeDocument: libre.code,
          },
        ]);

      await db.query("savepoint autre");
      await assert.rejects(
        ecriture(autreJournal),
        /refus\.inscription\.type_sans_ecriture/,
        "hors de son journal, l'écriture libre est refusée",
      );
      await db.query("rollback to savepoint autre");

      await ecriture(libre.journal);
      await db.query("reset role");
      const { rows: inscrites } = await db.query<{ journal: string; status: string }>(
        "select journal, status from socle.ecritures where piece_id = $1",
        [pieceId],
      );
      assert.deepEqual(
        inscrites.map((e) => e.journal),
        [libre.journal],
        "l'écriture libre est inscrite dans le journal du type",
      );
      const { rows: piece } = await db.query<{ document_kind: string; statut: string }>(
        "select document_kind, document_kind_statut as statut from capture.pieces where id = $1",
        [pieceId],
      );
      assert.deepEqual(piece[0], { document_kind: libre.code, statut: "confirme" });
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  it("la paie s'inscrit sans code de taxe ; ailleurs, une base sans TVA dit son régime", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      const { rows: types } = await db.query<{
        code: string;
        journal: string;
        hors_tva: boolean;
      }>(
        `select distinct on (d.dossier) d.code, d.journal_libre as journal, d.hors_tva
           from ref.document_types d join ref.dossiers x on x.code = d.dossier
          where x.geste_comptable = 'ecriture_libre' and d.issue = 'libre'
            and not d.etabli_par_malica
          order by d.dossier, d.rang`,
      );
      assert.ok(
        types.some((t) => t.hors_tva) && types.some((t) => !t.hors_tva),
        "les deux cas existent au référentiel",
      );
      for (const type of types) {
        await enPersonne(db, m.expert);
        const { pieceId } = await rpc<{ pieceId: string }>(db, "collab", "deposerDocument", [
          {
            clientId: m.client,
            type: type.code,
            visible: true,
            idempotencyKey: randomUUID(),
            echeanceId: null,
            aSaisir: true,
          },
        ]);
        await sceller(db, pieceId);
        const inscrire = (taxe: string | null) =>
          rpc(db, "office", "forcer", [
            {
              pieceId,
              journal: type.journal,
              date: "2026-12-05",
              libelle: "Écriture libre d'essai",
              lignes: [
                {
                  account_code: "6470",
                  libelle: "Charge",
                  debit: "10",
                  credit: "0",
                  tax_code: taxe,
                },
                { account_code: "45311", libelle: "Dû", debit: "0", credit: "10", tax_code: null },
              ],
              typeDeDocument: type.code,
            },
          ]);
        if (!type.hors_tva) {
          await db.query("savepoint sans_code");
          await assert.rejects(inscrire(null), /refus\.ecriture\.taxe_sans_tva/, type.code);
          await db.query("rollback to savepoint sans_code");
        }
        await inscrire(type.hors_tva ? null : "EXO");
        await db.query("reset role");
        const { rows } = await db.query(
          "select 1 from socle.ecritures where piece_id = $1 and journal = $2",
          [pieceId, type.journal],
        );
        assert.equal(rows.length, 1, `${type.code} : l'écriture est inscrite`);
        if (type.hors_tva) {
          // Lue ou non, elle n'entre pas dans la TVA du mois, ni comptée ni signalée illisible.
          await db.query("select set_config('malica.origine', 'serveur', true)");
          await db.query(
            `insert into capture.extractions (tenant_id, piece_id, contract, payload)
             values ($1, $2, 'extract.v1', '{"lines": []}'::jsonb)`,
            [m.client, pieceId],
          );
          await db.query("select set_config('malica.origine', '', true)");
          await enPersonne(db, m.expert);
          const lus = await office.bookedExtracts(db, m.client, "2026-12-01", "2026-12-31");
          await db.query("reset role");
          assert.ok(!lus.some((x) => x.pieceId === pieceId), `${type.code} : hors de la TVA`);
        }
      }
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
