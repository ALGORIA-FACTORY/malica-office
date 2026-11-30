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

export async function recevoirNotificationFlouci(req: Request, res: Response): Promise<void> {
  const cle = process.env["FLOUCI_CLE_PRIVEE"]?.trim();
  if (!cle) {
    // Sans clé, aucune notification ne peut être crue : on le dit, et Flouci relance.
    console.error(
      "[paiement] notification flouci reçue, FLOUCI_CLE_PRIVEE absente : refusée (503)",
    );
    res.status(503).end();
    return;
  }
  const corps = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!signatureFlouciValide(req.get("x-flouci-signature"), corps, cle)) {
    res.status(401).end();
    return;
  }
  const n = lireNotification(corps);
  if (!n) {
    res.status(400).end();
    return;
  }
  const { rows } = await horsRlsAuthentificationSeule((db) =>
    db.query<{ u: string | null }>(
      "select public.paiement_payeur_a_relire($1, 'flouci', $2) as u",
      [n.paiementId, n.reference],
    ),
  );
  const payeur = rows[0]?.u ?? null;
  // Rien à relire : le paiement est déjà constaté sous cette référence (rien à faire), ou nous ne savons pas
  // le rattacher. Le second cas laisse une ligne durable que la tour lit (audit des silences S02, règle R8) :
  // jamais un `200` muet. Si la trace échoue, on répond 503 et Flouci relance : le fait ne disparaît pas.
  if (!payeur) {
    try {
      const { rows: t } = await horsRlsAuthentificationSeule((db) =>
        db.query<{ r: string }>(
          "select public.paiement_notification_inconnue_dire('flouci', $1, $2) as r",
          [n.paiementId, n.reference],
        ),
      );
      const issue = t[0]?.r === "inconnue" ? "refus" : "ok";
      consigner("paiement.notification", issue, { piece: n.paiementId });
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
    await sousIdentiteDuServeur(payeur, (db) => facturation.verifierPaiement(db, n.paiementId));
    consigner("paiement.notification", "ok", { piece: n.paiementId });
    res.status(200).end();
  } catch (e) {
    const err = e as Error;
    console.error(`[paiement] notification flouci : ${err.name} ${err.message}`);
    consigner("paiement.notification", "erreur", { piece: n.paiementId });
    res.status(503).end();
  }
}
