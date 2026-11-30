/**
 * Recevoir la notification de Flouci — voir `notification-flouci.ts` pour ce
 * qui fait foi. Ce module ne fait que relier la signature vérifiée au chemin
 * ordinaire de vérification d'un paiement.
 *
 * Les réponses : 200 quand il n'y a rien (ou plus rien) à faire, ou que le
 * paiement est vérifié ; 401 pour une signature invalide ; 400 pour un corps
 * illisible ; 503 quand la vérification n'a pas pu aboutir — Flouci relance
 * alors, jusqu'à cinq fois. Aucune réponse ne dit l'état du paiement.
 */
import type { Request, Response } from "express";

import { horsRlsAuthentificationSeule, sousIdentiteDuServeur } from "../db.ts";
import { facturation } from "../depots/facturation.ts";
import { consigner } from "../observabilite/journal.ts";
import { lireNotification, signatureFlouciValide } from "./notification-flouci.ts";

/** Pourquoi une notification est rejetée : la liste fermée que la base accepte (S25). */
export type RaisonDeRejet = "cle_absente" | "signature_invalide" | "corps_illisible";

/** Compte le rejet en base (la tour alerte au-delà du seuil) : jamais le corps ni la signature. */
async function noterEnBase(raison: RaisonDeRejet): Promise<void> {
  await horsRlsAuthentificationSeule((db) =>
    db.query("select facturation.notification_rejet_noter($1)", [raison]),
  );
}

export interface Dependances {
  noter: (raison: RaisonDeRejet) => Promise<void>;
  /** Le payeur d'un paiement encore à relire sous cette référence ; `null` : rien à faire. */
  payeurARelire: (paiementId: string, reference: string) => Promise<string | null>;
  /** La vérification ordinaire d'un paiement, sous l'identité de son payeur. */
  verifier: (payeur: string, paiementId: string) => Promise<unknown>;
}

const PAR_DEFAUT: Dependances = {
  noter: noterEnBase,
  payeurARelire: async (paiementId, reference) => {
    const { rows } = await horsRlsAuthentificationSeule((db) =>
      db.query<{ u: string | null }>(
        "select public.paiement_payeur_a_relire($1, 'flouci', $2) as u",
        [paiementId, reference],
      ),
    );
    return rows[0]?.u ?? null;
  },
  verifier: (payeur, paiementId) =>
    sousIdentiteDuServeur(payeur, (db) => facturation.verifierPaiement(db, paiementId)),
};

/**
 * Le récepteur, ses dépendances injectables (les épreuves y mettent un compteur, leur transaction).
 * Un rejet est compté et consigné ; si le compte lui-même échoue, on le dit au journal et la réponse
 * reste celle d'avant.
 */
export function creerLeRecepteur(dependances: Partial<Dependances> = {}) {
  const d: Dependances = { ...PAR_DEFAUT, ...dependances };
  const rejeter = async (res: Response, statut: number, raison: RaisonDeRejet) => {
    consigner("paiement_notification", "refus", { detail: { raison } });
    try {
      await d.noter(raison);
    } catch (e) {
      console.error(
        `[paiement] rejet de notification non compté (${raison}) : ${e instanceof Error ? e.message : e}`,
      );
    }
    res.status(statut).end();
  };

  return async function recevoirNotificationFlouci(req: Request, res: Response): Promise<void> {
    const cle = process.env["FLOUCI_CLE_PRIVEE"]?.trim();
    if (!cle) {
      // Sans clé, aucune notification ne peut être crue : on le dit, et Flouci relance.
      console.error(
        "[paiement] notification flouci reçue, FLOUCI_CLE_PRIVEE absente : refusée (503)",
      );
      await rejeter(res, 503, "cle_absente");
      return;
    }
    const corps = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!signatureFlouciValide(req.get("x-flouci-signature"), corps, cle)) {
      await rejeter(res, 401, "signature_invalide");
      return;
    }
    const n = lireNotification(corps);
    if (!n) {
      await rejeter(res, 400, "corps_illisible");
      return;
    }
    const payeur = await d.payeurARelire(n.paiementId, n.reference);
    // Déjà constaté, ou inconnu sous cette référence : rien à faire, et Flouci
    // n'a pas à relancer.
    if (!payeur) {
      console.warn(
        `[paiement] notification flouci pour le paiement ${n.paiementId} : déjà constaté ou référence inconnue, rien à faire`,
      );
      res.status(200).end();
      return;
    }
    try {
      await d.verifier(payeur, n.paiementId);
      res.status(200).end();
    } catch (e) {
      const err = e as Error;
      console.error(`[paiement] notification flouci : ${err.name} ${err.message}`);
      res.status(503).end();
    }
  };
}

export const recevoirNotificationFlouci = creerLeRecepteur();
