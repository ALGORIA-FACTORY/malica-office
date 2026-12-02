/**
 * Le paiement en ligne dit son timbre (PAY-28) : l'écran « Moyen de paiement » montre HT, TVA, timbre
 * et total ; la somme affichée doit tomber juste. La base rend donc le timbre du paiement avec les
 * autres parts, et HT + TVA + timbre = TTC, au millime, pour tout paiement qu'elle prépare.
 *
 * Rien n'est écrit ici : tout se passe dans une transaction annulée.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";
import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { uneMonteeAPayer } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("le paiement dit son timbre", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("HT + TVA + timbre = TTC, et le timbre est celui que la fiscalité en vigueur fixe", async () => {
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

      const { rows } = await db.query<{
        montant_ht: string;
        montant_tva: string;
        timbre: string;
        montant_ttc: string;
        attendu: string;
      }>(
        `select v.montant_ht::text, v.montant_tva::text, v.timbre::text, v.montant_ttc::text,
                (select f.timbre::text from facturation.fiscalite_en_vigueur(current_date) f) as attendu
           from facturation.paiements_en_ligne_v v where v.paiement_id = $1`,
        [p.paiement_id],
      );
      const r = rows[0]!;
      assert.ok(Number(r.attendu) > 0, "le jeu d'essai a un timbre en vigueur");
      assert.equal(
        Number(r.timbre),
        Number(r.attendu),
        "le timbre du paiement est celui de la fiscalité",
      );
      assert.equal(
        Math.round((Number(r.montant_ht) + Number(r.montant_tva) + Number(r.timbre)) * 1000),
        Math.round(Number(r.montant_ttc) * 1000),
        "la somme affichée tombe juste",
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
