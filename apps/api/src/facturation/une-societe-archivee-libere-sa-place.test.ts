/**
 * Une société archivée libère sa place (décision du CEO, ligne SOC-05).
 *
 *   - une société archivée ne compte plus dans les sociétés de la licence (donc dans le prix du devis)
 *     ni dans les places occupées (sièges, invitations en attente, places de comptable) ;
 *   - la place est libérée tout de suite pour le plafond, le prix l'ignore à la PROCHAINE période :
 *     l'archivage n'écrit ni facture, ni avoir, ni période, ni paiement (R4 : aucun remboursement) ;
 *   - la société reste rattachée à sa licence (R7 : rien ne s'efface) : rétablie, elle recompte ;
 *   - une personne qui siège aussi dans une société vivante de la licence ne compte qu'une fois.
 *
 * Le jeu du prix sur plusieurs périodes (archivée avant le début, pendant une période déjà facturée,
 * rétablie, aux cinq dates simulées) est éprouvé par l'oracle de la facturation
 * (`les-invariants-de-facturation/`). Ici : la lecture directe des comptes.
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

/** La grille du 17 octobre : le Premium y a un plafond de sièges (20), le plus bas du référentiel. */
const GRILLE = "2026-10-17";

interface Decor {
  licence: string;
  titulaire: string;
  operateur: string;
  societes: string[];
}

async function societe(db: pg.PoolClient, nom: string): Promise<string> {
  return (
    await db.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
       values ('pme', $1, 'TN', 'TND', $2, $3) returning id`,
      [nom, matriculeDEssai(), ADRESSE_D_ESSAI],
    )
  ).rows[0]!.id;
}

async function personne(db: pg.PoolClient, tenant: string, role: string): Promise<string> {
  const u = randomUUID();
  await personnesDEssai(db, u);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)",
    [tenant, u, role],
  );
  return u;
}

/** Une licence Premium à la grille du 17 octobre, avec `n` sociétés que son titulaire dirige. */
async function decor(db: pg.PoolClient, n: number): Promise<Decor> {
  const titulaire = randomUUID();
  const operateur = randomUUID();
  await personnesDEssai(db, titulaire, operateur);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  const emetteur = await societe(db, "ALGORIA Factory d'essai");
  await db.query(
    `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
     values ($1, date '2026-01-01', $2)`,
    [emetteur, operateur],
  );
  const premiere = await societe(db, "Société 1");
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [premiere, titulaire],
  );
  const licence = (
    await db.query<{ id: string }>(
      `insert into facturation.licences (titulaire, offre_code, offre_depuis)
       values ($1, 'premium', $2) returning id`,
      [titulaire, GRILLE],
    )
  ).rows[0]!.id;
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [licence, premiere],
  );
  const societes = [premiere];
  for (let i = 2; i <= n; i++) {
    const t = await societe(db, `Société ${i}`);
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
      [t, titulaire],
    );
    await db.query(
      "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
      [licence, t],
    );
    societes.push(t);
  }
  return { licence, titulaire, operateur, societes };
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

const archiver = (db: pg.PoolClient, d: Decor, tenant: string) =>
  sous(db, d.operateur, () =>
    db.query("select public.plateforme_organisation_archiver($1, 'société en double')", [tenant]),
  );

const retablir = (db: pg.PoolClient, tenant: string) =>
  db.query(
    "update identity.organizations set archived_at = null, archived_reason = null where id = $1",
    [tenant],
  );

interface Comptes {
  organisations: number;
  sieges: number;
}
const comptes = async (db: pg.PoolClient, licence: string): Promise<Comptes> =>
  (
    await db.query<Comptes>(
      `select organisations, sieges_occupes as sieges
         from facturation.places_v where licence_id = $1`,
      [licence],
    )
  ).rows[0]!;

const droits = async (db: pg.PoolClient, licence: string) =>
  (
    await db.query<{ organisations: number; sieges_occupes: number; prix: string }>(
      `select organisations, sieges_occupes, prix_mensuel_ht::text as prix
         from facturation.droits_v where licence_id = $1`,
      [licence],
    )
  ).rows[0]!;

const devis = async (db: pg.PoolClient, licence: string) =>
  (
    await db.query<{ d: { societes: number; places: number; ht: number; prix_cycle_ht: number } }>(
      "select facturation.devis_de_periode($1, 'renouvellement', plateforme.jour_de_la_plateforme()) as d",
      [licence],
    )
  ).rows[0]!.d;

const argent = async (db: pg.PoolClient, licence: string) =>
  (
    await db.query<{ factures: number; paiements: number; periodes: number; audit: number }>(
      `select (select count(*)::int from facturation.factures where licence_id = $1) as factures,
              (select count(*)::int from facturation.paiements_en_ligne where licence_id = $1) as paiements,
              (select count(*)::int from facturation.periodes_payees where licence_id = $1) as periodes,
              (select count(*)::int from facturation.forfait_historique where licence_id = $1) as audit`,
      [licence],
    )
  ).rows[0]!;

const grille = async (db: pg.PoolClient, le: string = GRILLE) =>
  (
    await db.query<{
      base: string;
      societe: string;
      siege: string;
      incluses: number;
      sieges_inclus: number;
      sieges_max: number;
    }>(
      `select (o).prix_mensuel_ht::text as base, (o).prix_organisation_sup::text as societe,
              (o).prix_siege_sup::text as siege, (o).organisations_incluses as incluses,
              (o).sieges_inclus as sieges_inclus, (o).sieges_max as sieges_max
         from (select ref.offre_a('premium', $1::date) as o) x`,
      [le],
    )
  ).rows[0]!;

describe("une société archivée libère sa place", { skip: !ADMIN }, () => {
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

  it("elle sort du compte des sociétés et du prix du prochain devis, sans rien écrire ni rembourser", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const d = await decor(db, g.incluses + 2);
      // Le prix affiché lit la grille de la souscription ; le devis lit celle du jour de la période.
      const [prix, prixDuJour] = [g, await grille(db, await jour(db))].map(
        (x) => (n: number) => Number(x.base) + Number(x.societe) * Math.max(0, n - x.incluses),
      ) as [(n: number) => number, (n: number) => number];
      assert.ok(Number(g.societe) > 0);

      assert.equal((await comptes(db, d.licence)).organisations, g.incluses + 2);
      assert.equal(Number((await droits(db, d.licence)).prix), prix(g.incluses + 2));
      const avant = await devis(db, d.licence);
      assert.equal(avant.societes, g.incluses + 2);
      assert.equal(avant.prix_cycle_ht, prixDuJour(g.incluses + 2));
      const argentAvant = await argent(db, d.licence);

      await archiver(db, d, d.societes[d.societes.length - 1]!);

      assert.equal((await comptes(db, d.licence)).organisations, g.incluses + 1);
      assert.equal((await droits(db, d.licence)).organisations, g.incluses + 1);
      assert.equal(Number((await droits(db, d.licence)).prix), prix(g.incluses + 1));
      const apres = await devis(db, d.licence);
      assert.equal(apres.societes, g.incluses + 1, "le prochain devis ne la compte plus");
      assert.equal(apres.prix_cycle_ht, prixDuJour(g.incluses + 1));
      assert.ok(apres.prix_cycle_ht < avant.prix_cycle_ht);

      assert.deepEqual(await argent(db, d.licence), argentAvant, "aucune écriture, aucun avoir");
      const lien = await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.licence_organisations where licence_id = $1",
        [d.licence],
      );
      assert.equal(lien.rows[0]!.n, g.incluses + 2, "elle reste rattachée : rien ne s'efface (R7)");
    });
  });

  it("rétablie, elle recompte", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const d = await decor(db, g.incluses + 1);
      const derniere = d.societes[d.societes.length - 1]!;
      await archiver(db, d, derniere);
      assert.equal((await comptes(db, d.licence)).organisations, g.incluses);
      await retablir(db, derniere);
      assert.equal((await comptes(db, d.licence)).organisations, g.incluses + 1);
      assert.equal((await devis(db, d.licence)).societes, g.incluses + 1);
    });
  });

  it("ses sièges, ses invitations et ses places de comptable se libèrent ; une personne présente ailleurs compte une fois", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const d = await decor(db, g.incluses + 1);
      const [vivante, archivee] = [d.societes[0]!, d.societes[d.societes.length - 1]!];
      // Deux personnes propres à la société qui part, une troisième qui siège dans les deux.
      await personne(db, archivee, "collaborateur");
      await personne(db, archivee, "assistant");
      const partagee = await personne(db, archivee, "collaborateur");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [vivante, partagee],
      );
      const comptable = await personne(db, archivee, "comptable");
      await db.query(
        `insert into identity.invitations (tenant_id, email, role, invited_by, token_hash, expires_at)
         values ($1, 'invite-' || gen_random_uuid() || '@essai.local', 'collaborateur', $2,
                 encode(gen_random_bytes(16), 'hex'), now() + interval '7 days')`,
        [archivee, d.titulaire],
      );
      assert.ok(comptable);
      const lire = async () =>
        (
          await db.query<{ occupees: number; engagees: number; comptable: number }>(
            `select facturation.places_occupees($1) as occupees,
                    facturation.places_engagees($1) as engagees,
                    facturation.places_comptable_engagees($1) as comptable`,
            [d.licence],
          )
        ).rows[0]!;
      assert.deepEqual(await lire(), { occupees: 3, engagees: 4, comptable: 1 });
      assert.equal((await comptes(db, d.licence)).sieges, 3);

      await archiver(db, d, archivee);

      assert.deepEqual(
        await lire(),
        { occupees: 1, engagees: 1, comptable: 0 },
        "seule la personne de la société vivante garde sa place, une fois",
      );
      assert.equal((await comptes(db, d.licence)).sieges, 1);
      assert.equal((await droits(db, d.licence)).sieges_occupes, 1);
      assert.equal((await devis(db, d.licence)).places, 1);
    });
  });

  it("la place est libérée tout de suite pour le plafond de sièges", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      assert.ok(g.sieges_max > 0, "la grille du 17 octobre plafonne les sièges du Premium");
      const d = await decor(db, g.incluses);
      const [vivante, archivee] = [d.societes[0]!, d.societes[d.societes.length - 1]!];
      for (let i = 0; i < g.sieges_max; i++) await personne(db, archivee, "collaborateur");
      assert.equal(await occupees(db, d.licence), g.sieges_max);
      await db.query("savepoint plein");
      await assert.rejects(personne(db, vivante, "collaborateur"), /refus\.place\.offre_pleine/);
      await db.query("rollback to savepoint plein");

      await archiver(db, d, archivee);

      assert.equal(await occupees(db, d.licence), 0);
      await personne(db, vivante, "collaborateur");
      assert.equal(await occupees(db, d.licence), 1, "la place libérée est reprise");
    });
  });
});

async function jour(db: pg.PoolClient): Promise<string> {
  return (await db.query<{ j: string }>("select plateforme.jour_de_la_plateforme()::text as j"))
    .rows[0]!.j;
}

async function occupees(db: pg.PoolClient, licence: string): Promise<number> {
  return (await db.query<{ n: number }>("select facturation.places_occupees($1) as n", [licence]))
    .rows[0]!.n;
}
