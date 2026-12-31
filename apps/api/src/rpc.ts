/**
 * Le transport — une seule route pour tous les dépôts.
 *
 * Pourquoi pas une API REST. Le contrat existe déjà : `ports/repositories.ts`
 * définit dix dépôts et soixante-douze méthodes, typés, conçus comme la
 * frontière du domaine. Inventer une centaine d'endpoints REST par-dessus
 * dessinerait une seconde frontière, moins bonne, qu'il faudrait tenir alignée
 * sur la première à chaque évolution.
 *
 * On expose donc le contrat tel quel. Le navigateur n'a plus qu'un adaptateur
 * générique à écrire au lieu de dix, et un port ajouté demain n'exige aucune
 * route nouvelle.
 *
 * Ce que cette route ne fait pas : les téléversements de fichiers. Un flux
 * binaire n'a pas sa place dans un appel JSON — il aura son propre chemin.
 */

import type { Requete } from "./db.ts";
import { acces } from "./depots/acces.ts";
import { activites } from "./depots/activites.ts";
import { banque } from "./depots/banque.ts";
import { capture } from "./depots/capture.ts";
import { charges } from "./depots/charges.ts";
import { collab } from "./depots/collab.ts";
import { conseil } from "./depots/conseil.ts";
import { conversations } from "./depots/conversations.ts";
import { corpus } from "./depots/corpus.ts";
import { honoraires } from "./depots/honoraires.ts";
import { exports } from "./depots/exports.ts";
import { fabrique } from "./depots/fabrique.ts";
import { facturation } from "./depots/facturation.ts";
import { identite } from "./depots/identite.ts";
import { journal } from "./depots/journal.ts";
import { journalDuJour } from "./depots/journal-du-jour.ts";
import { immo } from "./depots/immo.ts";
import { integrations } from "./depots/integrations.ts";
import { office } from "./depots/office.ts";
import { parametrage } from "./depots/parametrage.ts";
import { rapprochement } from "./depots/rapprochement.ts";
import { referentiel } from "./depots/referentiel.ts";
import { refusMetier } from "./depots/refus-metier.ts";
import { signalements } from "./depots/signalements.ts";
import { stocks } from "./depots/stocks.ts";
import { supervision } from "./depots/supervision.ts";
import { tiers } from "./depots/tiers.ts";
import { tour } from "./depots/tour.ts";
import { gesteDe, noterLaPieceDuGeste } from "./observabilite/gestes.ts";
import { detailTechnique, introuvableLisible, refusLisible } from "./refus.ts";
import { noterLesAudits, traceCourante } from "./observabilite/trace.ts";

/**
 * Le registre. Chaque méthode reçoit la connexion déjà placée sous l'identité
 * de l'appelant : aucune n'a à connaître l'authentification, et aucune ne peut
 * l'oublier.
 */
const DEPOTS = {
  acces,
  activites,
  banque,
  capture,
  charges,
  collab,
  conseil,
  conversations,
  corpus,
  honoraires,
  exports,
  fabrique,
  facturation,
  identite,
  immo,
  integrations,
  journal,
  journalDuJour,
  office,
  parametrage,
  rapprochement,
  referentiel,
  signalements,
  stocks,
  supervision,
  tiers,
  tour,
} as const;

type NomDepot = keyof typeof DEPOTS;

/**
 * Les méthodes que seul le serveur appelle — jamais un navigateur, ni une clé.
 *
 * Campagne de validation du 21 octobre 2026 (ANO-002, critique) : le dépôt
 * `capture` était servi tel quel sur `/rpc`. Une PME appelait elle-même
 * `persisterLecture` avec des montants inventés : la pièce arrivait « à
 * comptabiliser », feu vert, sans IA et sans lecture décomptée ; et
 * `consommerLecture` décomptait son quota hors de toute lecture. Ces
 * méthodes sont les étapes INTERNES de la lecture, du conseil et de la
 * fabrique : le serveur les enchaîne après un modèle, un contrôle d'accès et
 * un quota. Exposées, elles en sautaient les trois.
 *
 * Une méthode réservée répond comme une méthode inconnue (404) : le refus
 * n'apprend rien de la surface interne. La base double la garde : les
 * fonctions qui écrivent la lecture exigent `malica.origine = 'serveur'`,
 * que seul `executerRpc` côté serveur pose dans la transaction.
 */
const RESERVEES_AU_SERVEUR: Readonly<Partial<Record<NomDepot, ReadonlySet<string>>>> = {
  capture: new Set([
    "contexteLecture",
    "planDeLaPiece",
    "contexteAssistant",
    "reglementsDesFactures",
    "piecesHorsDesSommes",
    "contexteSudoku",
    "contexteHorsDossier",
    "inscrireChampsLus",
    "controlerLesRegles",
    "persisterLecture",
    "relectureDeNuit",
    "inscrireRelecture",
    "relectureAFaire",
    "persisterRelecture",
    "lectureAutorisee",
    "inscrireRefusDeLecture",
    "consommerLecture",
    "journaliserAgent",
    "chaineDeDesignation",
    "chaineDesZones",
    "envoiDeLaLecture",
    "lecteurGoogle",
    "reserverPagesGoogle",
  ]),
  // Les consignes, les tarifs, la dépense, le débit et le mode de relecture ne
  // regardent pas un client : la base exige aussi `malica.origine = 'serveur'`.
  conseil: new Set([
    "configurationAssistant",
    "configurationCitee",
    "chaineDeLAssistant",
    "exigerEnvoiDeTexte",
    "exigerBudget",
    "exigerDebit",
    "reserverQuestion",
    "cloreQuestion",
    "relecture",
  ]),
  corpus: new Set(["encodeur"]),
  conversations: new Set(["ajouter", "journaliserControles"]),
  // Le lien entre les mots et la nomenclature : écrit après la réponse, jamais par un écran.
  activites: new Set(["relever"]),
  office: new Set(["derniersCours"]),
  // Le jeu d'essai sur base locale : ouvrir une offre sans paiement possible.
  // La relecture d'un paiement par le serveur : elle ne regarde pas qui la demande.
  facturation: new Set(["ouvrirForfaitDEssai", "verifierPourLeServeur"]),
  fabrique: new Set([
    "contexteDeDesignation",
    "enregistrerLecture",
    "inscrireExecution",
    "inscrireUneCandidate",
    "journaliserUneGeneration",
  ]),
};

/** Les dépôts de la plateforme : un appel n'y entre que pour un opérateur d'ALGORIA. */
const DEPOTS_DE_LA_PLATEFORME: ReadonlySet<string> = new Set<NomDepot>(["tour"]);

/**
 * La seule question de la tour que tout compte connecté peut poser : « suis-je
 * opérateur ? ». Le portail la pose à chaque chargement pour savoir s'il montre
 * la carte de la tour ; la refuser écrivait une erreur dans la console de
 * chaque dirigeant et de chaque comptable (recette du 11 novembre 2026, 5.5).
 * Elle ne rend qu'un oui ou un non sur l'appelant lui-même.
 */
const QUESTIONS_OUVERTES_DE_LA_PLATEFORME: ReadonlySet<string> = new Set(["tour.suisJePlateforme"]);

function reserveeAuServeur(depot: string, methode: string): boolean {
  return (
    Object.hasOwn(RESERVEES_AU_SERVEUR, depot) &&
    RESERVEES_AU_SERVEUR[depot as NomDepot]!.has(methode)
  );
}

/**
 * Les jeux d'essai jouent le serveur, sur une base LOCALE seulement.
 *
 * `outils/jeu-de-donnees.mjs`, `db/dev/jeu_dessai.mjs` et l'épreuve des
 * exports déposent des lectures toutes faites par HTTP : sans modèle, c'est
 * le seul moyen de peupler un dossier. Deux conditions, toutes deux
 * nécessaires : `MALICA_PORTES_D_ESSAI=1` dans l'environnement de l'API, et
 * une base sur cette machine (`localhost`). Une API de staging ou de
 * production parle à une base distante : la porte y reste fermée, même si la
 * variable y était posée par erreur. Seules les méthodes réservées en
 * profitent ; tout le reste garde l'origine `client`.
 */
function portesDEssaiOuvertes(): boolean {
  if (process.env["MALICA_PORTES_D_ESSAI"] !== "1") return false;
  try {
    const hote = new URL(process.env["DATABASE_URL"] ?? "").hostname;
    return hote === "localhost" || hote === "127.0.0.1" || hote === "[::1]";
  } catch {
    return false;
  }
}

/** L'origine d'un appel venu de `/rpc` : `client`, sauf jeu d'essai sur base locale. */
export function origineDEssai(depot: string, methode: string): OrigineAppel {
  return reserveeAuServeur(depot, methode) && portesDEssaiOuvertes() ? "serveur" : "client";
}

/** D'où vient l'appel : le navigateur ou une clé (`client`), ou le serveur lui-même. */
export type OrigineAppel = "client" | "serveur";

/**
 * Le contrat tel qu'il est servi : chaque dépôt et ses méthodes, triés.
 * `contrat/rpc.json` en est la copie figée ; `contrat.test.ts` échoue si
 * l'un bouge sans l'autre, et le test web vérifie que chaque port de
 * l'application existe ici.
 */
export function contratRpc(): Record<string, string[]> {
  const contrat: Record<string, string[]> = {};
  for (const nom of Object.keys(DEPOTS).sort()) {
    const depot = DEPOTS[nom as NomDepot] as Record<string, unknown>;
    contrat[nom] = Object.keys(depot)
      .filter((m) => typeof depot[m] === "function" && !reserveeAuServeur(nom, m))
      .sort();
  }
  return contrat;
}

export interface AppelRpc {
  depot: string;
  methode: string;
  args: unknown[];
}

/**
 * Un appel qui ne mène à rien : dépôt ou méthode inconnus, ou réservés au
 * serveur. Le message est une clé FIXE — jamais le nom reçu : le répéter
 * renvoyait la saisie à l'écran (HTML compris), et distinguer « réservée » de
 * « inexistante » confirmait qu'une méthode du serveur existe (audit du
 * 6 novembre 2026, S6).
 */
export class RpcIntrouvable extends Error {
  /** Ce qui a été appelé, pour le journal du serveur seulement — jamais rendu. */
  readonly detail: string | null;
  constructor(detail: string | null = null) {
    super("refus.introuvable");
    this.name = "RpcIntrouvable";
    this.detail = detail;
  }
}

/**
 * Résout un appel et l'exécute.
 *
 * La résolution passe par `Object.hasOwn` sur des objets littéraux : un appel
 * nommé `constructor` ou `__proto__` ne peut donc rien atteindre.
 *
 * L'origine vaut `client` par défaut : un appel qu'on oublie de qualifier
 * reste du côté prudent. Seul le serveur (`appel-local.ts`) se déclare.
 */
export async function executerRpc(
  db: Requete,
  appel: AppelRpc,
  origine: OrigineAppel = "client",
): Promise<unknown> {
  if (!Object.hasOwn(DEPOTS, appel.depot)) {
    throw new RpcIntrouvable();
  }
  const depot = DEPOTS[appel.depot as NomDepot] as Record<string, unknown>;

  if (
    !Object.hasOwn(depot, appel.methode) ||
    typeof depot[appel.methode] !== "function" ||
    (origine === "client" && reserveeAuServeur(appel.depot, appel.methode))
  ) {
    throw new RpcIntrouvable();
  }
  const methode = depot[appel.methode] as (db: Requete, ...args: unknown[]) => Promise<unknown>;
  let porteDeLaTour = false;

  if (
    DEPOTS_DE_LA_PLATEFORME.has(appel.depot) &&
    !QUESTIONS_OUVERTES_DE_LA_PLATEFORME.has(`${appel.depot}.${appel.methode}`)
  ) {
    // La tour est aux opérateurs d'ALGORIA, en LECTURE aussi (ANO-028,
    // 21 octobre 2026) : `tour.licences`, `tour.reglagePaiement` et
    // `tour.reglageAbonnement` répondaient à tout compte connecté. Les
    // écritures de la tour étaient gardées par la base ; ses lectures, non.
    const { rows } = await db.query<{ ok: boolean }>("select app.is_platform() as ok");
    if (!rows[0]?.ok) {
      // Une clé, dite à l'écran dans la langue de la personne (R12).
      throw Object.assign(new Error("refus.reserve.plateforme"), { code: "42501" });
    }
    // La porte de la tour, le temps de CET appel : la base la lit pour dire qu'une ligne d'audit est
    // un geste de la tour (`audit.event_log.par_la_tour`, 20261231600700), et non un acte de
    // l'opérateur comme membre de sa société (retest G-01). Refermée après l'appel : un geste suivant
    // dans la même transaction n'en hérite pas.
    porteDeLaTour = true;
    await db.query("select set_config('malica.porte', 'tour', true)");
  }

  if (origine === "serveur") {
    // La marque que la base lit pour écrire une lecture : locale à la
    // transaction, elle ne survit pas à l'appel et un client ne la pose pas.
    await db.query("select set_config('malica.origine', 'serveur', true)");
  }
  await noterLaPiece(db, appel);
  const resultat =
    origine === "client"
      ? await conduirePourUnClient(methode, db, appel.args)
      : await methode(db, ...appel.args);
  if (porteDeLaTour) await db.query("select set_config('malica.porte', '', true)");
  await releverLesAudits(db);
  return resultat;
}

/**
 * L'appel d'un client. Un argument absent fait trébucher la méthode : c'est une demande mal remplie,
 * pas une panne. On ne l'affirme que si elle l'explique : la méthode a lu dans le vide (`TypeError`)
 * alors qu'un argument manque, ou le premier manque, celui dont tout dépend. Une méthode qui a ses
 * arguments et trébuche quand même est une panne, et le reste. `cause` garde la première erreur pour
 * le journal du serveur.
 */
async function conduirePourUnClient(
  methode: (db: Requete, ...args: unknown[]) => Promise<unknown>,
  db: Requete,
  args: unknown[],
): Promise<unknown> {
  try {
    return await methode(db, ...args);
  } catch (erreur) {
    // `length` compte la connexion, puis chaque argument que la méthode déclare sans défaut.
    const absents = Array.from(
      { length: Math.max(0, methode.length - 1) },
      (_, i) => args[i] === undefined || args[i] === null,
    );
    const malRemplie = absents[0] || (erreur instanceof TypeError && absents.includes(true));
    // Ce que la base ou un dépôt a déjà su dire garde sa réponse ; une erreur du moteur sans refus est une panne.
    const dit =
      detailTechnique(erreur).code_pg !== null ||
      refusLisible(erreur) !== null ||
      introuvableLisible(erreur) !== null;
    if (!malRemplie || dit) throw erreur;
    throw Object.assign(refusMetier("refus.saisie.mal_formee"), { cause: erreur });
  }
}

/** La pièce d'un geste sensible, avant l'appel (`observabilite/gestes.ts`). Hors trace, rien. */
async function noterLaPiece(db: Requete, appel: AppelRpc): Promise<void> {
  if (!traceCourante()) return;
  const geste = await gesteDe(appel.depot, appel.methode);
  if (geste) await noterLaPieceDuGeste(db, geste, appel.args);
}

/**
 * Les lignes d'`audit.event_log` que la transaction a écrites, avant qu'elle
 * ne se ferme : la base les note au fil des insertions
 * (`app.audit_se_note_dans_la_transaction`), avec leur objet (dossier, table,
 * identifiant, action). Les étapes `rpc` et métier les référencent ; la charge
 * de l'audit n'est jamais recopiée. Hors d'une trace, rien à noter.
 */
async function releverLesAudits(db: Requete): Promise<void> {
  if (!traceCourante()) return;
  const { rows } = await db.query<{ ids: string | null; objets: string | null }>(
    `select current_setting('malica.audit_ids', true) as ids,
            current_setting('malica.audit_objets', true) as objets`,
  );
  const ids = rows[0]?.ids;
  if (!ids) return;
  let objets: unknown[] = [];
  try {
    objets = JSON.parse(rows[0]?.objets || "[]") as unknown[];
  } catch {
    // Une note illisible n'efface pas les identifiants : l'étape les référence quand même.
  }
  noterLesAudits(ids.split(","), Array.isArray(objets) ? objets : []);
}
