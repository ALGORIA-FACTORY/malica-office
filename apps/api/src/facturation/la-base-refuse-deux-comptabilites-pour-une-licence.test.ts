/**
 * Deux comptabilités ne couvrent pas la même société au même moment (recette v28, AFF-14, T2) : la base
 * elle-même refuse un second abonnement de comptabilité dont la période chevauche celle d'un premier
 * (contrainte d'exclusion `acces_sans_chevauchement`), quel que soit l'écran ou la porte qui l'écrit.
 * Deux périodes qui se suivent sans se recouvrir passent.
 *
 * Tout se passe dans une transaction annulée ; les dates sont littérales.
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
  cabinetA: string;
  cabinetB: string;
  expert: string;
}

async function decor(db: pg.PoolClient): Promise<Decor> {
  const expert = randomUUID();
  await personnesDEssai(db, expert);
  const organisation = async (kind: string, nom: string, mf: string | null) =>
    (
      await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
         values ($1, $2, 'TN', 'TND', $3, $4) returning id`,
        [kind, nom, mf, kind === "pme" ? ADRESSE_D_ESSAI : null],
      )
    ).rows[0]!.id;
  const tenant = await organisation("pme", "Société d'essai", matriculeDEssai());
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, expert],
  );
  const cabinetA = await organisation("cabinet", "Comptabilité A d'essai", null);
  const cabinetB = await organisation("cabinet", "Comptabilité B d'essai", null);
  // Chaque comptabilité a un mandat chez la société (sans lui, la base refuse déjà l'abonnement : ce n'est
  // pas ce que cette épreuve éprouve) : l'une l'a actif, l'autre l'a seulement proposé.
  for (const [cabinet, statut] of [
    [cabinetA, "actif"],
    [cabinetB, "propose"],
  ] as const)
    await db.query(
      `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on, created_by)
       values ($1, $2, $3, date '2035-01-01', $4)`,
      [tenant, cabinet, statut, expert],
    );
  const licence = (
    await db.query<{ id: string }>(
      `insert into facturation.licences (titulaire, offre_code, offre_depuis)
       values ($1, 'team', date '2035-01-01') returning id`,
      [expert],
    )
  ).rows[0]!.id;
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [licence, tenant],
  );
  return { tenant, licence, cabinetA, cabinetB, expert };
}

const abonnement = (
  db: pg.PoolClient,
  d: Decor,
  cabinet: string,
  statut: string,
  du: string | null,
  au: string | null,
) =>
  db.query(
    `insert into facturation.acces
       (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
        propose_le, propose_par, effet_du, effet_au, motif_fin)
     values ($1, $2, 'cabinet', $3, 'team', date '2035-01-01', $4,
             date '2035-01-01', $5, $6::date, $7::date,
             case when $7::date is null then null else 'retrait_cabinet' end)`,
    [d.tenant, statut === "propose" ? null : d.licence, cabinet, statut, d.expert, du, au],
  );

describe("la base refuse deux comptabilités pour une licence", { skip: !ADMIN }, () => {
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

  const refuse = async (db: pg.PoolClient, ecriture: () => Promise<unknown>) => {
    await db.query("savepoint essai");
    try {
      await ecriture();
    } catch (e) {
      await db.query("rollback to savepoint essai");
      return e as pg.DatabaseError;
    }
    await db.query("rollback to savepoint essai");
    return null;
  };

  it("un second abonnement de comptabilité qui chevauche le premier est refusé par la base", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db);
      await abonnement(db, d, d.cabinetA, "actif", "2035-01-01", null);
      const e = await refuse(db, () => abonnement(db, d, d.cabinetB, "actif", "2035-02-01", null));
      assert.ok(e, "le second abonnement est refusé");
      // Deux garde-fous de la base disent non, et l'ordre dans lequel PostgreSQL les éprouve n'est pas
      // une promesse : l'unicité du vivant (un seul abonnement de comptabilité vivant par société) ou
      // l'exclusion de chevauchement. L'épreuve suivante éprouve l'exclusion seule.
      assert.ok(
        ["acces_un_seul_vivant", "acces_sans_chevauchement"].includes(e.constraint ?? ""),
        `refusé par la base, pas par l'application : ${e.constraint}`,
      );
    });
  });

  it("même une période bornée qui empiète d'un seul jour est refusée", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db);
      await abonnement(db, d, d.cabinetA, "termine", "2035-01-01", "2035-03-01");
      const e = await refuse(db, () =>
        abonnement(db, d, d.cabinetB, "termine", "2035-02-28", "2035-04-01"),
      );
      assert.equal(e?.constraint, "acces_sans_chevauchement");
    });
  });

  it("deux périodes qui se suivent sans se recouvrir passent : la fin est exclue de la période", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db);
      await abonnement(db, d, d.cabinetA, "termine", "2035-01-01", "2035-03-01");
      const e = await refuse(db, () => abonnement(db, d, d.cabinetB, "actif", "2035-03-01", null));
      assert.equal(e, null, "la période suivante commence le jour où la précédente finit");
    });
  });
});
