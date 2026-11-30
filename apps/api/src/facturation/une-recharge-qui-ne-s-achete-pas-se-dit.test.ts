/**
 * Une recharge qui ne s'achète pas ou ne s'impute pas se dit (lot S1b, audit des silences S21, R8).
 *
 * Avant : (1) une recharge sans émetteur rendait « rien à payer » (`null`) en disant que « la facture du
 * mois la portera » alors qu'aucune facture ne naît avant paiement ; (2) un paiement de recharge dont
 * la recharge était déjà facturée ailleurs ne s'imputait nulle part, sans une ligne, sans un mot ;
 * (3) une recharge automatique « active » dont le prélèvement n'existe pas (ou plus) ne s'achetait
 * jamais, et le client voyait « active » pendant que ses lectures s'épuisaient. Après : (1) un refus
 * nommé, (2) une ligne à régulariser de la tour avec sa cause, (3) un état « inopérante » dit au
 * titulaire et à la tour, avec sa cause.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne, ouvrirLePerimetrePme, type Decor } from "./decor-de-facture.ts";

const palier = async (db: pg.PoolClient) =>
  (
    await db.query<{ code: string; prix_ht: string }>(
      `select code, prix_ht from ref.recharges
        where effective_from <= current_date and prix_ht > 0
        order by rang, effective_from desc limit 1`,
    )
  ).rows[0]!;

/** Le titulaire du Solo achète une recharge payante (la vraie porte). */
async function acheter(db: pg.PoolClient, d: Decor, code: string): Promise<string> {
  return enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ r: { recharge_id: string } }>(
      "select public.recharge_acheter($1, $2) as r",
      [code, d.tenant],
    );
    return rows[0]!.r.recharge_id;
  });
}

const preparer = (db: pg.PoolClient, d: Decor, recharge: string) =>
  enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ p: { paiement_id: string } | null }>(
      "select public.paiement_recharge_preparer($1) as p",
      [recharge],
    );
    return rows[0]!.p;
  });

describe("une recharge qui ne s'achète pas ou ne s'impute pas", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("sans émetteur, la préparation du paiement est un refus nommé, pas un « rien à payer »", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const p = await palier(db);
      const recharge = await acheter(db, d, p.code);
      // Le périmètre est ouvert (périmètre fermé, la facturation est à l'arrêt : `null`, S1a), puis
      // l'émetteur disparaît entre l'achat et la préparation (désignation retirée).
      await ouvrirLePerimetrePme(db, d);
      await db.query("set local session_replication_role = replica");
      await db.query("delete from facturation.emetteurs");
      await db.query("set local session_replication_role = origin");
      await assert.rejects(
        () => preparer(db, d, recharge),
        /refus\.recharge\.paiement_indisponible/,
        "la recharge ne reste pas offerte en silence",
      );
    });
  });

  it("un paiement de recharge dont la recharge est déjà facturée ailleurs devient une ligne à régulariser", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const p = await palier(db);
      const recharge = await acheter(db, d, p.code);
      const paiement = (await preparer(db, d, recharge))!.paiement_id;
      // Le client ouvre la page de paiement ; la facture manuelle du mois prend ensuite la recharge ; puis il paie.
      await enPersonne(db, d.titulaire, async () => {
        await db.query(
          `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
           select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', 'REF-R', 'https://test.clictopay.com/pay/REF-R', '{}', 'visa') from cgv`,
          [paiement],
        );
      });
      const { rows: f } = await db.query<{ id: string }>(
        "select id from facturation.factures where licence_id = $1 limit 1",
        [d.licence],
      );
      let facture = f[0]?.id;
      if (!facture) {
        await enPersonne(db, d.operateur, async () => {
          await db.query("select facturation.emettre($1, $2::date, 15)", [d.licence, d.mois]);
        });
        facture = (
          await db.query<{ id: string }>(
            "select id from facturation.factures where licence_id = $1 limit 1",
            [d.licence],
          )
        ).rows[0]!.id;
      }
      await db.query(
        "insert into facturation.facture_recharges (facture_id, recharge_id) values ($1, $2) on conflict do nothing",
        [facture, recharge],
      );
      await enPersonne(db, d.titulaire, async () => {
        await db.query(
          `select public.paiement_inscrire($1::uuid, 'paye', 'clictopay', 'REF-R', null,
                    jsonb_build_object('unites_encaissees',
                      (select trunc(v.montant_ttc * power(10::numeric, x.exposant))::bigint::text
                         from facturation.paiements_en_ligne_v v
                         join ref.devises x on x.code = v.devise
                        where v.paiement_id = $1::uuid)))`,
          [paiement],
        );
      });
      const { rows } = await db.query<{ effet: string; cle: string }>(
        `select v.effet, v.cle from facturation.paiements_a_regulariser_ouverts_v v
          where v.paiement_id = $1`,
        [paiement],
      );
      assert.equal(rows.length, 1, "l'argent est entré, la recharge n'a pas pu s'imputer : dit");
      assert.equal(rows[0]!.effet, "recharge");
      assert.equal(rows[0]!.cle, "refus.recharge.deja_facturee");
    });
  });

  it("une recharge automatique active dont le débit n'existe plus est inopérante : le titulaire et la tour le savent", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const p = await palier(db);
      // Le jour où un prestataire débite sans le client, la recharge automatique s'active ...
      await db.query(
        "update facturation.prestataires_paiement set debit_automatique = true where code = 'flouci'",
      );
      await enPersonne(db, d.titulaire, async () => {
        await db.query("select public.recharge_automatique_regler(true, $1, $2, $3)", [
          p.code,
          Number(p.prix_ht),
          d.tenant,
        ]);
      });
      const cause = (db2: pg.PoolClient) =>
        db2
          .query<{ c: string | null }>(
            "select facturation.recharge_automatique_inoperante($1) as c",
            [d.licence],
          )
          .then((r) => r.rows[0]!.c);
      assert.equal(await cause(db), null, "opérante : rien à dire");

      // Les deux décisions naissent dans la même transaction, donc au même `decide_le` : la première est
      // antidatée (sans cela l'ordre `decide_le, id` départagerait au hasard d'un uuid).
      await db.query("set local session_replication_role = replica");
      await db.query(
        "update facturation.recharge_automatique set decide_le = decide_le - interval '1 minute' where licence_id = $1",
        [d.licence],
      );
      await db.query("set local session_replication_role = origin");
      // ... puis le prélèvement se ferme : elle reste « active » mais ne s'achètera plus.
      await db.query(
        "update facturation.prestataires_paiement set debit_automatique = false where code = 'flouci'",
      );
      assert.equal(await cause(db), "refus.recharge.automatique_sans_debit");

      const lu = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ r: { active: boolean; inoperante: string | null } }>(
          `select to_jsonb(x) as r from (
             select a.active, facturation.recharge_automatique_inoperante(facturation.ma_licence($1)) as inoperante
               from facturation.recharge_automatique a where a.licence_id = $2
              order by a.decide_le desc, a.id desc limit 1) x`,
          [d.tenant, d.licence],
        );
        return rows[0]!.r;
      });
      assert.equal(lu.active, true);
      assert.equal(lu.inoperante, "refus.recharge.automatique_sans_debit");

      const tour = await enPersonne(
        db,
        d.operateur,
        async () =>
          (
            await db.query<{ objet_id: string; cle_du_refus: string }>(
              "select * from plateforme.a_traiter() where famille = 'recharge_automatique_inoperante'",
            )
          ).rows,
      );
      const ligne = tour.find((l) => l.objet_id === d.licence);
      assert.ok(ligne, "la tour la liste");
      assert.equal(ligne.cle_du_refus, "refus.recharge.automatique_sans_debit");

      // Arrêtée par le titulaire : plus rien à dire.
      await enPersonne(db, d.titulaire, async () => {
        await db.query("select public.recharge_automatique_regler(false, null, null, $1)", [
          d.tenant,
        ]);
      });
      assert.equal(await cause(db), null);
    });
  });
});
