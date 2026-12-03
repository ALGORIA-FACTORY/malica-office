/**
 * « Amenée par une comptabilité » est un FAIT daté de l'arrivée de la société (recette D du
 * 3 décembre 2026, D-01, D-02, D-03 ; règle du 3 décembre, 20261231500400).
 *
 * D-02 — Une société inscrite seule devenait « amenée par une comptabilité » le jour où sa
 *   créatrice entrait dans un cabinet : la règle lisait les appartenances ACTUELLES de
 *   `organizations.created_by`. Le fait est désormais écrit au moment de l'arrivée : le cabinet
 *   pour lequel la personne a ouvert le dossier, ou invité le dirigeant
 *   (`facturation.comptabilites_d_arrivee`).
 * D-01 — La page Clients ne disait que « peut attribuer » : un cabinet au mandat seulement
 *   demandé lisait « inscrite seule ». Elle dit l'état (`clients_du_cabinet_etat.origine`), de la
 *   même définition que le refus (`facturation.origine_pour_la_comptabilite`).
 * D-03 — Le comptable interne lisait une société sans dirigeant ni propriétaire : la page Clients
 *   ne rendait aucune ligne pour la société qu'il tient.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/l-arrivee-d-une-societe-est-un-fait-date.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";
import {
  decor,
  enPersonne,
  uneComptabilite,
  uneOrganisation,
  type Comptabilite,
  type Decor,
} from "./decor-de-facture.ts";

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

/** Un cabinet et son expert, sans lien avec la société. */
async function unCabinet(db: pg.PoolClient, nom: string): Promise<Comptabilite> {
  const expert = randomUUID();
  await personnesDEssai(db, expert);
  const cabinet = await uneOrganisation(db, "cabinet", nom);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
    [cabinet, expert],
  );
  return { cabinet, expert };
}

async function unMandat(db: pg.PoolClient, c: Comptabilite, pme: string, statut: string) {
  await db.query(
    `insert into identity.engagements (pme_org_id, cabinet_org_id, status) values ($1, $2, $3)`,
    [pme, c.cabinet, statut],
  );
}

/** Ce que la page Clients du cabinet lit de la société. */
async function selonLaPage(db: pg.PoolClient, c: Comptabilite, pme: string) {
  return enPersonne(db, c.expert, async () => {
    const { rows } = await db.query<{ origine: string; dirigeant_present: boolean }>(
      "select origine, dirigeant_present from public.clients_du_cabinet_etat($1) where tenant_id = $2",
      [c.cabinet, pme],
    );
    return rows[0];
  });
}

async function origineSelonLaTour(db: pg.PoolClient, d: Decor, pme: string) {
  return enPersonne(db, d.operateur, async () => {
    const { rows } = await db.query<{ o: string | null }>(
      "select plateforme.origine_d_abonnement($1) as o",
      [pme],
    );
    return rows[0]?.o;
  });
}

async function refus(db: pg.PoolClient, c: Comptabilite, pme: string) {
  const { rows } = await db.query<{ r: string | null }>(
    "select facturation.refus_d_attribution($1, $2) as r",
    [c.cabinet, pme],
  );
  return rows[0]!.r;
}

/** Le cabinet ouvre le dossier par sa porte ; le dirigeant y entre ensuite. */
async function dossierOuvertPar(db: pg.PoolClient, c: Comptabilite, dirigeant: string) {
  const pme = await enPersonne(db, c.expert, async () => {
    const { rows } = await db.query<{ r: { id: string } }>(
      "select public.cabinet_ouvrir_dossier($1, $2, $3, null) as r",
      [c.cabinet, "Société invitée d'essai", matriculeDEssai()],
    );
    return rows[0]!.r.id;
  });
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [pme, dirigeant],
  );
  return pme;
}

describe("l'arrivée d'une société est un fait daté", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("D-02 : la créatrice d'une société inscrite seule entre dans un cabinet ; la société reste inscrite seule", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      // La dirigeante a créé sa société elle-même…
      await db.query("update identity.organizations set created_by = $1 where id = $2", [
        d.titulaire,
        d.tenant,
      ]);
      // … puis un cabinet (Gamma) l'invite comme collaboratrice : elle accepte.
      const gamma = await unCabinet(db, "Gamma d'essai");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [gamma.cabinet, d.titulaire],
      );
      // Beta obtient le mandat de la société.
      const beta = await uneComptabilite(db, d, { invitee: false });

      const { rows } = await db.query<{ a: boolean; g: boolean }>(
        `select facturation.amenee_par_une_comptabilite($1) as a,
                facturation.comptabilite_a_invite($2, $1) as g`,
        [d.tenant, gamma.cabinet],
      );
      assert.deepEqual(rows[0], { a: false, g: false }, "Gamma n'a jamais invité la société");
      assert.equal(await refus(db, beta, d.tenant), "refus.abonnement.societe_inscrite_seule");
      assert.equal((await selonLaPage(db, beta, d.tenant))?.origine, "inscrite_seule");
      assert.equal(await origineSelonLaTour(db, d, d.tenant), "inscrite_seule");
      await assert.rejects(
        enPersonne(db, beta.expert, () =>
          db.query("select public.acces_proposer($1, $2, 'team')", [beta.cabinet, d.tenant]),
        ),
        /refus\.abonnement\.societe_inscrite_seule/,
      );
    });
  });

  it("D-02 : un dossier ouvert par un cabinet reste amené par lui, même si son expert le quitte", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      const alpha = await unCabinet(db, "Alpha d'essai");
      const pme = await dossierOuvertPar(db, alpha, d.titulaire);
      await db.query("delete from identity.memberships where tenant_id = $1 and user_id = $2", [
        alpha.cabinet,
        alpha.expert,
      ]);
      const { rows } = await db.query<{ a: boolean; i: boolean }>(
        `select facturation.amenee_par_une_comptabilite($1) as a,
                facturation.comptabilite_a_invite($2, $1) as i`,
        [pme, alpha.cabinet],
      );
      assert.deepEqual(rows[0], { a: true, i: true });
    });
  });

  it("D-01 : la page dit l'état exact — invitée par nous, mandat pas encore accepté, reprise", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      const alpha = await unCabinet(db, "Alpha d'essai");
      const pme = await dossierOuvertPar(db, alpha, d.titulaire);
      const beta = await unCabinet(db, "Beta d'essai");
      await unMandat(db, beta, pme, "propose");

      assert.equal((await selonLaPage(db, alpha, pme))?.origine, "invitee_par_nous");
      // Beta n'a qu'un mandat demandé sur une société qu'Alpha a invitée : la règle du 3/12.
      assert.equal((await selonLaPage(db, beta, pme))?.origine, "sans_mandat_accepte");
      assert.equal(await refus(db, beta, pme), "refus.abonnement.sans_mandat_accepte");

      // La société quitte Alpha pour Beta : Beta l'a reprise.
      await db.query(
        "update identity.engagements set status = 'termine' where pme_org_id = $1 and cabinet_org_id = $2",
        [pme, alpha.cabinet],
      );
      await db.query(
        "update identity.engagements set status = 'actif' where pme_org_id = $1 and cabinet_org_id = $2",
        [pme, beta.cabinet],
      );
      assert.equal((await selonLaPage(db, beta, pme))?.origine, "reprise");
      assert.equal(await refus(db, beta, pme), null);
      assert.equal(await origineSelonLaTour(db, d, pme), "reprise");
    });
  });

  it("D-01 : un mandat seulement demandé à une société inscrite seule ne dit rien de son origine", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      const beta = await unCabinet(db, "Beta d'essai");
      await unMandat(db, beta, d.tenant, "propose");
      assert.equal((await selonLaPage(db, beta, d.tenant))?.origine, "mandat_non_accepte");
      assert.equal(await refus(db, beta, d.tenant), "refus.mandat.hors_cabinet");
    });
  });

  it("D-03 : le comptable interne lit la société qu'il tient, avec sa dirigeante", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic");
      const comptable = randomUUID();
      await personnesDEssai(db, comptable);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'comptable')",
        [d.tenant, comptable],
      );
      const ligne = await selonLaPage(db, { cabinet: d.tenant, expert: comptable }, d.tenant);
      assert.deepEqual(ligne, { origine: "interne", dirigeant_present: true });
    });
  });
});
