/**
 * Les recharges de lectures (décidées le 19 octobre 2026).
 *
 * Quatre paliers, jamais sur le Basic, douze mois de validité, gelées si l'offre
 * courante n'en admet pas ; on prend d'abord le forfait du mois, puis la
 * recharge qui expire la première ; l'automatique achète sous un plafond
 * mensuel ; la facture du mois les porte, sous un seul timbre. Seul le
 * propriétaire principal achète et règle.
 *
 * Les quantités ne sont pas écrites ici : elles se lisent dans la grille.
 * Tout se passe dans une transaction annulée.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { unAvoir } from "./decor-d-un-avoir.ts";
import { constaterLArgent, payerEnLigne, uneOrganisation } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Societe {
  tenant: string;
  licence: string;
  principal: string;
  collaborateur: string;
}

/** Le palier de 5 DT, et le forfait du Solo, tels que la grille les donne. */
let PALIER = { code: "", lectures: 0, prix: 0 };
let SOLO = 0;

async function societe(db: pg.PoolClient, offre: "basic" | "solo" | "team"): Promise<Societe> {
  const principal = randomUUID();
  // Matricule et adresse : la base refuse de payer sans eux, et la recharge se paie d'avance.
  const tenant = await uneOrganisation(db, "pme", "Recharge d'essai");
  await personnesDEssai(db, principal);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, principal],
  );
  await personnesDEssai(db, principal);
  await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
    principal,
    "Wissem Barouni",
  ]);
  const l = await db.query<{ id: string }>(
    `insert into facturation.licences (titulaire, offre_code, offre_depuis)
     values ($1, $2, current_date) returning id`,
    [principal, offre],
  );
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [l.rows[0]!.id, tenant],
  );
  let collaborateur = "";
  if (offre === "team") {
    collaborateur = randomUUID();
    await personnesDEssai(db, collaborateur);
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
      [tenant, collaborateur],
    );
  }
  return { tenant, licence: l.rows[0]!.id, principal, collaborateur };
}

async function piece(db: pg.PoolClient, s: Societe, cle: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into capture.pieces (tenant_id, vis, source, storage_path, idempotency_key, created_by)
     values ($1, 'entite', 'photo', $2, $2, $3) returning id`,
    [s.tenant, `${cle}-${randomUUID()}`, s.principal],
  );
  return rows[0]!.id;
}

/** Remplit le forfait du mois : `n` lectures déjà comptées sur lui. */
async function remplir(db: pg.PoolClient, s: Societe, n: number): Promise<void> {
  await db.query(
    `with neuves as (
       insert into capture.pieces (tenant_id, vis, source, storage_path, idempotency_key, created_by)
       select $1, 'entite', 'photo', 'r/' || i || '/' || $3, 'r-' || i || '-' || $3, $2
         from generate_series(1, $4::int) as i
       returning id)
     insert into facturation.lectures (tenant_id, licence_id, piece_id, periode, consommee_par)
     select $1, $5, id, date_trunc('month', current_date)::date, $2 from neuves`,
    [s.tenant, s.principal, randomUUID(), n, s.licence],
  );
}

async function sous<T>(db: pg.PoolClient, identite: string, corps: () => Promise<T>): Promise<T> {
  await db.query("savepoint sous_role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [identite]);
  // Ce test joue le serveur : la marque d'origine que les déclencheurs exigent.
  await db.query("select set_config('malica.origine', 'serveur', true)");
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

const verdict = (db: pg.PoolClient, qui: string, p: string) =>
  sous(db, qui, async () => {
    const { rows } = await db.query<{ v: Record<string, unknown> }>(
      "select public.lecture_autorisee($1) as v",
      [p],
    );
    return rows[0]!.v;
  });

const consommer = (db: pg.PoolClient, qui: string, p: string) =>
  sous(db, qui, () => db.query("select public.lecture_consommer($1)", [p]));

/** Un émetteur désigné : sans lui, aucun paiement ne s'ouvre. */
async function emetteur(db: pg.PoolClient): Promise<void> {
  const operateur = randomUUID();
  await personnesDEssai(db, operateur);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  const org = await uneOrganisation(db, "pme", "Emetteur d'essai");
  await db.query(
    `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
     values ($1, date '2026-01-01', $2) on conflict (valide_des) do nothing`,
    [org, operateur],
  );
}

/**
 * Le principal achète une recharge et la paie d'avance (décision du 25 novembre 2026 : elle
 * ne sert qu'une fois payée). `payer: false` : achetée, pas encore payée.
 */
async function acheter(
  db: pg.PoolClient,
  s: Societe,
  code = PALIER.code,
  { payer = true }: { payer?: boolean } = {},
): Promise<Record<string, unknown>> {
  await emetteur(db);
  const r = await sous(db, s.principal, async () => {
    const { rows } = await db.query<{ r: Record<string, unknown> }>(
      "select public.recharge_acheter($1, $2) as r",
      [code, s.tenant],
    );
    return rows[0]!.r;
  });
  if (!payer) return r;
  const p = await sous(db, s.principal, async () => {
    const { rows } = await db.query<{ p: { paiement_id: string } }>(
      "select public.paiement_recharge_preparer($1) as p",
      [r["recharge_id"]],
    );
    return rows[0]!.p;
  });
  await payerEnLigne(db, s.principal, p.paiement_id);
  const { rows } = await db.query<{ r: Record<string, unknown> }>(
    "select to_jsonb(v) as r from facturation.recharges_v v where v.recharge_id = $1",
    [r["recharge_id"]],
  );
  return rows[0]!.r;
}

const code = (attendu: string) => (e: { code?: string }) => e.code === attendu;

describe("les recharges de lectures", { skip: !ADMIN }, () => {
  before(async () => {
    const p = await pool!.query<{ code: string; lectures: number; prix: string }>(
      `select code, lectures, prix_ht as prix from ref.recharges
        where effective_from <= current_date order by rang, effective_from desc limit 1`,
    );
    PALIER = {
      code: p.rows[0]!.code,
      lectures: p.rows[0]!.lectures,
      prix: Number(p.rows[0]!.prix),
    };
    const s = await pool!.query<{ n: number }>(
      "select lectures_par_organisation as n from ref.offre_a('solo', current_date)",
    );
    SOLO = Number(s.rows[0]!.n);
    assert.ok(PALIER.lectures > 1 && SOLO > 1);
  });

  after(async () => {
    await pool?.end();
  });

  async function dansUneTransaction(corps: (db: pg.PoolClient) => Promise<void>): Promise<void> {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      await corps(db);
    } finally {
      await db.query("rollback");
      db.release();
    }
  }

  it("le Basic n'achète pas de recharge ; le Solo, si, et elle n'expire pas", async () => {
    await dansUneTransaction(async (db) => {
      const basic = await societe(db, "basic");
      await assert.rejects(acheter(db, basic), /refus\.recharge\.offre_sans_recharge$/);

      const solo = await societe(db, "solo");
      const r = await acheter(db, solo);
      assert.equal(r["restantes"], PALIER.lectures);
      assert.equal(r["utilisable"], true);
      assert.equal(r["origine"], "achat");
      // Depuis le 20 octobre 2026 : cumulables et sans expiration (le palier
      // en vigueur n'a plus de validité, `ref.recharges.validite_mois` nul).
      const e = await db.query<{ ok: boolean }>(
        `select expire_le = 'infinity'::date as ok from facturation.recharges where id = $1`,
        [r["recharge_id"]],
      );
      assert.equal(e.rows[0]!.ok, true);
      // Une recharge achetée sous l'ancienne règle, échéance passée, reste valable.
      const ancienne = await db.query<{ id: string }>(
        `insert into facturation.recharges
           (licence_id, recharge_code, lectures, prix_ht, achetee_le, expire_le, origine, achetee_par)
         values ($1, $2, 5, 0, current_date - 400, current_date - 35, 'plateforme', $3)
         returning id`,
        [solo.licence, PALIER.code, solo.principal],
      );
      const v = await db.query<{ utilisable: boolean; expiree: boolean }>(
        "select utilisable, expiree from facturation.recharges_v where recharge_id = $1",
        [ancienne.rows[0]!.id],
      );
      assert.deepEqual(v.rows[0], { utilisable: true, expiree: false });
    });
  });

  it("créditée en entier, une recharge n'a plus de lectures à donner ; un avoir partiel les lui laisse", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "solo");
      const r = await acheter(db, s);
      await remplir(db, s, SOLO);
      await consommer(db, s.principal, await piece(db, s, "avant-l-avoir"));
      const operateur = randomUUID();
      await personnesDEssai(db, operateur);
      await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
      const { rows: f } = await db.query<{ id: string }>(
        "select facture_id as id from facturation.facture_recharges where recharge_id = $1",
        [r["recharge_id"]],
      );
      const facture = f[0]!.id;

      await unAvoir(db, operateur, facture, "Un geste après coup", 1, { suite: null });
      const p = await piece(db, s, "apres-l-avoir");
      assert.deepEqual(
        [
          (await verdict(db, s.principal, p))["motif"],
          (await verdict(db, s.principal, p))["recharge"],
        ],
        ["sur_recharge", PALIER.lectures - 1],
        "un avoir partiel ne retire rien",
      );

      await unAvoir(db, operateur, facture, "Recharge achetée par erreur", null, { suite: null });
      const v = await verdict(db, s.principal, p);
      assert.deepEqual([v["autorisee"], v["motif"], v["gelees"]], [false, "plafond_atteint", 0]);
      await assert.rejects(consommer(db, s.principal, p), /plafond_atteint/);
      const { rows: vue } = await db.query(
        "select payee, annulee, utilisable, restantes from facturation.recharges_v where recharge_id = $1",
        [r["recharge_id"]],
      );
      assert.deepEqual(vue[0], {
        payee: true,
        annulee: true,
        utilisable: false,
        restantes: PALIER.lectures - 1,
      });
      assert.deepEqual(
        await sous(db, s.principal, () => facturation.mesRecharges(db, s.tenant)),
        [],
        "elle n'est plus dans la liste du client",
      );

      // Une recharge neuve sert, elle, tout entière.
      await acheter(db, s);
      assert.equal((await verdict(db, s.principal, p))["recharge"], PALIER.lectures);
    });
  });

  it("une recharge sans échéance sort de l'API avec `expire_le` nul, jamais « infinity »", async () => {
    // Staging, 29 octobre 2026 : l'écran des réglages est tombé sur
    // `expire_le: "infinity"` (« Invalid time value »). La base garde
    // « infinity » pour trier et comparer ; ce qui sort dit « pas d'échéance ».
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "solo");
      const achat = await acheter(db, s);
      assert.equal(achat["expire_le"], null, "l'achat rend une recharge sans échéance");

      const miennes = await sous(db, s.principal, () => facturation.mesRecharges(db, s.tenant));
      assert.equal(miennes.length, 1);
      assert.equal(miennes[0]!["expire_le"], null);
      assert.equal(miennes[0]!["recharge_id"], achat["recharge_id"]);
    });
  });

  it("seul le propriétaire principal achète et règle l'automatique", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "team");
      const proprietaire = randomUUID();
      await personnesDEssai(db, proprietaire);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [s.tenant, proprietaire],
      );
      for (const qui of [proprietaire, s.collaborateur, randomUUID()]) {
        await assert.rejects(
          sous(db, qui, () =>
            db.query("select public.recharge_acheter($1, $2)", [PALIER.code, s.tenant]),
          ),
          code("42501"),
        );
        await assert.rejects(
          sous(db, qui, () =>
            db.query("select public.recharge_automatique_regler(true, $1, 50, $2)", [
              PALIER.code,
              s.tenant,
            ]),
          ),
          code("42501"),
        );
      }
      const { rows } = await db.query("select 1 from facturation.recharges where licence_id = $1", [
        s.licence,
      ]);
      assert.equal(rows.length, 0);
    });
  });

  it("le forfait d'abord, la recharge ensuite, et la lecture dit sur quoi elle a été prise", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "solo");
      const r = await acheter(db, s);

      const avant = await piece(db, s, "dans-le-forfait");
      await consommer(db, s.principal, avant);
      const l1 = await db.query<{ recharge_id: string | null }>(
        "select recharge_id from facturation.lectures where piece_id = $1",
        [avant],
      );
      assert.equal(l1.rows[0]!.recharge_id, null, "sous le forfait, la recharge ne bouge pas");

      await remplir(db, s, SOLO - 1);
      const p = await piece(db, s, "sur-recharge");
      const v = await verdict(db, s.principal, p);
      assert.equal(v["autorisee"], true);
      assert.equal(v["motif"], "sur_recharge");
      assert.equal(v["recharge"], PALIER.lectures);

      await consommer(db, s.principal, p);
      const l2 = await db.query<{ recharge_id: string | null }>(
        "select recharge_id from facturation.lectures where piece_id = $1",
        [p],
      );
      assert.equal(l2.rows[0]!.recharge_id, r["recharge_id"]);

      const c = await db.query<{ consommees: number; restantes: number }>(
        `select c.lectures_consommees as consommees, rv.restantes
           from facturation.consommation_v c, facturation.recharges_v rv
          where c.licence_id = $1 and rv.recharge_id = $2`,
        [s.licence, r["recharge_id"]],
      );
      assert.equal(
        c.rows[0]!.consommees,
        SOLO,
        "le forfait n'a pas compté la lecture sur recharge",
      );
      assert.equal(c.rows[0]!.restantes, PALIER.lectures - 1);
    });
  });

  it("on prend la recharge qui expire la première", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "solo");
      const recente = await acheter(db, s);
      const ancienne = await db.query<{ id: string }>(
        `insert into facturation.recharges
           (licence_id, recharge_code, lectures, prix_ht, achetee_le, expire_le, origine, achetee_par)
         values ($1, $2, 5, 0, current_date - 300, current_date + 65, 'plateforme', $3)
         returning id`,
        [s.licence, PALIER.code, s.principal],
      );
      await remplir(db, s, SOLO);
      const p = await piece(db, s, "la-premiere-qui-expire");
      await consommer(db, s.principal, p);
      const l = await db.query<{ recharge_id: string }>(
        "select recharge_id from facturation.lectures where piece_id = $1",
        [p],
      );
      assert.equal(l.rows[0]!.recharge_id, ancienne.rows[0]!.id);
      assert.notEqual(l.rows[0]!.recharge_id, recente["recharge_id"]);
    });
  });

  it("sur une offre qui n'en admet pas, la recharge dort : elle ne se lit pas, elle reste", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "basic");
      await db.query(
        `insert into facturation.recharges
           (licence_id, recharge_code, lectures, prix_ht, achetee_le, expire_le, origine, achetee_par)
         values ($1, $2, $3, $4, current_date - 10, current_date + 355, 'achat', $5)`,
        [s.licence, PALIER.code, PALIER.lectures, PALIER.prix, s.principal],
      );
      const basic = await db.query<{ n: number }>(
        "select lectures_droit as n from facturation.consommation_v where licence_id = $1",
        [s.licence],
      );
      await remplir(db, s, Number(basic.rows[0]!.n));
      const p = await piece(db, s, "gelee");
      const v = await verdict(db, s.principal, p);
      assert.equal(v["autorisee"], false);
      assert.equal(v["motif"], "plafond_atteint");
      assert.equal(v["gelees"], PALIER.lectures, "la recharge gelée est dite, pas perdue");
    });
  });

  it("sans débit automatique, l'automatique ne s'active pas : la PME paie d'avance", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "solo");
      await assert.rejects(
        sous(db, s.principal, () =>
          db.query("select public.recharge_automatique_regler(true, $1, $2, $3)", [
            PALIER.code,
            PALIER.prix,
            s.tenant,
          ]),
        ),
        /refus\.recharge\.automatique_sans_debit$/,
      );
      const lu = await sous(db, s.principal, () => facturation.maRechargeAutomatique(db, s.tenant));
      assert.deepEqual([lu.active, lu.disponible], [false, false]);
    });
  });

  it("deux sociétés, deux licences : chacune lit ses recharges et son réglage", async () => {
    await dansUneTransaction(async (db) => {
      await db.query(
        "update facturation.prestataires_paiement set debit_automatique = true where code = 'flouci'",
      );
      const s = await societe(db, "solo");
      const autre = await uneOrganisation(db, "pme", "Seconde société d'essai");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [autre, s.principal],
      );
      const l = await db.query<{ id: string }>(
        `insert into facturation.licences (titulaire, offre_code, offre_depuis)
         values ($1, 'solo', current_date) returning id`,
        [s.principal],
      );
      await db.query(
        "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
        [l.rows[0]!.id, autre],
      );
      await db.query(
        `insert into facturation.recharges
           (licence_id, recharge_code, lectures, prix_ht, achetee_le, expire_le, origine, achetee_par)
         values ($1, $2, 5, 0, current_date, current_date + 365, 'plateforme', $3)`,
        [s.licence, PALIER.code, s.principal],
      );
      await sous(db, s.principal, () =>
        db.query("select public.recharge_automatique_regler(true, $1, $2, $3)", [
          PALIER.code,
          PALIER.prix,
          s.tenant,
        ]),
      );
      const lire = (tenant: string) =>
        sous(db, s.principal, async () => ({
          recharges: (await facturation.mesRecharges(db, tenant)).length,
          active: (await facturation.maRechargeAutomatique(db, tenant)).active,
        }));
      assert.deepEqual(await lire(s.tenant), { recharges: 1, active: true });
      assert.deepEqual(await lire(autre), { recharges: 0, active: false });
    });
  });

  it("l'automatique achète au plafond du forfait, et s'arrête à son plafond du mois", async () => {
    await dansUneTransaction(async (db) => {
      // Le jour où un prestataire débite sans le client (D4), l'automatique s'ouvre.
      await db.query(
        "update facturation.prestataires_paiement set debit_automatique = true where code = 'flouci'",
      );
      const s = await societe(db, "solo");
      await sous(db, s.principal, () =>
        db.query("select public.recharge_automatique_regler(true, $1, $2, $3)", [
          PALIER.code,
          PALIER.prix,
          s.tenant,
        ]),
      );
      await remplir(db, s, SOLO);

      const p = await piece(db, s, "auto");
      const v = await verdict(db, s.principal, p);
      assert.equal(v["motif"], "recharge_automatique");
      // Le débit lui-même n'est pas branché (D4) : l'épreuve inscrit la recharge que le
      // prélèvement aurait payée, puis vérifie le plafond du mois.
      await db.query("select facturation.recharge_inscrire($1, $2, 'automatique', $3)", [
        s.licence,
        PALIER.code,
        s.principal,
      ]);

      const r = await db.query<{ id: string; origine: string; prix_ht: string }>(
        "select id, origine, prix_ht from facturation.recharges where licence_id = $1",
        [s.licence],
      );
      assert.equal(r.rows.length, 1);
      assert.equal(r.rows[0]!.origine, "automatique");

      // On vide la recharge automatique ; une seconde dépasserait le plafond.
      await db.query(
        `with neuves as (
           insert into capture.pieces (tenant_id, vis, source, storage_path, idempotency_key, created_by)
           select $1, 'entite', 'photo', 'a/' || i || '/' || $3, 'a-' || i || '-' || $3, $2
             from generate_series(1, $4::int) as i
           returning id)
         insert into facturation.lectures
           (tenant_id, licence_id, piece_id, periode, consommee_par, recharge_id)
         select $1, $5, id, date_trunc('month', current_date)::date, $2, $6 from neuves`,
        [s.tenant, s.principal, randomUUID(), PALIER.lectures - 1, s.licence, r.rows[0]!.id],
      );
      const q = await piece(db, s, "au-dela-du-plafond-du-mois");
      const w = await verdict(db, s.principal, q);
      assert.equal(w["autorisee"], false);
      assert.equal(w["motif"], "plafond_atteint");
    });
  });

  it("la recharge payée a sa facture, réglée, sous un seul timbre, et une seule fois", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "solo");
      // R04 : une recharge payée a sa facture au paiement (nature `recharge`) ; aucune facture du mois ne la porte.
      await acheter(db, s, PALIER.code);
      const factures = await db.query<{ id: string; ht: string; timbre: string; somme: string }>(
        `select f.id, f.montant_ht as ht, f.timbre,
                (select sum(montant_ht) from facturation.facture_lignes where facture_id = f.id) as somme
           from facturation.factures f
          where f.licence_id = $1 and f.nature = 'recharge' and f.avoir_de is null`,
        [s.licence],
      );
      assert.equal(factures.rows.length, 1, "une seule facture de recharge");
      const id = factures.rows[0]!.id;
      const lignes = await db.query<{ libelle: string; montant_ht: string }>(
        "select libelle, montant_ht from facturation.facture_lignes where facture_id = $1 order by ordinal",
        [id],
      );
      assert.equal(lignes.rows.length, 1, "la recharge seule");
      assert.match(lignes.rows[0]!.libelle, /^Recharge /);
      assert.equal(Number(lignes.rows[0]!.montant_ht), PALIER.prix);
      assert.equal(
        Number(factures.rows[0]!.ht),
        Number(factures.rows[0]!.somme),
        "le HT est la somme des lignes",
      );
      assert.ok(Number(factures.rows[0]!.timbre) > 0, "un timbre, un seul : celui de la facture");
      const reste = await db.query<{ reste_du: string }>(
        "select reste_du::text from facturation.encours_v where facture_id = $1",
        [id],
      );
      assert.ok(
        reste.rows.length === 0 || Number(reste.rows[0]!.reste_du) === 0,
        "née du paiement, la facture est réglée",
      );
      const liens = await db.query(
        "select 1 from facturation.facture_recharges where facture_id = $1",
        [id],
      );
      assert.equal(liens.rows.length, 1, "la recharge est rattachée à sa facture, une seule fois");
    });
  });

  it("deux recharges payées séparément le même jour ont chacune leur facture réglée, sans solde", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "solo");
      const achats = [await acheter(db, s), await acheter(db, s)];
      assert.ok(
        achats.every((r) => r["utilisable"] === true),
        "les deux servent",
      );
      const { rows } = await db.query<{ recharge_id: string; facture_id: string; reste: string }>(
        `select fr.recharge_id, fr.facture_id, e.reste_du::text as reste
           from facturation.facture_recharges fr
           join facturation.encours_v e on e.facture_id = fr.facture_id
           join facturation.recharges r on r.id = fr.recharge_id
          where r.licence_id = $1`,
        [s.licence],
      );
      assert.deepEqual(
        rows.map((f) => f.recharge_id).sort(),
        achats.map((r) => String(r["recharge_id"])).sort(),
        "chaque recharge payée est sur une facture",
      );
      assert.equal(new Set(rows.map((f) => f.facture_id)).size, 2, "une facture par paiement");
      assert.ok(
        rows.every((f) => Number(f.reste) === 0),
        "nées réglées",
      );
      assert.equal(
        await sous(db, s.principal, () => facturation.monSolde(db)),
        null,
        "l'argent facturé n'est pas aussi un solde",
      );
      const { rows: aRegulariser } = await db.query(
        `select 1 from facturation.paiements_a_regulariser x
           join facturation.paiements_en_ligne p on p.id = x.paiement_id
          where p.licence_id = $1`,
        [s.licence],
      );
      assert.equal(aRegulariser.length, 0, "rien à régulariser");
    });
  });

  it("une recharge jamais payée se retire ; payée, elle reste ; un argent tardif revient au solde", async () => {
    await dansUneTransaction(async (db) => {
      const s = await societe(db, "solo");
      await emetteur(db);
      const reservee = await sous(db, s.principal, () =>
        facturation.acheterRecharge(db, PALIER.code, s.tenant),
      );
      const id = String((reservee as Record<string, unknown>)["recharge_id"]);
      await assert.rejects(
        sous(db, s.collaborateur || randomUUID(), () =>
          db.query("select public.recharge_retirer($1)", [id]),
        ),
        /refus\.reserve\.proprietaire_principal/,
      );
      await sous(db, s.principal, () => facturation.retirerRecharge(db, id));
      const lues = await sous(db, s.principal, () => facturation.mesRecharges(db, s.tenant));
      assert.equal(lues.length, 0, "elle quitte la réserve");
      const aRegler = await sous(db, s.principal, () => facturation.reglementsAPayer(db));
      assert.equal(aRegler.length, 0, "et la carte « À régler »");
      const { rows } = await db.query("select 1 from facturation.recharges where id = $1", [id]);
      assert.equal(rows.length, 1, "rien ne s'efface");

      // Une page de carte restée ouverte, payée après le retrait : rien ne s'ouvre, l'argent est gardé.
      const tardive = await sous(db, s.principal, () =>
        facturation.acheterRecharge(db, PALIER.code, s.tenant),
      );
      const seconde = String((tardive as Record<string, unknown>)["recharge_id"]);
      const paiement = tardive.paiement!.paiement_id;
      await sous(db, s.principal, async () => {
        await db.query(
          `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
           select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', 'TARD',
                    'https://test.clictopay.com/pay/TARD', '{}', 'visa') from cgv`,
          [paiement],
        );
        await db.query("select public.recharge_retirer($1)", [seconde]);
        await constaterLArgent(db, paiement, "TARD");
      });
      const apres = await db.query<{ payee: boolean; facturee: boolean }>(
        `select payee, exists (select 1 from facturation.facture_recharges fr
                                where fr.recharge_id = r.recharge_id) as facturee
           from facturation.recharges_v r where recharge_id = $1`,
        [seconde],
      );
      assert.deepEqual(apres.rows[0], { payee: false, facturee: false });
      assert.ok(
        await sous(db, s.principal, () => facturation.monSolde(db)),
        "l'argent reste un solde créditeur",
      );

      const payee = await acheter(db, s);
      await assert.rejects(
        sous(db, s.principal, () => facturation.retirerRecharge(db, String(payee["recharge_id"]))),
        /refus\.recharge\.deja_payee/,
      );
    });
  });
});
