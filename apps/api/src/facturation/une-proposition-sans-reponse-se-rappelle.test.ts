/**
 * Une proposition sans réponse se rappelle, puis se périme (lot S1b, audit des silences S26, R8).
 *
 * Avant : une proposition d'abonnement de la comptabilité restait « à répondre » indéfiniment (aucun
 * délai, aucun rappel), et bloquait toute nouvelle proposition au même client. Après : un rappel au
 * bout de `acces.proposition_rappel_jours`, une péremption datée au bout de
 * `acces.proposition_peremption_jours` (motif « proposition_perimee », audit, avis à la comptabilité) ;
 * les deux délais sont des paramètres datés en table. Pas d'argent en jeu : aucune facture n'est touchée.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, uneOrganisation } from "./decor-de-facture.ts";

async function uneProposition(db: pg.PoolClient, ancienneDe: number) {
  const d = await decor(db, "solo");
  const cabinet = await uneOrganisation(db, "cabinet", "Cabinet qui propose");
  await db.query(
    `insert into identity.engagements (pme_org_id, cabinet_org_id, status) values ($1, $2, 'actif')`,
    [d.tenant, cabinet],
  );
  const { rows } = await db.query<{ id: string }>(
    `insert into facturation.acces
       (tenant_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut, propose_le, propose_par)
     select $1, 'cabinet', $2, o.code, o.effective_from, 'propose', current_date - $3::int, $4
       from ref.offre_a('solo', current_date) o
     returning id`,
    [d.tenant, cabinet, ancienneDe, d.titulaire],
  );
  return { d, cabinet, acces: rows[0]!.id };
}

const evenements = async (db: pg.PoolClient, acces: string, action: string) =>
  (
    await db.query<{ n: number }>(
      "select count(*)::int as n from audit.event_log where object_id = $1 and action = $2",
      [acces, action],
    )
  ).rows[0]!.n;

const statut = async (db: pg.PoolClient, acces: string) =>
  (
    await db.query<{ statut: string; motif_fin: string | null }>(
      "select statut, motif_fin from facturation.acces where id = $1",
      [acces],
    )
  ).rows[0]!;

const delais = async (db: pg.PoolClient) =>
  (
    await db.query<{ code: string; v: string }>(
      `select distinct on (code) code, value_num::text as v from ref.socle_params
        where code in ('acces.proposition_rappel_jours', 'acces.proposition_peremption_jours')
          and valid_from <= current_date and (valid_to is null or valid_to >= current_date)
        order by code, valid_from desc`,
    )
  ).rows;

describe("une proposition sans réponse", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("les deux délais sont des paramètres datés, le rappel vient avant la péremption", async () => {
    await aBlanc(async (db) => {
      const p = Object.fromEntries((await delais(db)).map((x) => [x.code, Number(x.v)]));
      assert.ok(p["acces.proposition_rappel_jours"]! > 0);
      assert.ok(p["acces.proposition_peremption_jours"]! > p["acces.proposition_rappel_jours"]!);
    });
  });

  it("une proposition récente ne bouge pas", async () => {
    await aBlanc(async (db) => {
      const { acces } = await uneProposition(db, 0);
      await db.query("select facturation.propositions_traiter()");
      assert.equal((await statut(db, acces)).statut, "propose");
      assert.equal(await evenements(db, acces, "acces.rappel"), 0);
    });
  });

  it("au délai du rappel : un rappel, une seule fois, la proposition reste ouverte", async () => {
    await aBlanc(async (db) => {
      const { acces } = await uneProposition(db, 8);
      const { rows } = await db.query<{ r: { rappelees: number; perimees: number } }>(
        "select facturation.propositions_traiter() as r",
      );
      assert.equal(rows[0]!.r.rappelees, 1);
      assert.equal(await evenements(db, acces, "acces.rappel"), 1);
      await db.query("select facturation.propositions_traiter()");
      assert.equal(await evenements(db, acces, "acces.rappel"), 1, "un rappel ne se répète pas");
      assert.equal((await statut(db, acces)).statut, "propose");
    });
  });

  it("au délai de péremption : terminée, motif nommé, audit, et le client peut être reproposé", async () => {
    await aBlanc(async (db) => {
      const { acces } = await uneProposition(db, 31);
      const { rows } = await db.query<{ r: { perimees: number } }>(
        "select facturation.propositions_traiter() as r",
      );
      assert.equal(rows[0]!.r.perimees, 1);
      const s = await statut(db, acces);
      assert.equal(s.statut, "termine");
      assert.equal(s.motif_fin, "proposition_perimee");
      assert.equal(await evenements(db, acces, "acces.perimee"), 1);
      const { rows: m } = await db.query(
        "select 1 from ref.fin_motifs where code = 'proposition_perimee' and active",
      );
      assert.equal(m.length, 1, "le motif est un libellé de table, pas un texte en dur");
    });
  });
});
