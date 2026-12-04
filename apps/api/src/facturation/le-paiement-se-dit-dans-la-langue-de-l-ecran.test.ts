/**
 * Le paiement se dit dans la langue de l'écran (recette H, H-02).
 *
 * Le libellé d'un paiement (« Abonnement Basic — du 03/12/2026 au 02/01/2027 », « Recharge 10
 * lectures — … ») est composé en français par la base : il devient la ligne de la facture, qui
 * reste en français. L'écran, lui, le montrait tel quel en anglais et en arabe. La base rend donc,
 * à côté du libellé, ses faits — la nature, l'offre, la période, les lectures — que l'écran dit
 * dans la langue de la personne. Rien n'est écrit ici : tout se passe dans une transaction annulée.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";
import { facturation } from "../depots/facturation.ts";
import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { enPersonne, uneMonteeAPayer } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("le paiement rend ses faits à côté de son libellé", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une période due et un changement d'offre disent leur nature, leur offre et leur période", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const principal = randomUUID();
      const operateur = randomUUID();
      await personnesDEssai(db, operateur);
      await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
      const o = await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
         values ('pme', 'Timbre d''essai', 'TN', 'TND', $1, $2) returning id`,
        [matriculeDEssai(), ADRESSE_D_ESSAI],
      );
      const tenant = o.rows[0]!.id;
      await personnesDEssai(db, principal);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [tenant, principal],
      );
      await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
        principal,
        "Wissem Barouni",
      ]);
      const l = await db.query<{ id: string }>(
        `insert into facturation.licences (titulaire, offre_code, offre_depuis)
         values ($1, 'solo', current_date) returning id`,
        [principal],
      );
      const licence = l.rows[0]!.id;
      await db.query(
        "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
        [licence, tenant],
      );
      const e = await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
         values ('pme', 'ALGORIA Factory d''essai', 'TN', 'TND', $1, $2) returning id`,
        [matriculeDEssai(), ADRESSE_D_ESSAI],
      );
      await db.query(
        `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
         values ($1, date '2026-01-01', $2)`,
        [e.rows[0]!.id, operateur],
      );

      const p = await uneMonteeAPayer(
        db,
        { operateur, titulaire: principal, tenant, licence },
        "team",
      );
      assert.ok(p, "une montée prépare un paiement");

      assert.ok(p, "une montée prépare un paiement");

      const lus = await enPersonne(db, principal, () => facturation.mesPaiements(db));
      const passage = lus.find((x) => x.paiement_id === p.paiement_id);
      assert.ok(passage, "le passage d'offre est parmi mes paiements");
      assert.equal(passage.detail?.nature, "abonnement");
      const d = passage.detail;
      assert.ok(d && d.nature === "abonnement");
      assert.equal(d.offre, "Team");
      assert.match(d.du, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(d.au, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(d.au >= d.du, "la période se lit dans l'ordre");

      const periode = lus.find(
        (x) => x.paiement_id !== p.paiement_id && x.objet === "montee_demandee",
      );
      assert.ok(periode, "la période due est parmi mes paiements");
      assert.ok(periode.detail?.nature === "abonnement");
      assert.equal(periode.detail.offre, "Solo");
      // Le libellé de la base reste celui de la facture : en français, inchangé.
      assert.match(periode.libelle, /^Abonnement /);
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
