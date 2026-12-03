/**
 * Décision du CEO du 30/11/2026 (S23) : une société sans aucune licence est BLOQUÉE, avec une ligne « à traiter »
 * dans la tour ; jamais réputée active.
 *
 * Épreuve d'ensemble :
 *   - la société « pme » sans licence n'est pas active (`app.licence_active`, `app.exiger_licence_active`) ;
 *   - la tour la liste (famille `societe_sans_licence`, cause `refus.licence.absente`, porte
 *     `plateforme.licence_ouvrir`) ; ne sont PAS listés : une société qui porte une licence, un cabinet, la
 *     société qui émet les factures ;
 *   - la facturation ne lit que des licences : le passage du jour, `licences_sans_tarif` et `du_a_payer` ne la
 *     voient pas et n'échouent pas à cause d'elle ; elle ne laisse aucun blocage de facturation ;
 *   - la licence sans société (S10) reste sa propre famille, distincte ;
 *   - la porte `licence_ouvrir` : réservée à la tour, motivée, refuse un titulaire introuvable, ouvre la licence
 *     comme à la naissance d'une société, audite, et la société redevient active.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-societe-sans-licence-est-bloquee-et-se-dit.test.ts
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";
import { ADMIN, pool } from "./decor-d-avance.ts";
import { decor, enPersonne, uneOrganisation } from "./decor-de-facture.ts";
import { aBlanc, compter, laFamille, passer, porte, refuser } from "./decor-des-silences.ts";

const FAMILLE = "societe_sans_licence";

/** Une société « pme » avec son dirigeant et SANS licence : ce que la naissance d'une société ne laisse pas. */
async function uneSocieteSansLicence(db: pg.PoolClient, dirigeants = 1) {
  const tenant = await uneOrganisation(db, "pme", "Société sans licence");
  const gens: string[] = [];
  for (let i = 0; i < dirigeants; i++) {
    const id = randomUUID();
    await personnesDEssai(db, id);
    await db.query(
      "insert into identity.profiles (user_id, display_name) values ($1, 'Dirigeant d''essai')",
      [id],
    );
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
      [tenant, id],
    );
    gens.push(id);
  }
  return { tenant, dirigeant: gens[0]! };
}

const active = async (db: pg.PoolClient, qui: string, tenant: string) =>
  enPersonne(db, qui, async () => {
    const { rows } = await db.query<{ a: boolean }>("select app.licence_active($1) as a", [tenant]);
    return rows[0]!.a;
  });

describe("une société sans licence est bloquée et se dit", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("elle n'est pas active, la tour la liste avec sa porte ; une société licenciée, un cabinet et l'émetteur ne sont pas listés", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { tenant, dirigeant } = await uneSocieteSansLicence(db);
      const cabinet = await uneOrganisation(db, "cabinet", "Cabinet d'essai");

      assert.equal(await active(db, dirigeant, tenant), false, "jamais réputée active");
      await db.query("reset role");
      assert.equal(
        await active(db, d.titulaire, d.tenant),
        true,
        "une société licenciée reste active",
      );

      await enPersonne(db, dirigeant, async () => {
        await db.query("savepoint essai");
        await assert.rejects(
          () => db.query("select app.exiger_licence_active($1, 'lecture')", [tenant]),
          /refus\.licence\.lecture/,
        );
        await db.query("rollback to savepoint essai");
      });

      const lignes = await laFamille(db, d.operateur, FAMILLE);
      assert.deepEqual(
        lignes.map((l) => l.objet_id),
        [tenant],
        "seule la société sans licence est listée (ni l'émetteur, ni le cabinet, ni la licenciée)",
      );
      assert.ok(!lignes.some((l) => l.objet_id === cabinet));
      assert.equal(lignes[0]!.cle_du_refus, "refus.licence.absente");
      assert.equal(lignes[0]!.porte, "plateforme.licence_ouvrir");
    });
  });

  it("la facturation ne la voit pas : le passage du jour, `licences_sans_tarif` et `du_a_payer` n'échouent pas à cause d'elle", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { tenant } = await uneSocieteSansLicence(db);
      await db.query("reset role");
      const { rows: j } = await db.query<{ jour: string }>(
        "select (now() at time zone plateforme.fuseau_de_la_plateforme())::date::text as jour",
      );
      const bilan = await passer(db, j[0]!.jour);
      assert.ok(bilan, "le passage du jour s'exécute");
      assert.equal(
        await compter(
          db,
          `select count(*) as n from facturation.blocages_ouverts_v where societe = $1`,
          [tenant],
        ),
        0,
        "aucun blocage de facturation : elle n'a pas de licence à facturer",
      );
      assert.equal(
        await compter(
          db,
          `select count(*) as n from facturation.licences_sans_tarif() s
            where facturation.societe_facturee(s.licence_id) = $1`,
          [tenant],
        ),
        0,
      );
      // `du_a_payer` ne prend que des licences : une licence inexistante ne rend rien, sans échec.
      const { rows } = await db.query<{ r: unknown }>(
        "select facturation.du_a_payer($1, $2::date, $3) as r",
        [randomUUID(), j[0]!.jour, d.operateur],
      );
      assert.equal(rows[0]!.r, null);
    });
  });

  it("la porte de la tour : réservée, motivée, refuse un titulaire introuvable, ouvre la licence, audite", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { tenant, dirigeant } = await uneSocieteSansLicence(db);
      const SQL = "select plateforme.licence_ouvrir($1, $2) as r";

      await refuser(db, dirigeant, SQL, [tenant, "essai"], /refus\.reserve\.plateforme/);
      await refuser(db, d.operateur, SQL, [tenant, "  "], /refus\.saisie\.incomplete/);
      const deux = await uneSocieteSansLicence(db, 2);
      await refuser(
        db,
        d.operateur,
        SQL,
        [deux.tenant, "essai"],
        /refus\.licence\.titulaire_introuvable/,
      );
      await refuser(db, d.operateur, SQL, [d.tenant, "essai"], /refus\.reprise\.rien_a_reprendre/);

      await porte(db, d.operateur, SQL, [tenant, "La société n'a jamais reçu sa licence"]);
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.licence_organisations where tenant_id = $1",
          [tenant],
        ),
        1,
        "la licence est ouverte",
      );
      assert.equal(
        await active(db, dirigeant, tenant),
        true,
        "la société est active, à sa naissance",
      );
      await db.query("reset role");
      assert.ok(
        !(await laFamille(db, d.operateur, FAMILLE)).some((l) => l.objet_id === tenant),
        "la ligne s'en va",
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_table = 'licences' and action = 'licence.ouverte_par_la_tour' and tenant_id = $1",
          [tenant],
        ),
        1,
      );
    });
  });
});
