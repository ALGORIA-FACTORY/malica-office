/**
 * Le décor des épreuves de la facture figée et de l'avoir : une PME qui a payé sa première
 * période, donc une facture émise (avec sa ligne et son encaissement), et un opérateur de la
 * tour. Rien n'est écrit en dur : la facture naît du flux ordinaire (robot, demande, paiement).
 */
import type pg from "pg";

import {
  enPersonne,
  facturesDuTitulaire,
  jourDe,
  payerLesDus,
  regler,
  socle,
  unePme,
  type Facture,
  type Pme,
  type Socle,
} from "./decor-d-avance.ts";

export interface FactureEmise {
  s: Socle;
  pme: Pme;
  facture: Facture;
}

/** Une PME née il y a trois jours, qui a payé ce que la base lui a demandé : une facture émise. */
export async function uneFactureEmise(db: pg.PoolClient): Promise<FactureEmise> {
  const s = await socle(db);
  await regler(db, s, "pme", true);
  const pme = await unePme(db, await jourDe(db, -3));
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  await payerLesDus(db);
  const factures = await facturesDuTitulaire(db, pme.licence);
  if (factures.length === 0) throw new Error("le décor : aucune facture émise");
  return { s, pme, facture: factures[0]! };
}

/** Un geste de la tour, sous l'opérateur ; on revient ensuite au propriétaire de la base. */
export async function enTour<T>(
  db: pg.PoolClient,
  operateur: string,
  geste: () => Promise<T>,
): Promise<T> {
  await enPersonne(db, operateur);
  try {
    return await geste();
  } finally {
    await db.query("reset role");
  }
}

/** Ce que la porte de l'avoir rend. */
export interface AvoirRendu {
  avoir_id: string;
  numero: string;
  montant_ht: number;
  montant_tva: number;
  montant_ttc: number;
  timbre_rendu: number;
  a_crediter_aussi: { numero: string; montant_ht: string } | null;
  /** La facture corrigée née avec l'avoir ; ou, s'il manque de l'argent, ce que le client doit régler. */
  nouvelle?: { facture_id: string; numero: string; montant_ttc: string };
  a_regler?: string;
}

/** Les réponses de la tour ; par défaut, un geste : l'erreur n'est pas la nôtre et l'abonnement continue. */
export interface Choix {
  erreur?: boolean | null;
  suite?: string | null;
  arretLe?: string | null;
  correction?: { offre?: string; places?: number; societes?: number } | null;
}

/** Un avoir par la porte de la tour ; `montantHt` absent : tout ce que le choix permet. */
export const unAvoir = (
  db: pg.PoolClient,
  operateur: string,
  facture: string,
  raison: string,
  montantHt: number | null = null,
  choix: Choix = {},
): Promise<AvoirRendu> =>
  enTour(
    db,
    operateur,
    async () =>
      (
        await db.query<{ r: AvoirRendu }>(
          "select plateforme.avoir_emettre($1, $2, $3::numeric, $4, $5, $6::date, $7::jsonb) as r",
          [
            facture,
            raison,
            montantHt,
            choix.erreur === undefined ? false : choix.erreur,
            choix.suite === undefined ? "geste" : choix.suite,
            choix.arretLe ?? null,
            choix.correction ? JSON.stringify(choix.correction) : null,
          ],
        )
      ).rows[0]!.r,
  );

/** Le code SQLSTATE et le message d'un refus, ou `null` si la requête a réussi (annulée). */
export async function refus(
  db: pg.PoolClient,
  sql: string,
  valeurs: unknown[] = [],
): Promise<{ code: string; message: string } | null> {
  await db.query("savepoint essai");
  try {
    await db.query(sql, valeurs);
    await db.query("rollback to savepoint essai");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint essai");
    const err = e as { code?: string; message?: string };
    return { code: err.code ?? "", message: err.message ?? "" };
  }
}
