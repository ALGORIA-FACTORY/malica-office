/**
 * Un client qui garde sa connexion et enchaîne ses appels sans pause ne retient pas l'arrêt :
 * chaque demande reçue est servie, puis la connexion se ferme.
 */
import assert from "node:assert/strict";
import { Agent, createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { setTimeout as attendre } from "node:timers/promises";

import { arreterLEcoute } from "./arreter-l-ecoute.ts";

test("l'arrêt sert la demande reçue et ne se laisse pas retenir", async () => {
  // L'arrêt se demande pendant qu'une demande attend sa réponse : elle doit être servie.
  const AVANT_L_ARRET = 5;
  let recues = 0;
  let arret: Promise<void> | undefined;
  const serveur = createServer((_demande, reponse) => {
    recues += 1;
    if (recues === AVANT_L_ARRET) arret = arreterLEcoute(serveur);
    setTimeout(() => reponse.end("servi"), 5);
  });
  await new Promise<void>((pret) => serveur.listen(0, "127.0.0.1", pret));
  const { port } = serveur.address() as AddressInfo;
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  const appeler = () =>
    new Promise<string>((fin, echec) => {
      get({ host: "127.0.0.1", port, agent }, (reponse) => {
        let corps = "";
        reponse.setEncoding("utf8");
        reponse.on("data", (bout: string) => (corps += bout));
        reponse.on("end", () => fin(corps));
        reponse.on("error", echec);
      }).on("error", echec);
    });

  // Sans pause, jusqu'à ce que plus personne n'écoute.
  const servies: string[] = [];
  let continuer = true;
  const client = (async () => {
    while (continuer) servies.push(await appeler());
  })().catch(() => undefined);

  while (arret === undefined) await attendre(1);
  const aTemps = await Promise.race([arret.then(() => true), attendre(2000, false)]);
  continuer = false;
  serveur.closeAllConnections();
  await Promise.all([client, arret]);
  agent.destroy();

  assert.equal(aTemps, true, "l'arrêt est resté suspendu au client");
  assert.ok(servies.length >= AVANT_L_ARRET, "la demande en cours à l'arrêt doit être servie");
  assert.ok(servies.every((corps) => corps === "servi"));
});
