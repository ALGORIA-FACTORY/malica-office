/**
 * Le cabinet dépose un document dans le dossier du client (13 décembre 2026).
 *
 * Visible : la pièce est à la société, rangée (« Classée », hors de la file), son dirigeant
 * est prévenu, et l'échéance passe à faite, une fois le PDF enregistré. Interne : la pièce reste au cabinet,
 * le client ne voit ni elle ni le dépôt. La clé rend le même dépôt. Un type qui porte une
 * écriture, un dossier qui ne reçoit pas de dépôt, le client lui-même et un intrus sont refusés.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { enPersonne, monterLeMondeDesNotes, rpc, sceller } from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("le cabinet dépose un document dans le dossier du client", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("visible ou interne, sur une échéance ; la clé ; les refus de la porte", async () => {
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
      // Les types lus au référentiel : un qui se dépose, un d'un dossier qui ne reçoit pas de
      // dépôt, un qui porte une écriture.
      const { rows: types } = await db.query<{
        code: string;
        dossier: string;
        depot: boolean;
        porte: boolean;
        issue: string;
        geste: string | null;
      }>(
        `select d.code, d.dossier, x.recoit_les_depots as depot, d.porte_ecriture as porte,
                d.issue, x.geste_comptable as geste
           from ref.document_types d join ref.dossiers x on x.code = d.dossier
          order by d.rang`,
      );
      const deposable = types.find((r) => r.depot && !r.porte)!.code;
      const horsDepot = types.find((r) => !r.depot && !r.porte)!.code;
      const avecEcriture = types.find((r) => r.porte)!.code;
      // Une échéance du client, sous un pack du référentiel.
      const { rows: ech } = await db.query<{ id: string }>(
        `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id)
         values ($1, 'ESSAI_DEPOT', 'Déclaration d''essai', '2026-11', current_date + 5,
                 (select id from ref.jurisdiction_packs limit 1))
         returning id`,
        [m.client],
      );
      const echeance = ech[0]!.id;

      const deposer = async (
        qui: string,
        type: string,
        visible: boolean,
        cle: string,
        echeanceId: string | null = null,
      ) => {
        await enPersonne(db, qui);
        const r = await rpc<{ pieceId: string; deja: boolean }>(db, "collab", "deposerDocument", [
          { clientId: m.client, type, visible, idempotencyKey: cle, echeanceId },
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
      const sous = async <T>(qui: string, sql: string, args: unknown[]): Promise<T[]> => {
        await enPersonne(db, qui);
        const { rows } = await db.query(sql, args);
        await db.query("reset role");
        return rows as T[];
      };

      await refuse(
        () => deposer(m.expert, avecEcriture, true, randomUUID()),
        /refus\.depot\.type/,
        "un type qui porte une écriture ne se dépose pas",
      );
      await refuse(
        () => deposer(m.expert, horsDepot, true, randomUUID()),
        /refus\.depot\.type/,
        "un dossier qui ne reçoit pas de dépôt",
      );
      await refuse(
        () => deposer(dirigeant, deposable, true, randomUUID()),
        /refus\.depot\.reserve/,
        "le client ne dépose pas par cette porte",
      );
      await refuse(
        () => deposer(m.intrus, deposable, true, randomUUID()),
        /refus\.depot\.reserve/,
        "un intrus ne dépose rien",
      );

      // Visible, sur l'échéance.
      const cle = randomUUID();
      const visible = await deposer(m.expert, deposable, true, cle, echeance);
      assert.equal(visible.deja, false);
      const encore = await deposer(m.expert, deposable, true, cle, echeance);
      assert.deepEqual(encore, { pieceId: visible.pieceId, deja: true }, "la clé rend le même");

      const { rows: piece } = await db.query<{ tenant_id: string; document_kind: string }>(
        "select tenant_id, document_kind from capture.pieces where id = $1",
        [visible.pieceId],
      );
      assert.equal(piece[0]!.tenant_id, m.client, "visible : la pièce est à la société");
      assert.equal(piece[0]!.document_kind, deposable);
      const [suivi] = await sous<{ prise: string | null }>(
        m.expert,
        "select prise from app.suivi_de_la_piece($1)",
        [visible.pieceId],
      );
      assert.equal(suivi?.prise, "classee", "rangée, hors de la file du cabinet");
      const vuParLeDirigeant = async () =>
        (
          await sous<{ n: number }>(
            dirigeant,
            "select count(*)::int as n from pieces_v where id = $1",
            [visible.pieceId],
          )
        )[0]!.n;
      assert.equal(await vuParLeDirigeant(), 0, "sans son PDF, le dirigeant ne voit rien");
      const lEcheance = async () =>
        (
          await sous<{ status: string; depot_piece_id: string | null }>(
            m.expert,
            "select status, depot_piece_id from echeances_v where id = $1",
            [echeance],
          )
        )[0];
      const lesPrevenus = async () =>
        (
          await db.query<{ destinataire: string }>(
            `select destinataire from notif.envois
              where code = 'document.depose' and donnees ->> 'piece_id' = $1`,
            [visible.pieceId],
          )
        ).rows.map((p) => p.destinataire);
      assert.deepEqual(
        await lEcheance(),
        { status: "a_venir", depot_piece_id: null },
        "tant que le PDF n'est pas enregistré, l'échéance n'est pas faite",
      );
      assert.deepEqual(await lesPrevenus(), [], "et personne n'est prévenu");

      // Interne : au cabinet seul.
      const interne = await deposer(m.expert, deposable, false, randomUUID());
      const { rows: pieceInterne } = await db.query<{ tenant_id: string }>(
        "select tenant_id from capture.pieces where id = $1",
        [interne.pieceId],
      );
      assert.equal(pieceInterne[0]!.tenant_id, m.cabinet, "interne : la pièce est au cabinet");
      const depotsDuClient = await sous<{ piece_id: string }>(
        dirigeant,
        "select piece_id from collab.documents_deposes where tenant_id = $1",
        [m.client],
      );
      assert.deepEqual(
        depotsDuClient.map((d) => d.piece_id),
        [visible.pieceId],
        "le client ne voit pas le dépôt interne",
      );
      // Les octets suivent par la route de dépôt : elle lit la pièce sous l'appelant
      // (`pieces_v`), puis scelle son empreinte par sa porte. Les deux, au comptable.
      for (const [pieceId, octet] of [
        [visible.pieceId, "a"],
        [interne.pieceId, "b"],
      ] as const) {
        const [lue] = await sous<{ n: number }>(
          m.expert,
          "select count(*)::int as n from pieces_v where id = $1",
          [pieceId],
        );
        assert.equal(lue!.n, 1, "la route trouve la pièce déposée");
        const [scelle] = await sous<{ r: { etat: string } }>(
          m.expert,
          "select public.capture_sceller_empreinte($1, $2) as r",
          [pieceId, octet.repeat(64)],
        );
        assert.equal(scelle!.r.etat, "scellee", "le comptable scelle les octets de son dépôt");
      }

      assert.deepEqual(
        await lEcheance(),
        { status: "fait", depot_piece_id: visible.pieceId },
        "le PDF enregistré, l'échéance est faite avec sa pièce",
      );
      assert.deepEqual(
        await lesPrevenus(),
        [dirigeant],
        "le dirigeant est prévenu une fois, le cabinet non",
      );

      assert.equal(await vuParLeDirigeant(), 1, "et il voit le document");

      await enPersonne(db, m.expert);
      const liste = await rpc<
        Array<{ pieceId: string; visible: boolean; echeance: string | null }>
      >(db, "collab", "documentsDeposes", [m.client, "fr"]);
      await db.query("reset role");
      assert.deepEqual(
        liste.map((d) => [d.pieceId, d.visible]).sort(),
        [
          [interne.pieceId, false],
          [visible.pieceId, true],
        ].sort(),
        "le cabinet voit ses deux dépôts",
      );
      assert.equal(liste.find((d) => d.visible)?.echeance, "Déclaration d'essai");

      const { rows: audit } = await db.query(
        "select 1 from audit.event_log where action = 'document.depose' and tenant_id = $1",
        [m.client],
      );
      assert.equal(audit.length, 2, "chaque dépôt est journalisé, la reprise non");

      // Un justificatif à saisir (« Écriture libre », 14 décembre 2026) : un type comptable se
      // dépose, visible et hors échéance, et entre dans la file au lieu d'être rangé.
      const aSaisir = async (
        visible: boolean,
        echeanceId: string | null = null,
        type: string = avecEcriture,
      ) => {
        await enPersonne(db, m.expert);
        const r = await rpc<{ pieceId: string; deja: boolean }>(db, "collab", "deposerDocument", [
          {
            clientId: m.client,
            type,
            visible,
            idempotencyKey: randomUUID(),
            echeanceId,
            aSaisir: true,
          },
        ]);
        await sceller(db, r.pieceId);
        await db.query("reset role");
        return r;
      };
      await refuse(() => aSaisir(false), /refus\.depot\.a_saisir/, "un justificatif est visible");
      await refuse(
        () => aSaisir(true, echeance),
        /refus\.depot\.a_saisir/,
        "un justificatif ne coche pas d'échéance",
      );
      const sansEcriture = types.find((r) => r.issue === "jamais")!.code;
      await refuse(
        () => aSaisir(true, null, sansEcriture),
        /refus\.depot\.type/,
        "un type qui ne porte jamais d'écriture ne se saisit pas",
      );
      // Un PV, une déclaration : un dossier à écriture libre se saisit (23 décembre 2026).
      const libres = new Map(
        types
          .filter((r) => r.geste === "ecriture_libre" && r.issue === "libre")
          .map((r) => [r.dossier, r.code]),
      );
      assert.ok(libres.size >= 3, "gouvernance, fiscal et social, autres");
      for (const [dossier, type] of libres) {
        const piece = await aSaisir(true, null, type);
        const [suiviLibre] = await sous<{ prise: string | null }>(
          m.expert,
          "select prise from app.suivi_de_la_piece($1)",
          [piece.pieceId],
        );
        assert.notEqual(suiviLibre?.prise, "classee", `${dossier} : la pièce attend son écriture`);
      }
      const justificatif = await aSaisir(true);
      const [suiviJustificatif] = await sous<{ prise: string | null }>(
        m.expert,
        "select prise from app.suivi_de_la_piece($1)",
        [justificatif.pieceId],
      );
      assert.notEqual(
        suiviJustificatif?.prise,
        "classee",
        "à saisir : la pièce reste dans la file",
      );
      const { rows: pieceJustificatif } = await db.query<{
        tenant_id: string;
        document_kind: string;
      }>("select tenant_id, document_kind from capture.pieces where id = $1", [
        justificatif.pieceId,
      ]);
      assert.deepEqual(
        pieceJustificatif[0],
        { tenant_id: m.client, document_kind: avecEcriture },
        "la pièce est à la société, sous le type qui porte l'écriture",
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
