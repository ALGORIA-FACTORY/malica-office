/**
 * Une société archivée ne souscrit ni ne paie rien (re-test famille F, 4 décembre 2026, F-18).
 *
 * Archivée par la Tour, la société restait visible à son dirigeant (F-02) : « Passer à
 * l'abonnement » créait une demande de montée et un paiement, marqué payé. La base refuse
 * désormais tout geste payant d'une personne pour une société archivée
 * (`facturation.une_societe_archivee_ne_souscrit_rien`) ; la même société, réactivée, souscrit
 * de nouveau.
 *
 * Tout se passe dans une transaction annulée.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { decor, enPersonne, uneMonteeAPayer } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

const archiver = (db: pg.PoolClient, tenant: string) =>
  db.query(
    `update identity.organizations set archived_at = now(), archived_reason = 'épreuve F-18'
      where id = $1`,
    [tenant],
  );

describe("une société archivée ne souscrit ni ne paie rien", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("ni montée, ni paiement : la base le dit par son nom, et rien ne naît", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await archiver(db, d.tenant);
      await db.query("savepoint avant");
      await assert.rejects(
        uneMonteeAPayer(
          db,
          { operateur: d.operateur, titulaire: d.titulaire, tenant: d.tenant },
          "team",
        ),
        /refus\.societe\.archivee/,
      );
      await db.query("rollback to savepoint avant");
      const { rows } = await db.query<{ n: number }>(
        `select (select count(*) from facturation.montees_demandees where licence_id = $1)::int
              + (select count(*) from facturation.paiements_en_ligne where licence_id = $1)::int as n`,
        [d.licence],
      );
      assert.equal(rows[0]!.n, 0);
    });
  });

  it("le lien d'un paiement déjà dû ne se crée pas pour une société archivée", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await db.query(
        `insert into plateforme.reglages_facturation_auto
           (perimetre, actif, rattrapage_mois, motif, decide_par)
         values ('pme', true, 1, 'Essai : une période due', $1)`,
        [d.operateur],
      );
      await db.query("select facturation.du_a_payer($1, current_date, $2)", [
        d.licence,
        d.operateur,
      ]);
      const { rows } = await db.query<{ paiement: string }>(
        "select paiement_id as paiement from facturation.demande_due_ouverte($1)",
        [d.licence],
      );
      assert.ok(rows[0], "une période est due");
      await archiver(db, d.tenant);
      await assert.rejects(
        enPersonne(db, d.titulaire, () =>
          db.query(
            `with cgv as (select public.paiement_cgv_accepter($1, (plateforme.cgv_en_vigueur()).id))
             select public.paiement_inscrire($1, 'lien_cree', 'clictopay', 'REF-F18',
                                             'https://test.clictopay.com/pay/REF-F18', '{}', 'visa')
               from cgv`,
            [rows[0]!.paiement],
          ),
        ),
        // Depuis 20261231650200, l'archivage de la dernière société vivante retire la demande ouverte
        // (licence suspendue, `aucune_societe_vivante`) : le lien bute sur la demande remplacée, avant
        // même le garde de la société archivée.
        /refus\.paiement\.remplace/,
      );
    });
  });

  it("réactivée, elle souscrit de nouveau", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await archiver(db, d.tenant);
      await db.query("update identity.organizations set archived_at = null where id = $1", [
        d.tenant,
      ]);
      const p = await uneMonteeAPayer(
        db,
        { operateur: d.operateur, titulaire: d.titulaire, tenant: d.tenant, licence: d.licence },
        "team",
      );
      assert.equal(p.etat, "a_payer");
    });
  });
});
