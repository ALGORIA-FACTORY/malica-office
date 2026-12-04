/**
 * Une société archivée libère sa place (décision du CEO, ligne SOC-05).
 *
 *   - une société archivée ne compte plus dans les sociétés de la licence (donc dans le prix du devis)
 *     ni dans les places occupées (sièges, invitations en attente, places de comptable) ;
 *   - la place est libérée tout de suite pour le plafond, le prix l'ignore à la PROCHAINE période :
 *     l'archivage n'écrit ni facture, ni avoir, ni période, ni paiement (R4 : aucun remboursement) ;
 *   - la société reste rattachée à sa licence (R7 : rien ne s'efface) : rétablie par la porte de la
 *     plateforme (`plateforme_organisation_reactiver`), elle recompte ;
 *   - le rétablissement est le miroir de l'archivage : plateforme seule, motif obligatoire, une
 *     société seulement, journalisé, idempotent, sans fuite d'une société à l'autre, et il ne dépasse
 *     jamais les plafonds de l'offre (sociétés, sièges) ni ne reprend un matricule déjà repris ;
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

/**
 * Une licence Premium à la grille du 17 octobre, avec `n` sociétés que son titulaire dirige. Une
 * seconde licence du même monde (`voisine`) partage l'opérateur et l'émetteur de la première.
 */
async function decor(db: pg.PoolClient, n: number, voisine?: Decor): Promise<Decor> {
  const titulaire = randomUUID();
  const operateur = voisine?.operateur ?? randomUUID();
  await personnesDEssai(db, titulaire, ...(voisine ? [] : [operateur]));
  if (!voisine) {
    await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
    const emetteur = await societe(db, "ALGORIA Factory d'essai");
    await db.query(
      `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
       values ($1, date '2026-01-01', $2)`,
      [emetteur, operateur],
    );
  }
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

const retablir = (db: pg.PoolClient, d: Decor, tenant: string, motif = "erreur d'archivage") =>
  sous(db, d.operateur, () =>
    db.query<{ r: { organisation_id: string; reactivee_le: string | null; deja_active: boolean } }>(
      "select public.plateforme_organisation_reactiver($1, $2) as r",
      [tenant, motif],
    ),
  );

/** L'état d'une société : archivée ou non, et ce que le journal en dit. */
const etat = async (db: pg.PoolClient, tenant: string) =>
  (
    await db.query<{ archivee: boolean; motif: string | null; reactivations: number }>(
      `select o.archived_at is not null as archivee, o.archived_reason as motif,
              (select count(*)::int from audit.event_log a
                where a.object_id = o.id and a.action = 'organisation.reactivee') as reactivations
         from identity.organizations o where o.id = $1`,
      [tenant],
    )
  ).rows[0]!;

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
      const argentAvant = await argent(db, d.licence);
      const r = (await retablir(db, d, derniere, "archivée par erreur")).rows[0]!.r;
      assert.equal(r.organisation_id, derniere);
      assert.equal(r.deja_active, false);
      assert.ok(r.reactivee_le, "le jour du rétablissement est rendu");
      assert.equal((await comptes(db, d.licence)).organisations, g.incluses + 1);
      assert.equal((await devis(db, d.licence)).societes, g.incluses + 1);
      assert.deepEqual(await etat(db, derniere), {
        archivee: false,
        motif: null,
        reactivations: 1,
      });
      assert.deepEqual(
        await argent(db, d.licence),
        argentAvant,
        "sans période payée, rien n'est dû : le rétablissement n'écrit ni facture ni paiement",
      );
      const journal = await db.query<{ payload: { motif: string; nom: string } }>(
        `select payload from audit.event_log
          where object_id = $1 and action = 'organisation.reactivee'`,
        [derniere],
      );
      assert.equal(journal.rows[0]!.payload.motif, "archivée par erreur");
      assert.equal(journal.rows[0]!.payload.nom, `Société ${g.incluses + 1}`);
    });
  });

  it("le rétablissement est idempotent : une société qui n'est pas archivée ne change pas et ne se journalise pas", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const d = await decor(db, g.incluses + 1);
      const derniere = d.societes[d.societes.length - 1]!;
      const argentAvant = await argent(db, d.licence);
      // Jamais archivée : rien à faire.
      const a = (await retablir(db, d, derniere)).rows[0]!.r;
      assert.deepEqual([a.deja_active, a.reactivee_le], [true, null]);
      assert.deepEqual(await etat(db, derniere), {
        archivee: false,
        motif: null,
        reactivations: 0,
      });
      // Archivée, rétablie, rétablie encore : un seul rétablissement au journal.
      await archiver(db, d, derniere);
      assert.equal((await retablir(db, d, derniere)).rows[0]!.r.deja_active, false);
      assert.equal((await retablir(db, d, derniere)).rows[0]!.r.deja_active, true);
      assert.equal((await etat(db, derniere)).reactivations, 1);
      assert.equal((await comptes(db, d.licence)).organisations, g.incluses + 1);
      assert.deepEqual(await argent(db, d.licence), argentAvant);
    });
  });

  it("le rétablissement est réservé à la plateforme, motivé, et ne touche qu'une société", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const d = await decor(db, g.incluses + 2);
      const [a, b] = [d.societes[g.incluses]!, d.societes[g.incluses + 1]!];
      await archiver(db, d, a);
      await archiver(db, d, b);

      // Le titulaire de la licence, dirigeant de la société archivée, n'est pas la plateforme.
      await assert.rejects(
        sous(db, d.titulaire, () =>
          db.query("select public.plateforme_organisation_reactiver($1, 'je reviens')", [a]),
        ),
        /refus\.reserve\.plateforme/,
      );
      for (const motif of ["", "   "]) {
        await assert.rejects(retablir(db, d, a, motif), /refus\.reactivation\.motif_requis/);
      }
      await assert.rejects(
        retablir(db, d, "00000000-0000-0000-0000-000000000000"),
        /refus\.introuvable\.organisation/,
      );
      const cabinet = (
        await db.query<{ id: string }>(
          `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id)
           values ('cabinet', 'Cabinet d''essai', 'TN', 'TND', $1) returning id`,
          [matriculeDEssai()],
        )
      ).rows[0]!.id;
      await assert.rejects(retablir(db, d, cabinet), /refus\.organisation\.pas_une_societe/);
      assert.equal((await etat(db, a)).archivee, true, "les refus n'ont rien rétabli");

      // Un seul rétablissement : la voisine, archivée aussi, le reste.
      await retablir(db, d, a);
      assert.equal((await etat(db, a)).archivee, false);
      assert.equal((await etat(db, b)).archivee, true, "aucune fuite d'une société à l'autre");
      assert.equal((await comptes(db, d.licence)).organisations, g.incluses + 1);
    });
  });

  it("une société d'une autre licence ne bouge pas, et ne se compte pas ailleurs", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const d = await decor(db, g.incluses + 1);
      const autre = await decor(db, g.incluses + 1, d);
      const [x, y] = [d.societes[g.incluses]!, autre.societes[g.incluses]!];
      await archiver(db, d, x);
      await archiver(db, autre, y);

      await retablir(db, d, x);

      assert.equal((await comptes(db, d.licence)).organisations, g.incluses + 1);
      assert.equal((await comptes(db, autre.licence)).organisations, g.incluses, "l'autre licence");
      assert.equal((await etat(db, y)).archivee, true);
    });
  });

  it("le matricule repris entre-temps refuse le rétablissement, nommément", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const d = await decor(db, g.incluses + 1);
      const derniere = d.societes[d.societes.length - 1]!;
      await archiver(db, d, derniere);
      const matricule = (
        await db.query<{ legal_id: string }>(
          "select legal_id from identity.organizations where id = $1",
          [derniere],
        )
      ).rows[0]!.legal_id;
      // Une autre société, vivante, porte le matricule : un doublon d'avant la règle du
      // 3 décembre 2026 (F-04), qu'aucune création ne produit plus. Il naît archivé, puis
      // revit, comme les doublons que les bases anciennes portent encore.
      const { rows: doublon } = await db.query<{ id: string }>(
        `insert into identity.organizations
           (kind, name, jurisdiction, currency, legal_id, archived_at)
         values ('pme', 'Reprise', 'TN', 'TND', $1, now()) returning id`,
        [matricule],
      );
      await db.query("update identity.organizations set archived_at = null where id = $1", [
        doublon[0]!.id,
      ]);
      await db.query("savepoint matricule");
      await assert.rejects(retablir(db, d, derniere), /refus\.societe\.matricule_existant/);
      await db.query("rollback to savepoint matricule");
      assert.equal((await etat(db, derniere)).archivee, true);
    });
  });

  it("le rétablissement ne dépasse pas les sociétés que l'offre porte", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const { max } = (
        await db.query<{ max: number }>(
          "select (ref.offre_a('premium', $1::date)).organisations_max as max",
          [GRILLE],
        )
      ).rows[0]!;
      const d = await decor(db, max);
      const archivee = d.societes[max - 1]!;
      await archiver(db, d, archivee);
      // La place libérée est reprise par une société qui arrive : l'offre est de nouveau pleine.
      const reprise = await societe(db, "Reprise de la place");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [reprise, d.titulaire],
      );
      await db.query(
        "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
        [d.licence, reprise],
      );
      assert.equal((await comptes(db, d.licence)).organisations, max);
      assert.ok(g.incluses < max);

      await db.query("savepoint plein");
      await assert.rejects(retablir(db, d, archivee), /refus\.licence\.organisation_de_plus/);
      await db.query("rollback to savepoint plein");

      assert.equal((await etat(db, archivee)).archivee, true);
      assert.equal((await comptes(db, d.licence)).organisations, max);
    });
  });

  it("le rétablissement ne dépasse pas les sièges que l'offre porte", async () => {
    await aBlanc(async (db) => {
      const g = await grille(db);
      const d = await decor(db, g.incluses);
      const [vivante, archivee] = [d.societes[0]!, d.societes[d.societes.length - 1]!];
      for (let i = 0; i < g.sieges_max; i++) await personne(db, archivee, "collaborateur");
      await archiver(db, d, archivee);
      // Les sièges libérés sont repris par la société vivante.
      await personne(db, vivante, "collaborateur");
      assert.equal(await occupees(db, d.licence), 1);

      await db.query("savepoint plein");
      await assert.rejects(retablir(db, d, archivee), /refus\.place\.offre_pleine/);
      await db.query("rollback to savepoint plein");

      assert.equal((await etat(db, archivee)).archivee, true);
      assert.equal(await occupees(db, d.licence), 1, "rien n'a été rétabli à moitié");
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
                 encode(extensions.gen_random_bytes(16), 'hex'), now() + interval '7 days')`,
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
