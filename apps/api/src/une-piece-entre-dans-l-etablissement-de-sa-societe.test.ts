/**
 * Une pièce rangée dans une société sans dire son établissement entre dans l'établissement par
 * défaut de CETTE société : photographiée hors ligne pour une autre société que celle ouverte,
 * l'appareil ne le connaît pas. Et un abonnement suspendu n'empêche pas de la ranger : la photo
 * n'est jamais à refaire, seule sa lecture attend.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
// `rpc.ts` d'abord : les dépôts se connaissent par lui.
import "./rpc.ts";
import { capture } from "./depots/capture.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("l'établissement d'une pièce", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `etablissement-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  let dirigeant: Utilisateur;
  let societe = "";
  let parDefaut = "";
  let autre = "";

  const ranger = async (cle: string, entityId: string | null) => {
    const { id } = await sousIdentiteDuServeur(dirigeant.id, (db) =>
      capture.enregistrer(db, {
        tenantId: societe,
        entityId,
        source: "photo",
        vis: "personnel",
        idempotencyKey: `${marque}-${cle}`,
      }),
    );
    const { rows } = await admin.query<{ entity_id: string | null }>(
      "select entity_id from capture.pieces where id = $1",
      [id],
    );
    return rows[0]!.entity_id;
  };

  before(async () => {
    const compte = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(compte);
    dirigeant = compte;
    societe = await sousIdentiteDuServeur(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        "select public.create_organization('pme', $1, 'autonome', null, 'TN', 'TND') as id",
        [`PME ${marque}`],
      );
      return rows[0]!.id;
    });
    await sousIdentiteDuServeur(dirigeant.id, (db) =>
      db.query("select public.etablissement_principal_ouvrir($1, $2)", [societe, "Siège"]),
    );
    const { rows } = await admin.query<{ id: string }>(
      "select id from identity.entities where tenant_id = $1 and is_default",
      [societe],
    );
    parDefaut = rows[0]!.id;
    const { rows: ajoutee } = await admin.query<{ id: string }>(
      `insert into identity.entities (tenant_id, code, name, is_default)
       values ($1, 'AAA', 'Atelier', false) returning id`,
      [societe],
    );
    autre = ajoutee[0]!.id;
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = $1 and archived_at is null`,
        [societe],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("dit, il est gardé", async () => {
    assert.equal(await ranger("dit", autre), autre);
  });

  it("tu, c'est celui par défaut de la société", async () => {
    assert.equal(await ranger("tu", null), parDefaut);
  });

  it("abonnement suspendu, la pièce se range quand même", async () => {
    const statut = (s: "active" | "suspendue") =>
      admin.query(
        `update facturation.licences l
            set statut = $2, suspendue_le = case when $2 = 'active' then null else now() end
           from facturation.licence_organisations lo
          where lo.licence_id = l.id and lo.tenant_id = $1`,
        [societe, s],
      );
    assert.equal((await statut("suspendue")).rowCount, 1);
    try {
      assert.equal(await ranger("suspendu", null), parDefaut);
    } finally {
      await statut("active");
    }
  });
});
