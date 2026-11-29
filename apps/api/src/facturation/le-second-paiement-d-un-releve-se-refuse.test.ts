/**
 * Le second paiement d'un relevé de cabinet se refuse, nommément, avec sa trace (lot S1, audit des
 * silences S02 ; règle R1 : un paiement = une facture ; échecs connus s.releve-paye-deux-fois et
 * t.releve-paye-deux-fois-hybride, cas C52).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Un relevé payé deux fois recevait le second paiement sans facture ni refus : l'argent entrait, rien
 * ne le disait. La règle simple est nette : le relevé réglé ne se paie plus. Le refus est une clé
 * (`refus.paiement.deja_regle`), la base la lève avant tout lien, l'API la trace dans une transaction
 * à part (`paiement.second_refuse`) : reçu ou refusé, jamais silencieux.
 *
 * Ce que le refus NE couvre PAS, et que cette épreuve garde : un second lien déjà ouvert AVANT le
 * premier paiement et payé ensuite est de l'argent réel entré chez le prestataire. Il se constate
 * (solde du cabinet + audit `paiement.trop_percu`), il ne se refuse pas : on ne refuse pas un argent
 * reçu. Le solde d'une PME (le surplus d'un titulaire) est le lot P1b, pas celui-ci.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/le-second-paiement-d-un-releve-se-refuse.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import {
  decor,
  enPersonne,
  payerEnLigne,
  releveDuCabinet,
  uneComptabilite,
} from "./decor-de-facture.ts";

async function unReleve(db: pg.PoolClient) {
  const d = await decor(db, "solo", "2026-11-01");
  const c = await uneComptabilite(db, d);
  await db.query(
    `insert into facturation.acces
       (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
        propose_le, propose_par, repondu_le, repondu_par, effet_du)
     values ($1, $2, 'cabinet', $3, 'solo', (ref.offre_a('solo', '2026-11-01'::date)).effective_from,
             'actif', '2026-11-01', $4, '2026-11-01', $5, '2026-11-01')`,
    [d.tenant, d.licence, c.cabinet, c.expert, d.titulaire],
  );
  return { d, c, releve: await releveDuCabinet(db, c.cabinet, "2026-11-01", d.operateur) };
}

/** Ouvre un lien chez le prestataire (CGV acceptées, rien n'est payé). */
const ouvrirUnLien = (db: pg.PoolClient, qui: string, paiement: string, reference: string) =>
  enPersonne(db, qui, async () => {
    await db.query(
      `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
       select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', $2,
                'https://test.clictopay.com/pay/' || $2, '{}', 'visa') from cgv`,
      [paiement, reference],
    );
  });

/** Le prestataire dit « payé » sur ce lien, au montant exact. */
const direPaye = (db: pg.PoolClient, qui: string, paiement: string, reference: string) =>
  enPersonne(db, qui, async () => {
    await db.query(
      `select public.paiement_inscrire($1::uuid, 'paye', 'clictopay', $2, null,
                jsonb_build_object('unites_encaissees',
                  (select trunc(v.montant_ttc * power(10::numeric, d.exposant))::bigint::text
                     from facturation.paiements_en_ligne_v v
                     join ref.devises d on d.code = v.devise
                    where v.paiement_id = $1::uuid)))`,
      [paiement, reference],
    );
  });

const compter = async (db: pg.PoolClient, sql: string, valeurs: unknown[]) =>
  Number((await db.query<{ n: string }>(sql, valeurs)).rows[0]!.n);

describe("le second paiement d'un relevé", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("se refuse par une clé nommée, laisse sa trace, et ne change rien à la première facture", async () => {
    await aBlanc(async (db) => {
      const { c, releve } = await unReleve(db);
      await payerEnLigne(db, c.expert, releve.paiement_id, "CAB-PREMIER");
      const avant = {
        factures: await compter(
          db,
          "select count(*) as n from facturation.factures where payeur_tenant_id = $1",
          [c.cabinet],
        ),
        evenements: await compter(
          db,
          "select count(*) as n from facturation.paiement_evenements where paiement_id = $1",
          [releve.paiement_id],
        ),
        doubles: await compter(
          db,
          "select count(*) as n from facturation.paiements_en_double where paiement_id = $1",
          [releve.paiement_id],
        ),
      };
      assert.equal(avant.factures, 1, "le premier paiement a fait naître UNE facture");

      await assert.rejects(
        () => ouvrirUnLien(db, c.expert, releve.paiement_id, "CAB-SECOND"),
        /refus\.paiement\.deja_regle/,
        "le relevé réglé ne se paie pas une seconde fois : refus nommé, avant tout lien",
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.paiement_evenements where paiement_id = $1",
          [releve.paiement_id],
        ),
        avant.evenements,
        "aucun événement de plus : rien n'a été commandé ni reçu",
      );

      // L'API trace le refus dans une transaction à part ; ici, la porte qu'elle appelle.
      await enPersonne(db, c.expert, async () => {
        await db.query("select public.paiement_second_refus($1)", [releve.paiement_id]);
      });
      const trace = await db.query<{ payload: Record<string, unknown> }>(
        "select payload from audit.event_log where object_id = $1 and action = 'paiement.second_refuse'",
        [releve.paiement_id],
      );
      assert.equal(trace.rowCount, 1, "le refus laisse sa trace à l'audit");
      assert.equal(trace.rows[0]!.payload["cle"], "refus.paiement.deja_regle");
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.factures where payeur_tenant_id = $1",
          [c.cabinet],
        ),
        avant.factures,
        "toujours UNE facture",
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.paiements_en_double where paiement_id = $1",
          [releve.paiement_id],
        ),
        avant.doubles,
        "aucun argent reçu en trop",
      );
    });
  });

  it("un lien ouvert AVANT le premier paiement, payé ensuite, est reçu : solde du cabinet et audit", async () => {
    await aBlanc(async (db) => {
      const { c, releve } = await unReleve(db);
      await ouvrirUnLien(db, c.expert, releve.paiement_id, "CAB-A");
      await ouvrirUnLien(db, c.expert, releve.paiement_id, "CAB-B");
      await direPaye(db, c.expert, releve.paiement_id, "CAB-A");
      await direPaye(db, c.expert, releve.paiement_id, "CAB-B");

      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.factures where payeur_tenant_id = $1",
          [c.cabinet],
        ),
        1,
        "UNE facture pour le relevé",
      );
      const doubles = await db.query<{ montant: string; reference: string }>(
        "select montant::text, reference from facturation.paiements_en_double where payeur_tenant_id = $1",
        [c.cabinet],
      );
      assert.equal(doubles.rowCount, 1, "l'argent du second lien est un solde du cabinet");
      assert.equal(doubles.rows[0]!.reference, "CAB-B");
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'paiement.trop_percu'",
          [releve.paiement_id],
        ),
        1,
        "et il se dit à l'audit",
      );
    });
  });
});
