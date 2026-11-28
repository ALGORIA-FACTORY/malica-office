/**
 * Les gestes d'une demande à payer, passés par les VRAIES portes sous l'identité de qui les
 * fait : demander une offre, ouvrir le lien chez le prestataire, confirmer le paiement, lire ce
 * qui est dû. Partagés par les épreuves de la facture née au paiement, pour qu'aucune ne
 * recopie l'autre.
 */
import assert from "node:assert/strict";

import type pg from "pg";

import { enPersonne, payerEnLigne } from "./decor-de-facture.ts";

/** Qui paie : le titulaire de la licence (un décor de facture, ou une PME d'avance). */
type Payeur = { titulaire: string; tenant: string };

export interface Demande {
  paiement_id: string;
  ttc: string;
}

/** La demande due encore ouverte de la licence, s'il y en a une. */
export async function demandeDue(db: pg.PoolClient, licence: string): Promise<Demande | undefined> {
  await db.query("reset role");
  const { rows } = await db.query<Demande>(
    "select d.paiement_id, d.montant_ttc::text as ttc from facturation.demande_due_ouverte($1) d",
    [licence],
  );
  return rows[0];
}

/** Le titulaire demande une offre, par la vraie porte. */
export async function demander(db: pg.PoolClient, d: Payeur, offre: string): Promise<Demande> {
  const r = await enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{
      r: { paiement: { paiement_id: string; montant_ttc: string } };
    }>("select public.forfait_demander($1, $2) as r", [offre, d.tenant]);
    return rows[0]!.r;
  });
  assert.ok(r.paiement, `${offre} se paie`);
  return { paiement_id: r.paiement.paiement_id, ttc: r.paiement.montant_ttc };
}

/** La page de paiement s'ouvre chez le prestataire (le lien existe, rien n'est payé). */
export async function ouvrirLeLien(
  db: pg.PoolClient,
  d: Payeur,
  paiement: string,
  reference: string,
) {
  await enPersonne(db, d.titulaire, async () => {
    await db.query(
      `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
       select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', $2,
                'https://test.clictopay.com/pay/' || $2, '{}', 'visa') from cgv`,
      [paiement, reference],
    );
  });
}

/** Le prestataire confirme, sur le lien déjà ouvert, le montant exact du paiement. */
export async function confirmer(db: pg.PoolClient, d: Payeur, paiement: string, reference: string) {
  await enPersonne(db, d.titulaire, async () => {
    await db.query(
      `select public.paiement_inscrire($1::uuid, 'paye', 'clictopay', $2, null,
                jsonb_build_object('unites_encaissees',
                  (select trunc(v.montant_ttc * power(10::numeric, x.exposant))::bigint::text
                     from facturation.paiements_en_ligne_v v
                     join ref.devises x on x.code = v.devise
                    where v.paiement_id = $1::uuid)))`,
      [paiement, reference],
    );
  });
  await db.query("reset role");
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
}

export async function payer(db: pg.PoolClient, d: Payeur, paiement: string, reference = "REF-1") {
  await payerEnLigne(db, d.titulaire, paiement, reference);
  await db.query("reset role");
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
}
