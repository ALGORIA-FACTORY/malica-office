/**
 * La comptabilité d'une société inscrite seule PROPOSE, la société décide.
 *
 * Le 23 novembre 2026 (20261231250000), la comptabilité d'une société venue seule n'avait aucun
 * droit sur son abonnement. Le 13 décembre 2026 (20261231670400), le dirigeant l'assouplit : la
 * comptabilité qui tient son mandat accepté peut proposer de le prendre en charge ; la société
 * accepte ou refuse, et rien ne se paie sans son accord. La société garde son origine
 * (`inscrite_seule`) : c'est un fait, plus un refus.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-comptabilite-qui-n-a-pas-invite-n-attribue-rien.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { decor, enPersonne, uneComptabilite, type Decor } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc<T>(corps: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    return await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function origine(db: pg.PoolClient, d: Decor, cabinet: string, expert: string) {
  return enPersonne(db, expert, async () => {
    const { rows } = await db.query<{ origine: string }>(
      "select origine from public.clients_du_cabinet_etat($1) where tenant_id = $2",
      [cabinet, d.tenant],
    );
    return rows[0]?.origine;
  });
}

async function statut(db: pg.PoolClient, acces: string) {
  const { rows } = await db.query<{ statut: string }>(
    "select statut from facturation.acces where id = $1",
    [acces],
  );
  return rows[0]?.statut;
}

async function proposer(db: pg.PoolClient, cabinet: string, expert: string, pme: string) {
  return enPersonne(db, expert, async () => {
    const { rows } = await db.query<{ id: string }>(
      "select public.acces_proposer($1, $2, 'team') as id",
      [cabinet, pme],
    );
    return rows[0]!.id;
  });
}

describe(
  "la comptabilité d'une société venue seule propose, la société décide",
  { skip: !ADMIN },
  () => {
    after(async () => {
      await pool?.end();
    });

    it("société venue seule : la comptabilité propose, rien n'est pris en charge si la société refuse", async () => {
      await aBlanc(async (db) => {
        const d = await decor(db, "basic");
        const c = await uneComptabilite(db, d, { invitee: false });
        assert.equal(await origine(db, d, c.cabinet, c.expert), "inscrite_seule");
        const id = await proposer(db, c.cabinet, c.expert, d.tenant);
        assert.equal(await statut(db, id), "propose", "la société n'a pas encore répondu");
        await enPersonne(db, d.titulaire, () =>
          db.query("select public.acces_repondre($1, false)", [id]),
        );
        assert.notEqual(await statut(db, id), "actif", "refusé : l'abonnement reste le sien");
      });
    });

    it("société venue seule : elle accepte, et l'abonnement passe à la charge de la comptabilité", async () => {
      await aBlanc(async (db) => {
        const d = await decor(db, "basic");
        const c = await uneComptabilite(db, d, { invitee: false });
        const id = await proposer(db, c.cabinet, c.expert, d.tenant);
        await enPersonne(db, d.titulaire, () =>
          db.query("select public.acces_repondre($1, true)", [id]),
        );
        assert.ok(["accepte", "actif"].includes((await statut(db, id)) ?? ""));
      });
    });

    it("sans mandat accepté, la comptabilité d'une société venue seule n'attribue toujours rien", async () => {
      await aBlanc(async (db) => {
        const d = await decor(db, "basic");
        const c = await uneComptabilite(db, d, { invitee: false });
        await db.query(
          "update identity.engagements set status = 'propose' where cabinet_org_id = $1 and pme_org_id = $2",
          [c.cabinet, d.tenant],
        );
        await assert.rejects(
          proposer(db, c.cabinet, c.expert, d.tenant),
          /refus\.mandat\.hors_cabinet/,
        );
      });
    });

    it("société invitée par sa comptabilité : elle peut lui attribuer un abonnement", async () => {
      await aBlanc(async (db) => {
        const d = await decor(db, "basic");
        const c = await uneComptabilite(db, d);
        assert.equal(await origine(db, d, c.cabinet, c.expert), "invitee_par_nous");
        assert.ok(await proposer(db, c.cabinet, c.expert, d.tenant));
      });
    });

    it("un abonnement pris en charge d'une société venue seule : la comptabilité le fait monter et le paie", async () => {
      await aBlanc(async (db) => {
        const d = await decor(db, "basic");
        const c = await uneComptabilite(db, d, { invitee: false });
        const { rows } = await db.query<{ id: string }>(
          `insert into facturation.acces
           (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
            propose_le, propose_par, repondu_le, repondu_par, effet_du)
         select $1, $2, 'cabinet', $3, 'solo', o.effective_from, 'actif', $4::date, $5,
                $4::date, $6, $4::date
           from ref.offre_a('solo', $4::date) o
         returning id`,
          [d.tenant, d.licence, c.cabinet, d.mois, c.expert, d.titulaire],
        );
        await enPersonne(db, c.expert, () =>
          db.query("select public.acces_changer_offre($1, 'premium')", [rows[0]!.id]),
        );
      });
    });
  },
);
