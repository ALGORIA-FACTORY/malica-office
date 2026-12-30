/**
 * Cesser d'écouter sans se laisser retenir.
 *
 * `close()` attend la fin de chaque connexion ouverte. Un client qui garde la sienne et enchaîne
 * ses appels sans pause la prolongeait donc à chaque réponse. À partir d'ici, toute réponse dit
 * « Connection: close » : la demande reçue est servie en entier, puis la connexion se ferme.
 */
import type { IncomingMessage, Server, ServerResponse } from "node:http";

export function arreterLEcoute(serveur: Server): Promise<void> {
  // En tête de file : l'en-tête se pose avant que l'application ne réponde.
  serveur.prependListener("request", (_demande: IncomingMessage, reponse: ServerResponse) => {
    reponse.setHeader("Connection", "close");
  });
  return new Promise((fin) => serveur.close(() => fin()));
}
