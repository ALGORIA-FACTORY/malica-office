/**
 * La limite de débit par APPELANT des portes qui travaillent (`/rpc`, `/malica`).
 *
 * Les `rateLimit` de `app.ts` ne couvraient que les portes d'entrée
 * (`/auth/*`) et la notification Flouci : une session valide, ou une clé
 * d'API, pouvait appeler `/rpc` sans mesure. Celle-ci s'applique APRÈS
 * l'identité, parce que la clé est l'identité.
 *
 *   - clé d'API  → `cle:<id de la clé>` (une clé volée ne vide pas le quota de
 *     la personne qui l'a créée, ni celui des autres clés du cabinet) ;
 *   - session    → `personne:<id>` (changer d'adresse IP n'y change rien) ;
 *   - sans rien  → l'adresse IP (réduite à son préfixe pour IPv6) : un repli,
 *     jamais le cas courant puisque l'identité est exigée avant.
 *
 * La borne est celle d'une MINUTE glissante par fenêtre fixe, réglable par
 * l'environnement comme les autres limites du serveur (`AUTH_*`) ; un réglage
 * absent ou invalide retombe sur la valeur par défaut — jamais sur « sans
 * limite ». Les défauts laissent large le débit d'un écran qui charge dix
 * listes d'un coup : ils bornent un script, pas une personne. Ils n'ont PAS
 * été mesurés sur le trafic réel du pilote : à régler d'après les journaux.
 *
 * Le refus est une CLÉ (`refus.debit.trop_d_appels`), que l'écran dit dans la
 * langue de la personne, avec `Retry-After`. Il ne dit rien de la mécanique.
 */

import type { Request, RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

/** La clé du refus, traduite en fr/en/ar dans `@malica/socle/messages`. */
export const REFUS_TROP_D_APPELS = "refus.debit.trop_d_appels";

/** Un entier strictement positif lu dans l'environnement, sinon le défaut. */
export function entierDeLEnvironnement(
  nom: string,
  parDefaut: number,
  env: Record<string, string | undefined> = process.env,
): number {
  const brut = env[nom]?.trim();
  if (!brut || !/^\d+$/.test(brut)) return parDefaut;
  const n = Number(brut);
  return Number.isSafeInteger(n) && n > 0 ? n : parDefaut;
}

/** Qui appelle : la clé d'API, sinon la personne, sinon l'adresse. */
export function cleDeLAppelant(req: Request): string {
  if (req.cleApi) return `cle:${req.cleApi.id}`;
  if (req.utilisateur) return `personne:${req.utilisateur.id}`;
  return `ip:${ipKeyGenerator(req.ip ?? "inconnue")}`;
}

/**
 * Une limite par appelant. `porte` donne son nom au compteur : `/rpc` et
 * `/malica` ne partagent pas le leur.
 */
export function limiteParAppelant(options: {
  porte: string;
  parMinute: number;
  fenetreMs?: number;
}): RequestHandler {
  return rateLimit({
    windowMs: options.fenetreMs ?? 60_000,
    limit: options.parMinute,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `${options.porte}:${cleDeLAppelant(req)}`,
    // Les clés IPv6 sont réduites par `cleDeLAppelant` : la garde de la
    // bibliothèque ne peut pas le voir à travers le préfixe de la porte.
    validate: { keyGeneratorIpFallback: false },
    message: { erreur: REFUS_TROP_D_APPELS },
  });
}
