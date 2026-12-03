/**
 * Libérer une place : le retrait d'un membre (recette v28, REV-04).
 *
 *   - la place est libérée tout de suite dans le compte des places, et la période suivante ne la prend
 *     plus : le devis du prochain renouvellement perd le supplément de siège, au prix que la grille dit ;
 *   - aucun remboursement : la période en cours est inchangée, aucune facture, aucun avoir, aucun
 *     paiement n'est écrit par le retrait ;
 *   - seul un propriétaire retire un membre, et jamais le propriétaire principal, qui n'occupe pas de
 *     place ; l'audit garde la trace du siège libéré.
 *
 * Tout se passe dans une transaction annulée. Les prix se lisent dans la grille, jamais recopiés.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Decor {
  tenant: string;
  licence: string;
  principal: string;
  collaborateurs: string[];
}

async function decor(db: pg.PoolClient, collaborateurs: number): Promise<Decor> {
  const principal = randomUUID();
  const operateur = randomUUID();
  await personnesDEssai(db, operateur);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  const societe = async (nom: string) =>
    (
      await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
         values ('pme', $1, 'TN', 'TND', $2, $3) returning id`,
        [nom, matriculeDEssai(), ADRESSE_D_ESSAI],
      )
    ).rows[0]!.id;
  const tenant = await societe("Places d'essai");
  await personnesDEssai(db, principal);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, principal],
  );
  const licence = (
    await db.query<{ id: string }>(
      `insert into facturation.licences (titulaire, offre_code, offre_depuis)
       values ($1, 'team', current_date) returning id`,
      [principal],
    )
  ).rows[0]!.id;
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [licence, tenant],
  );
  const emetteur = await societe("ALGORIA Factory d'essai");
  await db.query(
    `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
     values ($1, date '2026-01-01', $2)`,
    [emetteur, operateur],
  );
  const membres: string[] = [];
  for (let i = 0; i < collaborateurs; i++) {
    const u = randomUUID();
    await personnesDEssai(db, u);
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
      [tenant, u],
    );
    membres.push(u);
  }
  return { tenant, licence, principal, collaborateurs: membres };
}

async function sous<T>(db: pg.PoolClient, qui: string, corps: () => Promise<T>): Promise<T> {
  await db.query("savepoint sous_role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
  try {
    const r = await corps();
    await db.query("reset role");
    await db.query("release savepoint sous_role");
    return r;
  } catch (erreur) {
    await db.query("rollback to savepoint sous_role");
    await db.query("reset role");
    throw erreur;
  }
}

interface Devis {
  ht: number;
  places: number;
  timbre: number;
}
const devis = async (db: pg.PoolClient, licence: string) =>
  (
    await db.query<{ d: Devis }>(
      "select facturation.devis_de_periode($1, 'renouvellement', current_date) as d",
      [licence],
    )
  ).rows[0]!.d;

const argent = async (db: pg.PoolClient, licence: string) =>
  (
    await db.query<{ factures: number; paiements: number; periodes: number }>(
      `select (select count(*)::int from facturation.factures where licence_id = $1) as factures,
              (select count(*)::int from facturation.paiements_en_ligne where licence_id = $1) as paiements,
              (select count(*)::int from facturation.forfait_historique where licence_id = $1) as periodes`,
      [licence],
    )
  ).rows[0]!;

describe("libérer une place ne rembourse rien", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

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

  it("la place est libérée, le renouvellement perd le siège en plus, et rien n'est remboursé", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, 3);
      const grille = (
        await db.query<{ offre: string; siege: string; inclus: number }>(
          `select (ref.offre_a('team', current_date)).prix_mensuel_ht::text as offre,
                  (ref.offre_a('team', current_date)).prix_siege_sup::text as siege,
                  (ref.offre_a('team', current_date)).sieges_inclus as inclus`,
        )
      ).rows[0]!;
      const prix = (places: number) =>
        Number(grille.offre) + Number(grille.siege) * Math.max(0, places - grille.inclus);
      assert.ok(Number(grille.siege) > 0 && d.collaborateurs.length > grille.inclus);

      const avant = await devis(db, d.licence);
      assert.equal(avant.places, 3);
      assert.equal(avant.ht, prix(3), "trois places occupées : le siège en plus est dans le prix");
      const argentAvant = await argent(db, d.licence);

      const r = await sous(db, d.principal, async () =>
        db.query<{ r: { libere: boolean } }>(
          "select public.siege_reprendre_sa_place($1, $2) as r",
          [d.tenant, d.collaborateurs[2]],
        ),
      );
      assert.equal(r.rows[0]!.r.libere, true);

      const apres = await devis(db, d.licence);
      assert.equal(apres.places, 2, "la place est libérée au prochain calcul");
      assert.equal(apres.ht, prix(2), "le renouvellement ne porte plus le siège en plus");
      assert.ok(apres.ht < avant.ht);
      assert.equal(apres.timbre, avant.timbre, "le timbre ne bouge pas");

      assert.deepEqual(await argent(db, d.licence), argentAvant, "aucun remboursement ni écriture");
      const audit = await db.query<{ n: number }>(
        `select count(*)::int as n from audit.event_log
          where tenant_id = $1 and action = 'siege.libere' and object_id = $2`,
        [d.tenant, d.collaborateurs[2]],
      );
      assert.equal(audit.rows[0]!.n, 1, "l'audit garde le siège libéré");
    });
  });

  it("un collaborateur ne retire personne, et le propriétaire principal ne se retire pas lui-même", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, 2);
      await assert.rejects(
        sous(db, d.collaborateurs[0]!, () =>
          db.query("select public.siege_reprendre_sa_place($1, $2)", [
            d.tenant,
            d.collaborateurs[1],
          ]),
        ),
        /refus\.reserve\.proprietaire/,
      );
      await assert.rejects(
        sous(db, d.principal, () =>
          db.query("select public.siege_reprendre_sa_place($1, $2)", [d.tenant, d.principal]),
        ),
        /refus\.place\.proprietaire/,
      );
      assert.equal((await devis(db, d.licence)).places, 2, "personne n'a été retiré");
    });
  });
});
