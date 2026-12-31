import { creerAuthHttp } from "./adapters/http/auth";
import { creerCaptureHttp } from "./adapters/http/capture";
import { creerJournalDuJourHttp } from "./adapters/http/journal-du-jour";
import { creerMalicaHttp } from "./adapters/http/malica";
import { creerDepotHttp } from "./adapters/http/rpc";
import type { AuthPort } from "@malica/socle/ports/auth";
import type { MalicaPort } from "@malica/socle/ports/malica";
import type {
  CaptureRepository,
  ConversationsRepository,
  JournalRepository,
  IdentityRepository,
  OfficeRepository,
  ReferentialRepository,
  AccesRepository,
  SupervisionRepository,
  ImmoRepository,
  StocksRepository,
  BanqueRepository,
  CollabRepository,
  ChargesRepository,
  FacturationRepository,
  ConseilRepository,
  CorpusRepository,
  ParametrageRepository,
  RapprochementRepository,
  TiersRepository,
  HonorairesRepository,
  ExportsRepository,
  JournalDuJourRepository,
  FabriqueRepository,
  IntegrationsRepository,
  SignalementsRepository,
  TourRepository,
} from "@malica/socle/ports/repositories";

/**
 * Point de composition unique : seul endroit qui connaît les adaptateurs.
 *
 * Il n'y a plus qu'un montage. Le mode de démonstration en avait un second,
 * peuplé d'adaptateurs qui inventaient des données — dix comptes là où le
 * référentiel en porte six cent vingt-six, des pièces qui n'existaient pas. Il
 * montrait donc une application qui n'était pas celle qui tourne, et le jour où
 * le paramétrage est arrivé il ne pouvait plus suivre.
 *
 * `db/dev/jeu_dessai.mjs` le remplace, et il est meilleur pour la seule raison
 * qui compte : ses données passent par l'API, la RLS et les déclencheurs. Si le
 * produit refuse, le jeu d'essai échoue — un adaptateur de démonstration, lui,
 * ne refuse jamais rien.
 *
 * La sortie du fournisseur précédent est faite : les onze dépôts passent par
 * l'API, sous la RLS, avec la session portée par cookie httpOnly. Ses
 * adaptateurs ont été supprimés — on ne garde pas un chemin mort en réserve (R9).
 *
 * `capture` a rejoint les autres : les octets passent par `/pieces/:id/contenu`.
 * Il ne reste plus une seule ligne de l'ancien fournisseur dans le chemin des
 * données — et le garde-fou de `src/__tests__/` le vérifie à chaque
 * exécution, pour que ce paragraphe ne devienne pas faux en silence.
 */

export interface OfficeRuntime {
  /** L'authentification est servie par l'API : plus aucun écran n'appelle un fournisseur. */
  auth: AuthPort;
  identity: IdentityRepository;
  referential: ReferentialRepository;
  capture: CaptureRepository;
  office: OfficeRepository;
  supervision: SupervisionRepository;
  acces: AccesRepository;
  immo: ImmoRepository;
  stocks: StocksRepository;
  banque: BanqueRepository;
  collab: CollabRepository;
  charges: ChargesRepository;
  /**
   * L'abonnement : le forfait, les places, ce que chaque société consomme.
   *
   * Il est entré ici le 18 octobre 2026 parce qu'il n'y était pas : trois
   * écrans PME montaient chacun leur propre dépôt `facturation` à côté de ce
   * fichier. Un dépôt monté ailleurs échappe au test qui confronte les ports
   * au contrat — une méthode mal nommée ne se voyait qu'à l'exécution.
   */
  facturation: FacturationRepository;
  conseil: ConseilRepository;
  /** Les textes de loi, lus dans leur version du jour. */
  corpus: CorpusRepository;
  parametrage: ParametrageRepository;
  tiers: TiersRepository;
  /** L'état de rapprochement d'un compte bancaire. */
  rapprochement: RapprochementRepository;
  honoraires: HonorairesRepository;
  integrations: IntegrationsRepository;
  exports: ExportsRepository;
  /** Le journal du jour du comptable, et ses exports numérotés. */
  journalDuJour: JournalDuJourRepository;
  /** Les fils de conversation — de la base, sans modèle : un dépôt comme les autres. */
  conversations: ConversationsRepository;
  /** Ce que la personne signale elle-même quand quelque chose n'a pas marché. */
  signalements: SignalementsRepository;
  /**
   * La fabrique de lecteurs : les recettes qui désignent, leur cycle, et la
   * file durable qui dit où en est la lecture d'une pièce.
   *
   * Elle est montée ici, et pas à côté d'un écran, pour la raison écrite plus
   * haut à propos de `facturation` : un dépôt monté hors de ce fichier
   * échappe au test qui confronte les ports au contrat.
   */
  fabrique: FabriqueRepository;
  /** Et ce que l'application constate toute seule quand un geste a échoué. */
  journal: JournalRepository;
  /** La tour : grille, paiement, émetteur, licences — refusée par la base à qui n'est pas opérateur. */
  tour: TourRepository;
  /** La couche agentique : tout ce qui fait parler un modèle, sur ses propres routes. */
  malica: MalicaPort;
}

let runtime: OfficeRuntime | null = null;

export function office(): OfficeRuntime {
  if (!runtime) {
    runtime = {
      auth: creerAuthHttp(),
      identity: creerDepotHttp<IdentityRepository>("identite"),
      referential: creerDepotHttp<ReferentialRepository>("referentiel"),
      capture: creerCaptureHttp(),
      office: creerDepotHttp<OfficeRepository>("office"),
      supervision: creerDepotHttp<SupervisionRepository>("supervision"),
      acces: creerDepotHttp<AccesRepository>("acces"),
      immo: creerDepotHttp<ImmoRepository>("immo"),
      stocks: creerDepotHttp<StocksRepository>("stocks"),
      banque: creerDepotHttp<BanqueRepository>("banque"),
      collab: creerDepotHttp<CollabRepository>("collab"),
      charges: creerDepotHttp<ChargesRepository>("charges"),
      facturation: creerDepotHttp<FacturationRepository>("facturation"),
      conseil: creerDepotHttp<ConseilRepository>("conseil"),
      corpus: creerDepotHttp<CorpusRepository>("corpus"),
      parametrage: creerDepotHttp<ParametrageRepository>("parametrage"),
      tiers: creerDepotHttp<TiersRepository>("tiers"),
      rapprochement: creerDepotHttp<RapprochementRepository>("rapprochement"),
      journal: creerDepotHttp<JournalRepository>("journal"),
      honoraires: creerDepotHttp<HonorairesRepository>("honoraires"),
      integrations: creerDepotHttp<IntegrationsRepository>("integrations"),
      exports: creerDepotHttp<ExportsRepository>("exports"),
      journalDuJour: creerJournalDuJourHttp(),
      conversations: creerDepotHttp<ConversationsRepository>("conversations"),
      signalements: creerDepotHttp<SignalementsRepository>("signalements"),
      fabrique: creerDepotHttp<FabriqueRepository>("fabrique"),
      tour: creerDepotHttp<TourRepository>("tour"),
      malica: creerMalicaHttp(),
    };
  }

  return runtime;
}
