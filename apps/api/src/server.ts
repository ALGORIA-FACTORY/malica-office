/**
 * Le démarrage de l'API.
 *
 * Ce fichier ne connaît qu'une chose : comment mettre l'application à l'écoute,
 * et comment l'arrêter proprement. Les routes vivent dans `app.ts`.
 */

import "dotenv/config";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

import { app } from "./app.ts";
import { faireLesPreparatifs } from "./avant-la-premiere-transaction.ts";
import { fermerLePool, fermerLePoolDuJournal, horsRlsAuthentificationSeule } from "./db.ts";
import { demarrerLaFacturation } from "./facturation/demarrer-la-facturation.ts";
import { demarrerLaReconciliation } from "./facturation/demarrer-la-reconciliation.ts";
import { reglagesDeLaFile } from "./fabrique/travaux.ts";
import { demarrerLeBalayage } from "./malica/lecture/balayage-des-lectures.ts";
import { coureurs } from "./malica/lecture/coureur.ts";
import { demarrerLaNuit } from "./malica/lecture/demarrer-la-nuit.ts";
import { demarrerLesEcheancesQuiApprochent } from "./notifications/demarrer-les-echeances-qui-approchent.ts";
import {
  arreterLeJournal,
  demarrerLeJournal,
  exigerLeFichierDAttente,
} from "./observabilite/journal.ts";
import { demarrerLesAvis } from "./relances/demarrer-les-avis.ts";
import { demarrerLesRappelsDAdresse } from "./relances/demarrer-les-rappels-d-adresse.ts";
import { demarrerLesRelances } from "./relances/demarrer.ts";
import { racine } from "./stockage.ts";

/*
 * Laisser à la seconde famille d'adresses le temps de répondre.
 *
 * `dashscope-intl.aliyuncs.com` — l'œil — publie des adresses IPv4 ET IPv6. Sur
 * un poste derrière Tailscale, les IPv6 sont du NAT64 (`64:ff9b::`) et marchent,
 * tandis que la route IPv4 ne répond pas. Node essaie les deux (`autoSelectFamily`
 * est actif par défaut) mais n'accorde que 250 ms à la première avant de tenter
 * la suivante : trop peu ici, et l'appel remontait « fetch failed ».
 *
 * Mesuré le 4 octobre 2026 sur ce poste : 250 ms → ETIMEDOUT ; 500 ms → la
 * connexion aboutit en 1,4 s. C'est de là que venait la consigne « bun, pas
 * node » des outils du corpus : non pas deux moteurs différents, un quart de
 * seconde.
 *
 * Le réglage ne force AUCUNE famille — il allonge seulement la patience. Une
 * machine sans IPv6 se connecte en IPv4 du premier coup et ne le voit jamais ;
 * une machine sans IPv4 vers cet hôte bascule au lieu d'échouer.
 */
setDefaultAutoSelectFamilyAttemptTimeout(Number(process.env["RESEAU_DELAI_FAMILLE_MS"] ?? 1000));

// La configuration se vérifie au démarrage, pas à la première requête. Une
// racine de stockage absente est une panne d'installation : elle doit empêcher
// l'API de démarrer, comme le fait un secret de jetons manquant.
racine();
// De même pour le fichier d'attente du journal : sans lui, une panne de base
// ferait perdre les traces en silence.
exigerLeFichierDAttente();

// Le calcul lourd d'un module (les lexiques de lecture) se fait maintenant, avant d'écouter :
// la première requête n'a pas à l'attendre dans sa transaction.
faireLesPreparatifs();

// Après ce calcul, jamais avant : il occupe le processus plus longtemps que le délai d'une connexion,
// et la purge du démarrage échouait. Ce qui attend sur disque se rejoue maintenant.
demarrerLeJournal();

// Les relances d'impayé : rien ne part tant que la tour ne les a pas ouvertes.
demarrerLesRelances();
demarrerLesAvis();
demarrerLesRappelsDAdresse();

// La passe de nuit : rien ne se relit tant que la tour ne l'a pas ouverte.
demarrerLaNuit();

// Les lectures qu'une panne ou un redémarrage a laissées en file repartent seules.
const arreterLeBalayage = demarrerLeBalayage(coureurs);

// Les factures mensuelles : rien ne s'émet tant que la tour n'a pas ouvert l'émission.
demarrerLaFacturation();

// L'argent entré chez le prestataire sans que rien ne le dise : interrogé, constaté ou nommé.
demarrerLaReconciliation();

// L'échéance qui approche : une alerte par société et par jour, une seule fois.
demarrerLesEcheancesQuiApprochent();

const port = Number(process.env["PORT"] ?? 3000);
const serveur = app.listen(port, () => {
  console.log(`[api] à l'écoute sur http://localhost:${port}`);
});

/**
 * L'arrêt des lectures de fond : elles finissent dans le délai réglé, ou repartent à la
 * file. Sans base pour dire le délai, rien ne pourrait non plus s'inscrire : on n'attend pas.
 */
async function arreterLesLectures(): Promise<void> {
  arreterLeBalayage();
  const delaiMs = await horsRlsAuthentificationSeule(reglagesDeLaFile).then(
    (r) => r.arretS * 1000,
    () => 0,
  );
  const rendues = await coureurs.arreter(delaiMs);
  if (rendues > 0) console.log(`[api] arrêt : ${rendues} lecture(s) rendue(s) à la file`);
}

let enArret = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (enArret) return;
    enArret = true;
    // Les requêtes en cours finissent, les lectures de fond aussi ou se rendent ; leurs
    // étapes rejoignent le journal, qui se vide en base ou sur disque avant que les
    // connexions ne tombent.
    const requetes = new Promise<void>((fin) => serveur.close(() => fin()));
    void Promise.all([requetes, arreterLesLectures()])
      .then(() => arreterLeJournal())
      .then(() => Promise.all([fermerLePool(), fermerLePoolDuJournal()]))
      .then(() => process.exit(0));
  });
}
