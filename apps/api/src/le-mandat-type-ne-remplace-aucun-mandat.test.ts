/**
 * Le mandat type s'applique aux clients sans mandat d'honoraires, et à eux seuls.
 *
 * Un mandat en cours ou à venir a été convenu avec le client : il se change sur sa fiche, avec
 * son accord, jamais par une action groupée. La base le vérifie elle-même, client par client,
 * et rend ceux qu'elle a dotés d'un mandat et ceux qu'elle a laissés tels quels.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une transaction ANNULÉE.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-mandat-type-ne-remplace-aucun-mandat.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  enPersonne,
  monterLeMondeDesNotes,
  refusDuGeste,
  rpc,
  type MondeDesNotes,
} from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

/** Un client par situation ; `sansMandat` est le seul que le mandat type concerne. */
const SITUATIONS = ["sansMandat", "autreForfait", "mixte", "temps", "aVenir"] as const;
type Situation = (typeof SITUATIONS)[number];

interface Monde extends MondeDesNotes {
  clients: Record<Situation, string>;
}
interface Mandat {
  client: string;
  mode: string;
  frequence: string;
  jour: number;
  forfait: string | null;
  taux: string | null;
  delai: number;
}

async function monter(db: pg.PoolClient): Promise<Monde> {
  const m = await monterLeMondeDesNotes(db);
  const clients = {} as Record<Situation, string>;
  for (const situation of SITUATIONS) {
    const { rows } = await db.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency)
       select 'pme', $2, jurisdiction, currency from identity.organizations where id = $1
       returning id`,
      [m.client, `Cliente ${situation}`],
    );
    clients[situation] = rows[0]!.id;
    await db.query(
      `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
       values ($1, $2, 'actif', current_date)`,
      [clients[situation], m.cabinet],
    );
  }
  await db.query(
    `insert into collab.mandats_honoraires
       (tenant_id, client_tenant_id, mode, frequence, jour_facturation, forfait, taux_horaire,
        delai_paiement_jours, valid_from, created_by)
     values ($1, $2, 'forfait', 'mensuelle', 5, 450, null, 30, current_date - 90, $6),
            ($1, $3, 'mixte', 'trimestrielle', 10, 900, 80, 45, current_date - 90, $6),
            ($1, $4, 'temps', 'mensuelle', 1, null, 95, 30, current_date - 90, $6),
            ($1, $5, 'forfait', 'annuelle', 1, 5000, null, 30, current_date + 30, $6)`,
    [m.cabinet, clients.autreForfait, clients.mixte, clients.temps, clients.aVenir, m.expert],
  );
  await enPersonne(db, m.expert);
  return { ...m, clients };
}

/** Les mandats non clos de la comptabilité, lus sous l'administrateur. */
async function mandatsOuverts(db: pg.PoolClient, m: Monde): Promise<Mandat[]> {
  await db.query("reset role");
  const { rows } = await db.query<Mandat>(
    `select client_tenant_id as client, mode, frequence, jour_facturation as jour,
            forfait::text, taux_horaire::text as taux, delai_paiement_jours as delai
       from collab.mandats_honoraires
      where tenant_id = $1 and valid_to is null order by created_at, client_tenant_id`,
    [m.cabinet],
  );
  await enPersonne(db, m.expert);
  return rows;
}

const appliquer = (db: pg.PoolClient, m: Monde, clients: string[]) =>
  rpc<{ faits: string[]; passes: Array<{ client: string; raison: string }> }>(
    db,
    "honoraires",
    "appliquerMandatType",
    [{ cabinetTenantId: m.cabinet, clientTenantIds: clients, forfait: "300" }],
  );

async function aBlanc(corps: (db: pg.PoolClient, m: Monde) => Promise<void>): Promise<void> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db, await monter(db));
  } finally {
    await db.query("rollback");
    db.release();
  }
}

describe("le mandat type ne remplace aucun mandat", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("il naît chez le client sans mandat ; les mandats en cours et à venir restent tels quels", async () => {
    await aBlanc(async (db, m) => {
      const avant = await mandatsOuverts(db, m);
      const { faits, passes } = await appliquer(db, m, Object.values(m.clients));
      assert.deepEqual(faits, [m.clients.sansMandat]);
      assert.deepEqual(
        passes.map((p) => p.client).sort(),
        [m.clients.autreForfait, m.clients.mixte, m.clients.temps, m.clients.aVenir].sort(),
      );
      assert.ok(
        passes.every((p) => p.raison),
        "chaque client laissé tel quel porte sa raison",
      );

      const apres = await mandatsOuverts(db, m);
      assert.deepEqual(
        apres.filter((x) => x.client !== m.clients.sansMandat),
        avant,
      );
      assert.deepEqual(
        apres.filter((x) => x.client === m.clients.sansMandat),
        [
          {
            client: m.clients.sansMandat,
            mode: "forfait",
            frequence: "mensuelle",
            jour: 1,
            forfait: "300.000",
            taux: null,
            delai: 30,
          },
        ],
      );
    });
  });

  it("appliqué deux fois, il ne crée rien la seconde", async () => {
    await aBlanc(async (db, m) => {
      await appliquer(db, m, [m.clients.sansMandat]);
      const avant = await mandatsOuverts(db, m);
      const { faits, passes } = await appliquer(db, m, [m.clients.sansMandat]);
      assert.deepEqual(faits, []);
      assert.deepEqual(
        passes.map((p) => p.client),
        [m.clients.sansMandat],
      );
      assert.deepEqual(await mandatsOuverts(db, m), avant);
    });
  });

  it("un client hors de la comptabilité est rendu avec sa raison, les autres sont faits", async () => {
    await aBlanc(async (db, m) => {
      await db.query("reset role");
      await db.query(
        `update identity.engagements set status = 'termine', ends_on = current_date - 1,
                starts_on = current_date - 90
          where pme_org_id = $1`,
        [m.clients.mixte],
      );
      await enPersonne(db, m.expert);
      const { faits, passes } = await appliquer(db, m, [m.clients.mixte, m.clients.sansMandat]);
      assert.deepEqual(faits, [m.clients.sansMandat]);
      assert.deepEqual(passes, [{ client: m.clients.mixte, raison: "refus.mandat.hors_cabinet" }]);
    });
  });

  it("une assistante ne l'applique pas à un client qui ne lui est pas confié", async () => {
    await aBlanc(async (db, m) => {
      const avant = await mandatsOuverts(db, m);
      await db.query("reset role");
      const assistante = randomUUID();
      await personnesDEssai(db, assistante);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'assistant')",
        [m.cabinet, assistante],
      );
      await enPersonne(db, assistante);
      assert.equal(
        await refusDuGeste(db, () => appliquer(db, m, [m.clients.sansMandat])),
        "refus.geste.non_permis",
      );
      assert.deepEqual(await mandatsOuverts(db, m), avant);
    });
  });

  it("une personne à qui le client est confié ne l'applique pas sans le droit de fixer le mandat", async () => {
    await aBlanc(async (db, m) => {
      const avant = await mandatsOuverts(db, m);
      await db.query("reset role");
      const deleguee = randomUUID();
      await personnesDEssai(db, deleguee);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [m.cabinet, deleguee],
      );
      await db.query(
        `insert into collab.assignments (cabinet_tenant_id, client_tenant_id, collaborator_id, decided_by)
         values ($1, $2, $3, $4)`,
        [m.cabinet, m.clients.sansMandat, deleguee, m.expert],
      );
      await enPersonne(db, deleguee);
      assert.equal(
        await refusDuGeste(db, () => appliquer(db, m, [m.clients.sansMandat])),
        "refus.geste.non_permis",
      );
      assert.deepEqual(await mandatsOuverts(db, m), avant);
    });
  });
});
