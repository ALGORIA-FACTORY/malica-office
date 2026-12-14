/**
 * La note justificative s'établit (décision du dirigeant, 14 décembre 2026, choix « A ») : une
 * écriture sans justificatif externe se justifie par une pièce que Malica compose.
 *
 * Le référentiel marque le type que Malica établit et nomme ses mentions en fr, en et ar ; la
 * pièce naît par la porte du dépôt (à saisir), ce que la note imprime se lit sous l'appelant,
 * la page se compose en PDF, et l'écriture libre s'inscrit sur elle dans son journal. Le
 * scellement des octets est celui de toute pièce (`stockage.ts`).
 *
 * Sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { fermerLePool, fermerLePoolDuJournal } from "./db.ts";
import { composerLaNote, empreinteDeLaNoteScellee, lireLaNote } from "./note-justificative.ts";
import { enPersonne, monterLeMondeDesNotes, rpc } from "./notes-d-honoraires-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("la note justificative s'établit", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
    await fermerLePool();
    await fermerLePoolDuJournal();
  });

  it("le référentiel marque un seul type établi par Malica, nommé dans les trois langues", async () => {
    const db = await pool!.connect();
    try {
      const { rows } = await db.query<{ code: string; issue: string; journal: string }>(
        `select code, issue, journal_libre as journal from ref.document_types
          where etabli_par_malica`,
      );
      assert.equal(rows.length, 1, "un seul type se compose ainsi");
      assert.equal(rows[0]!.issue, "libre", "la note porte une écriture libre");
      assert.ok(rows[0]!.journal, "dans le journal que le référentiel lui donne");
      const { rows: mentions } = await db.query<{ locale: string; n: number }>(
        `select locale, count(*)::int as n from ref.labels
          where ns = 'note_justificative' group by locale order by locale`,
      );
      const par = Object.fromEntries(mentions.map((m) => [m.locale, m.n]));
      assert.ok(par["fr"]! > 0);
      assert.equal(par["en"], par["fr"], "autant de mentions en anglais qu'en français");
      assert.equal(par["ar"], par["fr"], "autant de mentions en arabe qu'en français");
    } finally {
      db.release();
    }
  });

  it("la note se lit sous l'appelant, se compose, et l'écriture libre s'inscrit sur elle", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      const { rows: types } = await db.query<{ code: string; journal: string }>(
        "select code, journal_libre as journal from ref.document_types where etabli_par_malica",
      );
      const note = types[0]!;

      await enPersonne(db, m.expert);
      const { pieceId } = await rpc<{ pieceId: string }>(db, "collab", "deposerDocument", [
        {
          clientId: m.client,
          type: note.code,
          visible: true,
          idempotencyKey: randomUUID(),
          echeanceId: null,
          aSaisir: true,
        },
      ]);

      for (const langue of ["fr", "en", "ar"]) {
        const lue = await lireLaNote(db, pieceId, langue);
        assert.ok(lue, `la note se lit en ${langue}`);
        assert.equal(lue.reference, pieceId);
        assert.ok(lue.dossier, "le dossier du client est nommé");
        assert.ok(lue.mentions["titre"], "le titre vient du référentiel");
        assert.ok(lue.personne, "la personne qui établit est nommée");
        assert.ok(lue.comptabilite, "la comptabilité qui établit est nommée");
        const octets = composerLaNote({ ...lue, objet: "Régularisation d'essai" });
        assert.equal(octets.subarray(0, 5).toString(), "%PDF-", "une page PDF");
      }

      // Une longue justification ne se tronque pas : elle passe sur une page de plus.
      const lue = (await lireLaNote(db, pieceId, "fr"))!;
      const pages = (o: Buffer) => (o.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
      const longue = composerLaNote({
        ...lue,
        objet: Array(60).fill("Une ligne de justification.").join("\n"),
      });
      assert.ok(
        pages(longue) > pages(composerLaNote({ ...lue, objet: "Courte" })),
        "la note se pagine",
      );

      // Scellée, elle ne se recompose plus, mais une seconde demande retrouve son empreinte.
      assert.equal(await empreinteDeLaNoteScellee(db, pieceId), null);
      const sha = "a".repeat(64);
      await db.query("select public.capture_sceller_empreinte($1, $2)", [pieceId, sha]);
      assert.equal(await lireLaNote(db, pieceId, "fr"), null);
      assert.equal(await empreinteDeLaNoteScellee(db, pieceId), sha);

      await rpc(db, "office", "forcer", [
        {
          pieceId,
          journal: note.journal,
          date: "2026-12-05",
          libelle: "Régularisation d'essai",
          lignes: [
            { account_code: "601", libelle: "Charge", debit: "10", credit: "0", tax_code: "EXO" },
            { account_code: "401", libelle: "Tiers", debit: "0", credit: "10", tax_code: null },
          ],
          typeDeDocument: note.code,
        },
      ]);
      await db.query("reset role");
      const { rows: inscrites } = await db.query<{ journal: string }>(
        "select journal from socle.ecritures where piece_id = $1",
        [pieceId],
      );
      assert.deepEqual(
        inscrites.map((e) => e.journal),
        [note.journal],
        "l'écriture libre est inscrite sur la note, dans son journal",
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  it("une pièce d'un autre type ne se compose pas en note", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      await enPersonne(db, m.expert);
      const { pieceId } = await rpc<{ pieceId: string }>(db, "collab", "deposerDocument", [
        {
          clientId: m.client,
          type: "facture_achat",
          visible: true,
          idempotencyKey: randomUUID(),
          echeanceId: null,
          aSaisir: true,
        },
      ]);
      assert.equal(await lireLaNote(db, pieceId, "fr"), null);
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
