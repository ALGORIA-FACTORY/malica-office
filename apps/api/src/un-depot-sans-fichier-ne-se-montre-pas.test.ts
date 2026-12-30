/**
 * Un document déposé par la comptabilité ne rejoint le dossier qu'avec son fichier (29 décembre
 * 2026).
 *
 * Constat : la pièce naissait transmise, puis son fichier partait dans un second appel. Une
 * coupure entre les deux (fenêtre fermée, réseau perdu) laissait au client et au cabinet une pièce
 * vide, que personne ne pouvait lire. Tant que le fichier n'est pas enregistré, la pièce n'est
 * qu'à la personne qui dépose ; la même clé reprend le même dépôt.
 *
 * Sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { enPersonne, monterLeMondeDesNotes, rpc } from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("un dépôt sans fichier ne se montre pas", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("ni au client ni dans la file du cabinet ; le fichier arrivé, il y est", async () => {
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
      const { rows: types } = await db.query<{ code: string }>(
        "select code from ref.document_types where etabli_par_malica",
      );
      const cle = randomUUID();
      const deposer = async () => {
        await enPersonne(db, m.expert);
        return rpc<{ pieceId: string; deja: boolean }>(db, "collab", "deposerDocument", [
          {
            clientId: m.client,
            type: types[0]!.code,
            visible: true,
            idempotencyKey: cle,
            aSaisir: true,
          },
        ]);
      };
      const { pieceId } = await deposer();

      const chezLeClient = async () => {
        await enPersonne(db, dirigeant);
        const liste = await rpc<Array<{ id: string }>>(db, "capture", "listAvecLecture", [
          m.client,
        ]);
        return liste.some((p) => p.id === pieceId);
      };
      const auCabinet = async () => {
        await enPersonne(db, m.expert);
        const file = await rpc<Array<{ pieceId: string }>>(db, "supervision", "queue", [m.cabinet]);
        const deposes = await rpc<Array<{ pieceId: string }>>(db, "collab", "documentsDeposes", [
          m.client,
          "fr",
        ]);
        const aPart = await rpc<Array<{ id: string }>>(db, "capture", "monEspaceHorsSociete", []);
        return [
          file.some((p) => p.pieceId === pieceId),
          deposes.some((p) => p.pieceId === pieceId),
          aPart.some((p) => p.id === pieceId),
        ];
      };

      // Le compte du client dit ce que les listes montrent.
      const comptees = async () => {
        await enPersonne(db, m.expert);
        const lignes = await rpc<Array<{ pieces: number }>>(db, "collab", "stats", [[m.client]]);
        return lignes[0]?.pieces ?? 0;
      };
      const avant = await comptees();

      assert.equal(await chezLeClient(), false, "le client ne voit pas une pièce vide");
      assert.deepEqual(await auCabinet(), [false, false, false], "le cabinet non plus");

      // La fonction qui le dit ne répond qu'à qui lit le dépôt : rien à qui n'y a pas affaire.
      const enAttente = async (qui: string) => {
        await enPersonne(db, qui);
        const { rows } = await db.query<{ r: boolean }>("select app.depot_sans_fichier($1) as r", [
          pieceId,
        ]);
        return rows[0]!.r;
      };
      const etranger = randomUUID();
      await db.query("reset role");
      await personnesDEssai(db, etranger);
      assert.deepEqual([await enAttente(m.expert), await enAttente(etranger)], [true, false]);

      // La fenêtre reprend après la coupure : la même clé, la même pièce.
      assert.deepEqual(await deposer(), { pieceId, deja: true });
      await db.query("select public.capture_sceller_empreinte($1, $2)", [pieceId, "c".repeat(64)]);

      assert.equal(await chezLeClient(), true, "le fichier enregistré, le client la voit");
      assert.deepEqual(await auCabinet(), [true, true, false], "et elle attend son écriture");
      assert.equal(await comptees(), avant + 1, "elle ne se compte que son fichier enregistré");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
