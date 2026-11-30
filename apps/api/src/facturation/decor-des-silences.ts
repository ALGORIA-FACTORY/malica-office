/**
 * Le décor des épreuves des silences que le lot S1a referme (audit des silences S02, S07 à S12,
 * S15 ; règle R8) : la liste de la tour, une PME dont le dossier est fermé pour impayé, un relevé
 * de comptabilité à encaisser. Partagé pour qu'aucune épreuve ne recopie l'autre.
 */
import assert from "node:assert/strict";

import type pg from "pg";

import {
  aBlanc,
  enPersonne as enPersonneSansRetour,
  jourDe,
  passer,
  regler,
  socle,
  unePme,
  type Pme,
  type Socle,
} from "./decor-d-avance.ts";
import { enTour, refus } from "./decor-d-un-avoir.ts";
import {
  decor,
  releveDuCabinet,
  uneComptabilite,
  type Comptabilite,
  type Decor,
} from "./decor-de-facture.ts";

export { aBlanc, enTour, jourDe, passer, refus, regler, socle, unePme };

/** Une ligne de `plateforme.a_traiter()`. */
export interface DeLaTour {
  famille: string;
  objet_id: string;
  societe: string | null;
  montant: string | null;
  devise: string | null;
  depuis: string | null;
  cle_du_refus: string | null;
  porte: string | null;
}

/** Tout ce qui attend une personne, lu par l'opérateur. */
export const laTour = (db: pg.PoolClient, operateur: string) =>
  enTour(
    db,
    operateur,
    async () => (await db.query<DeLaTour>("select * from plateforme.a_traiter()")).rows,
  );

/** Les lignes de la tour d'une famille. */
export const laFamille = async (db: pg.PoolClient, operateur: string, famille: string) =>
  (await laTour(db, operateur)).filter((t) => t.famille === famille);

/** Un geste de la tour : l'appel d'une porte sous l'opérateur, à l'unité près. */
export const porte = <T>(db: pg.PoolClient, operateur: string, sql: string, valeurs: unknown[]) =>
  enTour(db, operateur, async () => (await db.query<{ r: T }>(sql, valeurs)).rows[0]!.r);

/** Les délais de la tour : 14 jours de renouvellement, 14 puis 30 pour un relevé. */
export async function reglerLAbonnement(db: pg.PoolClient, s: Socle): Promise<void> {
  await enPersonneSansRetour(db, s.operateur);
  await db.query(
    `select plateforme.abonnement_regler(1::smallint, true, 2::smallint, 0::smallint,
              14::smallint, 14::smallint, 30::smallint, 'Épreuve : délais de la tour')`,
  );
  await db.query("reset role");
}

export interface PmeFermee {
  s: Socle;
  pme: Pme;
  demande: string;
  paiement: string;
  ttc: string;
  fermeLe: string;
}

/**
 * Une PME née il y a vingt jours, dont la première période est due depuis, jamais payée : le délai
 * de la tour (14 jours) est passé, son dossier est fermé pour impayé.
 */
export async function unePmeFermeePourImpaye(db: pg.PoolClient): Promise<PmeFermee> {
  const s = await socle(db);
  await regler(db, s, "pme", true);
  await reglerLAbonnement(db, s);
  const ancre = await jourDe(db, -20);
  const pme = await unePme(db, ancre, "solo");
  await passer(db, ancre);
  await db.query("reset role");
  const { rows } = await db.query<{
    demande_id: string;
    paiement_id: string;
    ttc: string;
    f: string;
  }>(
    `select demande_id, paiement_id, montant_ttc::text as ttc, ferme_le::text as f
       from facturation.demande_due_ouverte($1)`,
    [pme.licence],
  );
  const d = rows[0];
  if (!d) throw new Error("le décor : aucune demande due n'est née");
  return { s, pme, demande: d.demande_id, paiement: d.paiement_id, ttc: d.ttc, fermeLe: d.f };
}

/** Le dossier d'une société est-il ouvert ? (`app.licence_active`, lu sans personne derrière.) */
export async function dossierOuvert(db: pg.PoolClient, tenant: string): Promise<boolean> {
  await db.query("reset role");
  const { rows } = await db.query<{ a: boolean }>("select app.licence_active($1) as a", [tenant]);
  return rows[0]!.a;
}

export interface UnReleve {
  d: Decor;
  c: Comptabilite;
  releve: string;
  paiement: string;
  ttc: string;
}

/** Une comptabilité, son client, et le relevé de novembre établi, à encaisser. */
export async function unReleveAEncaisser(db: pg.PoolClient): Promise<UnReleve> {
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
  const r = await releveDuCabinet(db, c.cabinet, "2026-11-01", d.operateur);
  await db.query("reset role");
  const { rows } = await db.query<{ ttc: string }>(
    "select montant_ttc::text as ttc from facturation.releves_cabinet where id = $1",
    [r.releve_id],
  );
  return { d, c, releve: r.releve_id, paiement: r.paiement_id, ttc: rows[0]!.ttc };
}

/**
 * Un geste qui doit être refusé, par la clé attendue : `qui` l'essaie (ou le rôle courant, si `null`),
 * la transaction et le rôle sont rétablis ensuite, que le geste ait été refusé ou non.
 */
export async function refuser(
  db: pg.PoolClient,
  qui: string | null,
  sql: string,
  valeurs: unknown[],
  motif: RegExp,
): Promise<void> {
  if (qui) await enPersonneSansRetour(db, qui);
  await db.query("savepoint refuser");
  let message = "(accepté)";
  try {
    await db.query(sql, valeurs);
  } catch (e) {
    message = (e as Error).message;
  }
  await db.query("rollback to savepoint refuser");
  await db.query("reset role");
  assert.match(message, motif);
}

/** Un cabinet payeur depuis le 20 octobre 2026, jamais relevé ; le robot (fenêtre : 1 mois) passe deux mois plus tard. */
export async function unCabinetEnRetard(db: pg.PoolClient) {
  const s: Socle = await socle(db);
  await regler(db, s, "cabinets", true, 1);
  // L'offre « solo » n'a de règle de cabinet que depuis le 19 octobre 2026 (et son référentiel de numéro depuis le 20) : le cabinet paie depuis le 20 octobre, et le robot ne passe que deux mois pleins plus tard (octobre et novembre sont alors sautés).
  // jour, et le robot ne passe que deux mois pleins plus tard (octobre et novembre sont alors sautés).
  const depuis = "2026-10-20";
  const d = await decor(db, "solo", depuis);
  const c = await uneComptabilite(db, d);
  await db.query(
    `insert into facturation.acces
       (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
        propose_le, propose_par, repondu_le, repondu_par, effet_du)
     values ($1, $2, 'cabinet', $3, 'solo', (ref.offre_a('solo', $6::date)).effective_from,
             'actif', $6::date, $4, $6::date, $5, $6::date)`,
    [d.tenant, d.licence, c.cabinet, c.expert, d.titulaire, depuis],
  );
  const { rows: j } = await db.query<{ j: string }>(
    "select (date_trunc('month', current_date) + interval '2 months 4 days')::date::text as j",
  );
  const jour = j[0]!.j;
  await passer(db, jour);
  return { s, d, c, jour, depuis };
}

export const compter = async (db: pg.PoolClient, sql: string, valeurs: unknown[] = []) =>
  Number((await db.query<{ n: string }>(sql, valeurs)).rows[0]!.n);
