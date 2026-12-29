/**
 * Le décor des avantages de la tour : accorder, lire ce qui est dû, passer un jour. Partagé pour
 * qu'aucune épreuve ne recopie l'autre.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type pg from "pg";

import { auJourDeLaPlateforme, payerLesDus, type Pme } from "./decor-d-avance.ts";
import {
  dossierOuvert,
  enTour,
  jourDe,
  passer,
  porte,
  regler,
  reglerLAbonnement,
  socle,
  unePme,
} from "./decor-des-silences.ts";

export interface Effet {
  du: string;
  au: string;
  offerte: string | null;
  couvert_au: string | null;
  a_payer_le: string;
  lectures: number | null;
  comptabilite: string | null;
  couvert_par: string | null;
  retiree: { ttc: string; devise: string } | null;
}
interface Ligne {
  licence: string;
  ok: boolean;
  effet?: Effet & { avant?: string | number; apres?: string | number };
  refus?: string;
}

export const accorder = (
  db: pg.PoolClient,
  qui: string,
  licences: string[],
  geste: string,
  valeurs: Record<string, unknown>,
  essai = false,
  motif = "Geste commercial",
  envoi: string = randomUUID(),
) =>
  porte<Ligne[]>(
    db,
    qui,
    "select plateforme.avantages_accorder($1::uuid[], $2, $3::jsonb, $4, $5, $6) as r",
    [licences, geste, JSON.stringify(valeurs), motif, essai, envoi],
  );

export const offrir = async (
  db: pg.PoolClient,
  qui: string,
  licence: string,
  valeurs: Record<string, unknown>,
  geste = "offrir",
): Promise<Effet> => {
  const [l] = await accorder(db, qui, [licence], geste, valeurs);
  assert.equal(l?.ok, true, `accordé (${l?.refus})`);
  return l!.effet!;
};

export const due = async (db: pg.PoolClient, licence: string) => {
  await db.query("reset role");
  const { rows } = await db.query<{ ttc: string; due_depuis: string; du: string; offre: string }>(
    `select d.montant_ttc::text as ttc, d.due_depuis::text, m.devis -> 'periode' ->> 'du' as du,
            m.devis ->> 'offre' as offre
       from facturation.demande_due_ouverte($1) d
       join facturation.montees_demandees m on m.id = d.demande_id`,
    [licence],
  );
  return rows[0] ?? null;
};

/** La demande de paiement d'une place ou d'une société en plus : ouverte, sans être une dette. */
export const enPlus = async (db: pg.PoolClient, licence: string) => {
  await db.query("reset role");
  const { rows } = await db.query<{ paiement: string; ttc: string; ht: string }>(
    `select paiement_id as paiement, montant_ttc::text as ttc, devis ->> 'ht' as ht
       from facturation.demande_ouverte($1) where due_depuis is null and devis ? 'capacite'`,
    [licence],
  );
  return rows[0] ?? null;
};

export const plus = async (db: pg.PoolClient, jour: string, intervalle: string) =>
  (
    await db.query<{ j: string }>("select ($1::date + $2::interval)::date::text as j", [
      jour,
      intervalle,
    ])
  ).rows[0]!.j;

/** Le passage du robot, la plateforme étant à ce jour. */
export const passerLe = (db: pg.PoolClient, jour: string) =>
  auJourDeLaPlateforme(db, jour, () => passer(db, jour));

export const ouvertLe = (db: pg.PoolClient, tenant: string, jour: string) =>
  auJourDeLaPlateforme(db, jour, () => dossierOuvert(db, tenant));

export const droits = async (db: pg.PoolClient, p: Pme): Promise<number> => {
  const r = await enTour(db, p.titulaire, () =>
    db.query<{ n: number }>("select lectures_droit as n from public.mon_forfait($1)", [p.tenant]),
  );
  return r.rows[0]!.n;
};

/**
 * Les lectures du mois d'avant, non utilisées, que `droits` compte en plus de l'offre : zéro
 * pour une licence née ce mois-ci. Le décor fait naître la sienne vingt jours plus tôt : en début
 * de mois, il y en a.
 */
export const reportees = async (db: pg.PoolClient, p: Pme): Promise<number> => {
  await db.query("reset role");
  const r = await db.query<{ n: number }>(
    "select facturation.report_de($1, date_trunc('month', current_date)::date) as n",
    [p.licence],
  );
  return r.rows[0]!.n;
};

/** Une PME dont la période d'aujourd'hui est payée : rend la fin (exclue) de cette période. */
export async function unePmeAJour(db: pg.PoolClient, offre = "solo") {
  const s = await socle(db);
  await regler(db, s, "pme", true);
  await reglerLAbonnement(db, s);
  const jour = await jourDe(db);
  const pme = await unePme(db, jour, offre);
  await passer(db, jour);
  await payerLesDus(db);
  await db.query("reset role");
  const { rows } = await db.query<{ fin: string }>(
    "select max(au_exclu)::text as fin from facturation.periodes_payees where licence_id = $1",
    [pme.licence],
  );
  return { s, pme, jour, fin: rows[0]!.fin };
}

export const etatPaye = async (db: pg.PoolClient, licence: string) =>
  JSON.stringify(
    (
      await db.query(
        `select (select jsonb_agg(to_jsonb(f) order by f.id) from facturation.factures f where f.licence_id = $1) as f,
                (select jsonb_agg(to_jsonb(p) order by p.id) from facturation.periodes_payees p where p.licence_id = $1) as p`,
        [licence],
      )
    ).rows[0],
  );
