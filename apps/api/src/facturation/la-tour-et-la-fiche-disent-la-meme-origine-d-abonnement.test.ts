/**
 * La tour et la fiche du cabinet disent la même chose de l'origine d'un abonnement
 * (AFF-34, recette du 27 novembre 2026).
 *
 * La tour montrait « CABINET MAP · Basic » pour une société inscrite seule, quand la fiche du cabinet
 * disait « elle s'est inscrite seule : son abonnement est le sien ». Les deux lisaient des faits
 * différents : la tour, le mandat ; la fiche, l'invitation et l'accès pris en charge. Une seule source,
 * en base : `plateforme.origine_d_abonnement(pme)`, qui reprend `facturation.comptabilite_a_invite` et
 * `facturation.acces` — ce que la fiche lit déjà. La tour la rend par société (`tour.clients`).
 *
 *   direct          aucune comptabilité sous mandat ;
 *   inscrite_seule  une comptabilité tient les livres, mais n'a pas invité : l'abonnement est le sien ;
 *   invitee         la comptabilité l'a invitée, aucun abonnement attribué ;
 *   reprise         la comptabilité sous mandat l'a reprise d'une autre qui l'avait invitée (3 décembre 2026) ;
 *                   éprouvé dans une-licence-n-a-qu-une-comptabilite.test.ts (« le cabinet repreneur ») ;
 *   attribue        un abonnement pris en charge par la comptabilité (accès du canal cabinet).
 *
 * Sous les vrais rôles ; un refus se tait (`null`) pour qui n'est pas opérateur.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { tour } from "../depots/tour.ts";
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

async function unOperateur(db: pg.PoolClient, d: Decor): Promise<string> {
  const { rows } = await db.query<{ user_id: string }>(
    "insert into app.platform_operators (user_id) values ($1) returning user_id",
    [d.titulaire],
  );
  return rows[0]!.user_id;
}

/** L'origine, telle que la tour la lit pour cette société, sous le rôle de l'opérateur. */
async function origineVueParLaTour(db: pg.PoolClient, d: Decor, operateur: string) {
  return enPersonne(db, operateur, async () => {
    const { pme } = await tour.clients(db);
    return (pme.find((p) => p.id === d.tenant) as { origine_abonnement?: string } | undefined)
      ?.origine_abonnement;
  });
}

describe("l'origine d'un abonnement se dit une seule fois", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("société en direct : « direct »", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      const op = await unOperateur(db, d);
      assert.equal(await origineVueParLaTour(db, d, op), "direct");
    });
  });

  it("société inscrite seule sous le mandat d'une comptabilité : « inscrite_seule », comme sa fiche", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      const c = await uneComptabilite(db, d, { invitee: false });
      const { rows } = await enPersonne(db, c.expert, () =>
        db.query<{ invitee_par_nous: boolean; acces_id: string | null }>(
          "select invitee_par_nous, acces_id from public.clients_du_cabinet_etat($1) where tenant_id = $2",
          [c.cabinet, d.tenant],
        ),
      );
      assert.equal(rows[0]?.invitee_par_nous, false);
      assert.equal(rows[0]?.acces_id, null);
      const op = await unOperateur(db, d);
      assert.equal(await origineVueParLaTour(db, d, op), "inscrite_seule");
    });
  });

  it("société invitée par sa comptabilité, sans abonnement attribué : « invitee »", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      await uneComptabilite(db, d);
      const op = await unOperateur(db, d);
      assert.equal(await origineVueParLaTour(db, d, op), "invitee");
    });
  });

  it("abonnement pris en charge par la comptabilité : « attribue », même sans invitation d'origine", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      const c = await uneComptabilite(db, d, { invitee: false });
      await db.query(
        `insert into facturation.acces
           (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
            propose_le, propose_par, repondu_le, repondu_par, effet_du)
         select $1, $2, 'cabinet', $3, 'solo', o.effective_from, 'actif', $4::date, $5,
                $4::date, $6, $4::date
           from ref.offre_a('solo', $4::date) o`,
        [d.tenant, d.licence, c.cabinet, d.mois, c.expert, d.titulaire],
      );
      const op = await unOperateur(db, d);
      assert.equal(await origineVueParLaTour(db, d, op), "attribue");
    });
  });

  it("qui n'est pas opérateur n'apprend rien : l'origine est vide, la lecture ne lève pas", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      const c = await uneComptabilite(db, d, { invitee: false });
      const { rows } = await enPersonne(db, c.expert, () =>
        db.query<{ o: string | null }>("select plateforme.origine_d_abonnement($1) as o", [
          d.tenant,
        ]),
      );
      assert.equal(rows[0]?.o, null);
    });
  });
});
