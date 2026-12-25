/**
 * Ce que la lecture peut envoyer à un fournisseur extérieur se règle en base : un défaut de
 * plateforme, une décision par organisation. Sous les VRAIS rôles, dans une transaction annulée.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

// Le registre d'abord : il charge les dépôts dans l'ordre que leurs imports croisés exigent.
import "./rpc.ts";
import { capture } from "./depots/capture.ts";
import { tour } from "./depots/tour.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];

describe("l'envoi externe de la lecture se règle", { skip: !ADMIN }, () => {
  const pool = new pg.Pool({ connectionString: ADMIN, max: 1 });
  after(() => pool.end());

  async function aBlanc(
    corps: (
      db: pg.PoolClient,
      m: { operateur: string; dirigeant: string; a: string; b: string },
    ) => Promise<void>,
  ) {
    const db = await pool.connect();
    try {
      await db.query("begin");
      const [operateur, dirigeant] = [randomUUID(), randomUUID()];
      await personnesDEssai(db, operateur, dirigeant);
      await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
      const societe = async () => {
        const { rows } = await db.query<{ id: string }>(
          `insert into identity.organizations (kind, name, jurisdiction, currency)
           values ('pme', 'PME de l''envoi externe', 'TN', 'TND') returning id`,
        );
        return rows[0]!.id;
      };
      const [a, b] = [await societe(), await societe()];
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [a, dirigeant],
      );
      await corps(db, { operateur, dirigeant, a, b });
    } finally {
      await db.query("rollback");
      db.release();
    }
  }

  async function sous(db: pg.PoolClient, personne: string, serveur = false) {
    await db.query("reset role");
    await db.query("select set_config('malica.origine', $1, true)", [serveur ? "serveur" : ""]);
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
  }

  async function refuse(db: pg.PoolClient, appel: () => Promise<unknown>, motif: RegExp) {
    await db.query("savepoint essai");
    await assert.rejects(appel(), motif);
    await db.query("rollback to savepoint essai");
  }

  it("livré à l'identique : texte et image, pour tout le monde ; seul le serveur le lit", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      await refuse(db, () => capture.envoiDeLaLecture(db, m.a), /refus\.reserve\.serveur/);
      await sous(db, m.dirigeant, true);
      assert.equal(await capture.envoiDeLaLecture(db, m.a), "texte_et_image");
      assert.equal(await capture.envoiDeLaLecture(db, null), "texte_et_image");
    });
  });

  it("la décision d'une organisation ne touche qu'elle, l'emporte sur le défaut, et se retire", async () => {
    await aBlanc(async (db, m) => {
      const lire = async (t: string | null) => {
        await sous(db, m.dirigeant, true);
        return capture.envoiDeLaLecture(db, t);
      };
      const regler = async (t: string | null, n: string | null) => {
        await sous(db, m.operateur);
        return tour.reglerEnvoiDeLaLecture(db, t, n, "épreuve");
      };
      assert.equal(await regler(m.a, "aucun"), "aucun");
      assert.equal(await lire(m.a), "aucun");
      assert.equal(await lire(m.b), "texte_et_image");
      // Sans dossier nommé, le plus strict des réglages de l'appelant.
      assert.equal(await lire(null), "aucun");

      await regler(null, "texte");
      assert.equal(await lire(m.a), "aucun");
      assert.equal(await lire(m.b), "texte");

      assert.equal(await regler(m.a, null), "texte", "sans niveau, elle suit de nouveau le défaut");
      assert.equal(await lire(m.a), "texte");

      await db.query("reset role");
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from audit.event_log
          where tenant_id = $1 and action = 'lecture.envoi_externe_regle'`,
        [m.a],
      );
      assert.equal(rows[0]!.n, 2, "chaque décision propre à une organisation est à son audit");
    });
  });

  it("personne d'autre que la plateforme ne règle ni ne voit ; une décision ne se réécrit pas", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      await refuse(
        db,
        () => tour.reglerEnvoiDeLaLecture(db, m.a, "aucun", "x"),
        /refus\.reserve\.plateforme/,
      );
      const { rows } = await db.query("select 1 from plateforme.reglages_envoi_lecture");
      assert.equal(rows.length, 0);

      await sous(db, m.operateur);
      const cas: Array<[string | null, string | null, string, RegExp]> = [
        [m.a, "aucun", "  ", /refus\.saisie\.incomplete/],
        [null, null, "x", /refus\.saisie\.incomplete/],
        [m.a, "tout", "x", /refus\.saisie\.mal_formee/],
        [randomUUID(), "aucun", "x", /refus\.introuvable\.organisation/],
      ];
      for (const [t, n, motif, refus] of cas)
        await refuse(db, () => tour.reglerEnvoiDeLaLecture(db, t, n, motif), refus);

      await db.query("reset role");
      await refuse(
        db,
        () => db.query("update plateforme.reglages_envoi_lecture set niveau = 'aucun'"),
        /./,
      );
    });
  });
});
