/**
 * Recevoir la notification de Flouci — voir `notification-flouci.ts` pour ce
 * qui fait foi. Ce module ne fait que relier la signature vérifiée au chemin
 * ordinaire de vérification d'un paiement.
 *
 * Les réponses : 200 quand il n'y a rien (ou plus rien) à faire, ou que le
 * paiement est vérifié (un paiement inconnu laisse une ligne que la tour lit) ; 401 pour une signature invalide ; 400 pour un corps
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
  /** La relecture du paiement par le serveur, au nom de qui l'a préparé. */
  verifier: (payeur: string, paiementId: string, reference: string) => Promise<unknown>;
  /**
   * Laisse la ligne durable d'une notification que nous ne savons pas rattacher (audit des silences S02,
   * règle R8) ; répond `inconnue` quand la base la compte comme telle, une autre valeur quand le paiement
   * était en fait déjà constaté (rien à faire).
   */
  direInconnue: (paiementId: string, reference: string) => Promise<string | null>;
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
  verifier: (payeur, paiementId, reference) =>
    sousIdentiteDuServeur(payeur, (db) =>
      facturation.verifierPourLeServeur(db, paiementId, reference),
    ),
  direInconnue: async (paiementId, reference) => {
    const { rows } = await horsRlsAuthentificationSeule((db) =>
      db.query<{ r: string | null }>(
        "select public.paiement_notification_inconnue_dire('flouci', $1, $2) as r",
        [paiementId, reference],
      ),
    );
    return rows[0]?.r ?? null;
  },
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
    // Rien à relire : le paiement est déjà constaté sous cette référence (rien à faire), ou nous ne savons
    // pas le rattacher. Le second cas laisse une ligne durable que la tour lit : jamais un `200` muet. Si la
    // trace échoue, on répond 503 et Flouci relance : le fait ne disparaît pas.
    if (!payeur) {
      try {
        const r = await d.direInconnue(n.paiementId, n.reference);
        consigner("paiement.notification", r === "inconnue" ? "refus" : "ok", {
          piece: n.paiementId,
        });
        res.status(200).end();
      } catch (e) {
        const err = e as Error;
        console.error(
          `[paiement] notification flouci : trace impossible (${err.name} ${err.message})`,
        );
        consigner("paiement.notification", "erreur", { piece: n.paiementId });
        res.status(503).end();
      }
      return;
    }
    try {
      await d.verifier(payeur, n.paiementId, n.reference);
      consigner("paiement.notification", "ok", { piece: n.paiementId });
      res.status(200).end();
    } catch (e) {
      const err = e as Error;
      console.error(`[paiement] notification flouci : ${err.name} ${err.message}`);
      consigner("paiement.notification", "erreur", { piece: n.paiementId });
      res.status(503).end();
    }
  };
}

export const recevoirNotificationFlouci = creerLeRecepteur();
