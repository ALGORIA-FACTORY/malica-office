import type {
  EcritureComposee,
  LigneDEcritureBancaire,
  SensDuReleve,
} from "../engines/banque/ecriture-de-ligne.ts";
import type { FactureOuverte, PartDeLaLigne } from "../engines/banque/reglement-de-ligne.ts";
import type { ReleveLu } from "../engines/banque/releve-a-importer.ts";
import type { ReglementAJuger } from "../engines/reglements/total.ts";
import type { LigneDeLaTva } from "../engines/tva/des-extraits.ts";
import type {
  QualificationDeRetenue,
  TauxDeRetenue,
  TauxDeTva,
} from "../use-cases/retenue-au-reglement.ts";
/**
 * Ports du domaine. Les écrans ne connaissent que ce vocabulaire :
 * aucune requête, aucun nom de table, aucun SQL au-delà de cette frontière.
 */

import type { Dit } from "../phrase.ts";
import type { EtatDeLaRevue } from "../etat-de-la-revue.ts";
import type { AlerteDeLecture } from "../alerte-de-lecture.ts";
import type { RaisonDeLecture } from "../lecture-par-champ.ts";
import type { DerniereLecture } from "../issue-de-lecture.ts";
import type { VueDeLaLecture } from "../vue-de-la-lecture.ts";
import type { LigneSaisie } from "../ecriture-saisie.ts";
import type { CircuitInterne, StatutCabinet, SuiviDEnvoi } from "../statut-d-envoi.ts";
import type { CodeVerdict } from "../verdicts.ts";
import type { BlocDeReponse, PropositionDAction, SourceDeLAssistant } from "./assistant.ts";
import type { ProposalResult } from "../use-cases/propose-ecriture.ts";
import type { SensDeTva, SensDUneLigneDeTva } from "../contracts/tva.v1.ts";
import type { FormatDuMatricule } from "../matricule.ts";

export type OrgKind = "pme" | "cabinet";
export type ValidationMode = "autonome" | "mandate";
/** Ce que devient une pièce d'un type (`ref.document_types.issue`, décision du 14 décembre 2026). */
export type IssueDuType = "proposee" | "reglement" | "libre" | "jamais";

export interface Organization {
  id: string;
  kind: OrgKind;
  name: string;
  legalId: string | null;
  jurisdiction: string;
  currency: string;
  validationMode: ValidationMode;
  /** L'adresse du siège, quand elle a été saisie (par le cabinet à l'ouverture du dossier). */
  adresse: string | null;
  /** Le téléphone de la société au format E.164 (+21671234567). */
  telephone?: string | null;
  /** Le pays de l'indicatif (ISO 3166-1 alpha-2). */
  telephonePays?: string | null;
  /** Le téléphone est le numéro générique posé faute de numéro : à confirmer par le dirigeant. */
  telephoneAConfirmer?: boolean;
}

export interface Membership {
  tenantId: string;
  role: string;
}

export interface Entity {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  isDefault: boolean;
}

export interface NewOrganization {
  kind: OrgKind;
  name: string;
  legalId?: string | null;
  /**
   * Obligatoires, et c'est le fond du sujet.
   *
   * Elles étaient facultatives, et l'omission valait « Tunisie, dinar ». Une
   * organisation créée sans que personne n'ait choisi sa juridiction héritait
   * d'une fiscalité par défaut — dans un produit dont la raison d'être est de
   * l'appliquer correctement.
   */
  jurisdiction: string;
  currency: string;
  validationMode?: ValidationMode;
  /**
   * Au-delà des sociétés que l'offre comprend, la société se paie en plus : la porte ne
   * l'accepte qu'avec cet accord (« Ajouter une société », la case du prix — 20261228110000).
   */
  supplementAccepte?: boolean;
  defaultEntityName?: string;
  /** L'adresse du siège, quand on la donne à la création. */
  adresse?: string | null;
  /**
   * L'identifiant unique RNE (le noyau du matricule : chiffres et lettre de contrôle),
   * facultatif. Il n'est jamais exigé et ne remplace pas `legalId` : il aide seulement la
   * lecture à reconnaître le sens d'une pièce quand le matricule manque (12 décembre 2026).
   */
  identifiantUnique?: string | null;
  /**
   * Le téléphone de la société, exigé : le pays choisi (son indicatif) et ce qui a été tapé
   * ou collé. La base en tire le numéro au format international, ou refuse la création.
   */
  telephone: { pays: string; saisie: string };
}

/** Un mandat proposé, vu depuis la PME qui doit y répondre. */
export interface MandatPropose {
  id: string;
  cabinetTenantId: string;
  cabinet: string;
  proposeLe: string;
  /**
   * La comptabilité aujourd'hui mandatée, que l'acceptation remplacerait
   * (« Accepter et quitter … », 3.2) ; `null` sans mandat en cours.
   */
  remplace: string | null;
}

/** Le mandat en cours, vu depuis la PME : qui tient sa comptabilité, depuis quand. */
export interface MonMandat {
  id: string;
  comptabilite: string;
  statut: "actif" | "propose";
  depuis: string;
  /** Vrai pour le dirigeant, sur un mandat actif. */
  revocable: boolean;
}

/** Une invitation reçue, vue par la personne qui peut la rejoindre. */
export interface InvitationRecue {
  id: string;
  /** L'organisation qui invite (un cabinet, ou une société qui invite sa comptabilité). */
  cabinetTenantId: string;
  cabinet: string;
  role: string;
  /** Le type de l'organisation qui invite : `pme` + `expert`, une société invite sa comptabilité. */
  kind?: "pme" | "cabinet";
  expiresAt: string;
}

/**
 * Les gestes que le référentiel ouvre à la personne dans une organisation
 * (`ref.droits_des_roles`, lot 4). L'écran montre d'après eux ; chaque porte
 * de la base refait le contrôle.
 *
 * Une seule liste, dans l'ordre de `ref.droits.sort_order` : le type s'en
 * déduit, et une épreuve de l'API la compare au référentiel
 * (`le-circuit-ne-se-contourne-pas.test.ts`).
 */
export const DROITS = [
  "societe.tout_voir",
  "envoi.proprietaire",
  "envoi.cabinet",
  "piece.garder",
  "circuit.recevoir",
  "piece.supprimer_toutes",
  "livres.tenir",
  "cabinet.indicateurs",
  "cabinet.parametrer",
  "cabinet.equipe",
  "cabinet.abonnements",
  "dossier.tenir",
  "honoraires.mandat",
  "honoraires.facturer",
  "honoraires.encaisser",
  "honoraires.avoir",
] as const;

export type Droit = (typeof DROITS)[number];

/**
 * Un seul de ces droits ouvre les honoraires du cabinet : la page, et la réponse de l'assistant.
 * Chaque geste demande ensuite le sien, sur les dossiers confiés à la personne.
 */
export const DROITS_QUI_OUVRENT_LES_HONORAIRES = [
  "cabinet.abonnements",
  "honoraires.facturer",
  "honoraires.encaisser",
] as const satisfies readonly Droit[];

/** Les éléments du modèle de lettre au confrère : rien n'est envoyé par Malica. */
/**
 * Ce qu'est un matricule saisi par une comptabilité (3.8) : complet au format
 * du pack, sa lettre de contrôle, et s'il désigne une société déjà dans Malica.
 */
export type MatriculeExamine =
  | { complet: false }
  | {
      complet: true;
      lettre: "conforme" | "discordante" | null;
      societe: "nouvelle" | "existante" | "deja_cliente" | "archivee";
    };

export interface LettreAuConfrere {
  confrere: string;
  comptabilite: string;
  client: string;
  matricule: string | null;
  /** Premier jour du nouveau mandat, AAAA-MM-JJ. */
  depuis: string;
}

/**
 * Ce que la personne demande de ses alertes (`notif.preferences`) : la cadence, les canaux, la
 * plage de silence (heures « HH:MM » dans son fuseau) et ce fuseau.
 */
export interface MesAlertes {
  cadence: "echeance" | "matin" | "jamais";
  push: boolean;
  email: boolean;
  silenceDe: string;
  silenceA: string;
  fuseau: string;
}

export interface IdentityRepository {
  /**
   * Les organisations de la personne. Une société archivée par la Tour y reste, en lecture
   * seule : `archiveeLe` porte l'instant de l'archivage (ISO 8601), `null` pour une vivante.
   */
  listMyOrganizations(): Promise<Array<Organization & { role: string; archiveeLe: string | null }>>;
  /**
   * Le cabinet qui suit ce dossier, vu depuis la PME.
   *
   * `null` quand personne ne la mandate — et l'écran dit alors autre chose
   * plutôt que d'inventer un interlocuteur. `tientLesLivres` : le dossier est
   * en mandat avec ce cabinet engagé — l'écriture et le sens d'une pièce
   * (achat ou vente) sont alors son acte, jamais celui de la PME.
   */
  monCabinet(
    pmeTenantId: string,
  ): Promise<{ id: string; name: string; tientLesLivres: boolean } | null>;
  /** Les mandats proposés à cette PME, qui attendent sa réponse. */
  mandatsProposes(pmeTenantId: string): Promise<MandatPropose[]>;
  /** Les mêmes, pour toutes les sociétés d'une personne, en un seul appel. */
  mandatsProposesDesSocietes(pmeTenantIds: string[]): Promise<Record<string, MandatPropose[]>>;
  /**
   * Accepter un mandat quand une autre comptabilité est mandatée la quitte
   * dans le même geste : `motif` est alors exigé, et elle le lira (3.2).
   */
  repondreAuMandat(
    engagementId: string,
    accepte: boolean,
    motif?: string | null,
  ): Promise<{ id: string; status: string }>;
  /** Le mandat en cours du dossier, lu depuis la PME ; `null` sans mandat. */
  monMandat(pmeTenantId: string): Promise<MonMandat | null>;
  /** Le dirigeant met fin au mandat actif, avec un motif que la comptabilité lira. */
  revoquerMandat(
    pmeTenantId: string,
    motif: string,
  ): Promise<{ id: string; statut: "termine"; le: string }>;
  /**
   * Le modèle de lettre d'information au confrère que la comptabilité
   * remplace (code des devoirs professionnels de l'OECT, art. 12) : ce qu'il
   * faut y écrire. `null` sans comptabilité précédente. Malica ne l'envoie pas.
   */
  lettreAuConfrere(
    cabinetTenantId: string,
    clientTenantId: string,
  ): Promise<LettreAuConfrere | null>;
  /** Le matricule saisi dans « Ajouter un client », examiné en base dès la frappe (3.8). */
  examinerMatricule(cabinetTenantId: string, valeur: string): Promise<MatriculeExamine>;
  listEntities(tenantId: string): Promise<Entity[]>;
  createOrganization(input: NewOrganization): Promise<string>;
  /**
   * Le cabinet se décrit : nom, identifiant fiscal, juridiction. La devise
   * n'est pas demandée, elle suit le pack de la juridiction (R4).
   */
  /** L'adresse du siège, que la facture porte ; vide l'efface. Dirigeant ou expert. */
  poserAdresse(tenantId: string, adresse: string): Promise<{ id: string; adresse: string | null }>;
  /** Le téléphone de la société, examiné et journalisé par la base. Dirigeant ou expert. */
  poserTelephone(input: {
    tenantId: string;
    pays: string;
    saisie: string;
  }): Promise<{ id: string; telephone: string; telephonePays: string }>;
  definirOrganisation(input: {
    tenantId: string;
    name: string;
    legalId: string | null;
    jurisdiction: string;
  }): Promise<{
    id: string;
    name: string;
    legalId: string | null;
    jurisdiction: string;
    currency: string;
  }>;
  /**
   * La forme de lecture du matricule fiscal du pack de la juridiction, et la règle de sa
   * lettre de contrôle : l'écran compare le matricule lu sur la carte à celui inscrit par
   * `memeMatricule`, sans qu'aucun format ne soit écrit dans le code (R4).
   */
  formatDuMatricule(jurisdiction: string): Promise<FormatDuMatricule>;
  /**
   * Corriger le matricule d'après la carte lue, sur un geste confirmé. Le dirigeant tant
   * qu'aucune pièce n'est reçue (la carte mise à part) ; l'expert mandaté par la règle du
   * cabinet. `pieceId` est la carte rangée dans la bibliothèque : elle entre au journal.
   * `avertissement: "lettre"` : la lettre de contrôle ne répond pas aux chiffres, et le
   * pack dit d'avertir sans refuser.
   */
  corrigerMatricule(input: {
    tenantId: string;
    matricule: string;
    pieceId: string | null;
  }): Promise<{
    id: string;
    legalId: string;
    avant: string | null;
    change: boolean;
    avertissement: "lettre" | null;
  }>;
  /**
   * Proposer un mandat à une PME inscrite, par son identifiant fiscal. Le
   * mandat naît « proposé » ; c'est la PME qui l'active. `pmeName` : vide tant qu'elle ne l'a pas
   * fait.
   */
  proposerMandat(
    cabinetTenantId: string,
    legalId: string,
  ): Promise<{
    id: string;
    pmeTenantId: string;
    pmeName: string;
    status: string;
    deja: boolean;
  }>;
  /**
   * Le cabinet ouvre le dossier d'une PME qui n'existe pas encore : la PME, son
   * établissement principal et un mandat actif. Un matricule qui a déjà un
   * dossier est refusé.
   */
  ouvrirDossier(input: {
    cabinetTenantId: string;
    name: string;
    legalId: string;
    adresse: string | null;
  }): Promise<{ id: string; name: string; legalId: string; adresse: string | null }>;
  /**
   * Le cabinet invite le contact du dossier. Le jeton n'est rendu qu'ici, une
   * fois. `courriel` dit si un courriel est parti ; sinon le cabinet transmet
   * le lien lui-même. Sans `langue`, un renvoi à la même adresse reprend celle
   * qui est enregistrée ; une première invitation est bilingue.
   */
  inviterContact(
    pmeTenantId: string,
    email: string,
    langue?: LangueDInvitation,
  ): Promise<{
    id: string;
    email: string;
    jeton: string;
    expiresAt: string;
    courriel: StatutCourriel;
    lien: string | null;
  }>;
  /** Les invitations d'un dossier et leur état. Jamais le jeton. */
  invitationsDuDossier(pmeTenantId: string): Promise<InvitationDuDossier[]>;
  /** L'annuler : par l'expert mandaté pour un dossier, par le responsable pour son équipe. */
  revoquerInvitation(invitationId: string): Promise<{ id: string; statut: "revoquee" }>;
  /** Ce que le lien fait rejoindre ; null pour un jeton inconnu. */
  lireInvitationParLien(jeton: string): Promise<InvitationParLien | null>;
  /** Le contact rejoint le dossier ; son compte doit porter l'adresse invitée. */
  accepterInvitationParLien(jeton: string): Promise<{ tenantId: string; role: string }>;
  /**
   * La société invite sa comptabilité externe (7.1). Le jeton n'est rendu
   * qu'ici ; `lien` est absolu quand l'adresse publique est connue. `langue`
   * suit la règle de `inviterContact`.
   */
  inviterMaComptabilite(
    pmeTenantId: string,
    email: string,
    langue?: LangueDInvitation,
  ): Promise<{
    id: string;
    email: string;
    jeton: string;
    expiresAt: string;
    relance: boolean;
    courriel: StatutCourriel;
    lien: string | null;
  }>;
  /** La dernière invitation de la comptabilité, pour le propriétaire. */
  invitationDeMaComptabilite(pmeTenantId: string): Promise<{
    id: string;
    email: string;
    envoyeeLe: string;
    expiresAt: string;
    statut: StatutInvitation;
  } | null>;
  /** L'expert accepte l'invitation d'une société avec sa comptabilité : le mandat devient actif. */
  accepterInvitationDeLaSociete(input: {
    jeton: string | null;
    invitationId: string | null;
    cabinetTenantId: string;
  }): Promise<{ engagementId: string; pmeTenantId: string; cabinetTenantId: string }>;
  /** Les régimes que la juridiction connaît, tels que la base les porte. */
  regimesDisponibles(jurisdiction: string): Promise<RegimeDisponible[]>;
  /** Les formes juridiques et modes de dépôt que le calendrier distingue. */
  formesDisponibles(jurisdiction: string): Promise<FormeDisponible[]>;
  ficheCourante(tenantId: string): Promise<FicheCourante | null>;
  /**
   * L'expert arrête la fiche (R10) : une entrée nouvelle, datée. Lire une
   * carte n'établit rien — c'est ce geste-ci, et lui seul, qui fait foi.
   */
  etablirFiche(input: NouvelleFiche): Promise<{ id: string }>;
  /** La comptabilité corrige le nom, le matricule (avant toute pièce) ou l'adresse. */
  /** Le matricule de ce dossier est-il figé (une pièce est déjà reçue) ? */
  matriculeFige(cabinetId: string, pmeId: string): Promise<boolean>;
  modifierDossier(input: {
    cabinetId: string;
    pmeId: string;
    nom: string;
    legalId: string;
    adresse: string | null;
  }): Promise<{ id: string; name: string; legalId: string; adresse: string | null }>;
  /** Une liste à importer, vérifiée ligne par ligne ; rien n'est créé. */
  verifierDossiers(
    cabinetId: string,
    lignes: Array<{ matricule: string; raison_sociale: string; email: string }>,
  ): Promise<LigneVerifiee[]>;
  /** Les vérifications qui restent aujourd'hui, à partir du reste annoncé ; `null` avant. */
  verificationsRestantes(cabinetId: string): Promise<number | null>;
  etatDesClients(cabinetId: string): Promise<EtatDuClient[]>;
  /** Donnée si la comptabilité paie l'abonnement, suggérée au propriétaire sinon. */
  placePourLeClient(cabinetId: string, pmeId: string, email: string): Promise<PlacePourLeClient>;
  /** Le prénom salue, le nom complet facture. `null` tant que rien n'est écrit. */
  monProfil(): Promise<MonProfil | null>;
  /**
   * Parmi ces personnes, celles qui ont une photo : identifiant → version.
   * Les octets se lisent sur `/moi/photos/:id`, hors de `/rpc`.
   */
  photosDesProfils(ids: readonly string[]): Promise<Record<string, string>>;
  /** Un champ vide s'efface ; la base compose « Prénom Nom ». */
  ecrireMonProfil(prenom: string | null, nom: string | null): Promise<MonProfil | null>;
  /**
   * La version (l'empreinte) du logo d'une organisation dont je suis membre ; `null` sans
   * logo. Les octets se lisent sur `/organisations/:id/logo`, hors de `/rpc`.
   */
  logoDeLOrganisation(tenantId: string): Promise<string | null>;
  /** Ses alertes : posées à leur défaut livré si elles manquent, puis lues. */
  mesAlertes(): Promise<MesAlertes>;
  /** Elle règle ses alertes ; la base refuse un fuseau qu'elle ne connaît pas. */
  reglerMesAlertes(alertes: MesAlertes): Promise<MesAlertes>;
  /** Ce téléphone recevra les avis, tant que la session de ce jeton long dure. */
  inscrireMonAppareil(adresse: string, jetonLong: string): Promise<void>;
  /** Ce téléphone ne reçoit plus d'avis. */
  retirerMonAppareil(adresse: string): Promise<void>;
  /** Le côté du bouton « + » (planche 5) ; il suit le compte, sur tous les appareils. */
  ecrireCoteDuPlus(cote: CoteDuPlus): Promise<CoteDuPlus>;
  /** L'écran d'arrivée est vu : le fait suit le compte, il ne se rejoue pas ailleurs. */
  marquerMonArriveeVue(): Promise<boolean>;
}

/** Le côté du bouton « + » : sous le pouce droit (par défaut) ou gauche. */
export type CoteDuPlus = "gauche" | "droite";

export interface MonProfil {
  prenom: string | null;
  nom: string | null;
  display_name: string | null;
  /** Le côté du « + » (planche 5, 7 novembre 2026). */
  cote_du_plus: CoteDuPlus;
  /** L'écran d'arrivée a déjà été vu sur ce compte (UX-06 / ONB-30). */
  arrivee_vue: boolean;
}

/** Ce qu'est devenu le courriel d'une invitation : « envoyée » ne se dit que sur `envoye`. */
export type StatutCourriel = "envoye" | "non_configure" | "echec";

/**
 * Une invitation à rejoindre une équipe, telle qu'elle vient d'être émise. Le jeton n'est rendu
 * qu'ici ; `lien` est absolu quand l'adresse publique est connue. `deja` : elle en remplace une
 * qui attendait, dont le lien ne sert plus.
 */
export interface InvitationEnvoyee {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  deja: boolean;
  jeton: string;
  courriel: StatutCourriel;
  lien: string | null;
}

/** Une place donnée est une invitation émise, avec le sort de son courriel ; suggérée, un avis. */
export type PlacePourLeClient = { mode: "suggeree" } | ({ mode: "donnee" } & InvitationEnvoyee);

/** Ce que le lien d'une invitation fait rejoindre. */
export interface InvitationParLien {
  pme: string;
  /** Qui invite : la comptabilité qui a ouvert le dossier, ou la personne qui invite dans son équipe. */
  cabinet: string | null;
  email: string;
  statut: StatutInvitation;
  valable: boolean;
  /** La société invite sa comptabilité (7.1) : on choisit la comptabilité, on ne rejoint pas. */
  pourLaComptabilite?: boolean;
  /** On rejoint l'équipe de `pme`, comme collègue ou salarié : personne n'ouvre de dossier. */
  pourUneEquipe?: boolean;
}

export type StatutInvitation = "en_attente" | "acceptee" | "expiree" | "revoquee";

/** La langue du courriel d'une invitation : bilingue (français puis arabe), ou anglais. */
export type LangueDInvitation = "fr_ar" | "en";

export interface InvitationDuDossier {
  id: string;
  email: string;
  statut: StatutInvitation;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
}

export interface RegimeDisponible {
  axe: "imposition" | "tva";
  code: string;
  libelle: string;
  fondement: string;
  /** Les phrases qu'une carte d'identification fiscale imprime pour ce régime. */
  formes: string[];
  /** La lettre de sa case sur la carte (« Code TVA », « Code Catégorie »). */
  lettres: string[];
}

/**
 * Un choix de la fiche que le calendrier distingue : forme juridique, mode de dépôt, catégorie de
 * revenus d'une personne physique, forme d'une société.
 */
export interface FormeDisponible {
  axe: "forme" | "mode" | "categorie" | "societe";
  code: string;
}

/** Une descente d'offre que la comptabilité qui paie demande au dirigeant. */
export interface DescenteDemandee {
  descente_id: string;
  offre_code: string;
  comptabilite: string;
  propose_le: string;
}

/** Ce que la page Clients sait de chaque client, en un appel. */
export interface EtatDuClient {
  tenantId: string;
  adresse: string | null;
  dirigeantPresent: boolean;
  invitationEmail: string | null;
  invitationEnvoyee: string | null;
  invitationExpiree: boolean;
  accesId: string | null;
  accesStatut: string | null;
  accesOffre: string | null;
  descenteOffre: string | null;
  licenceId: string | null;
  titulaireNom: string | null;
  forfaitOffre: string | null;
  organisations: number | null;
  organisationsIncluses: number | null;
  siegesOccupes: number | null;
  siegesInclus: number | null;
  /** Les invitations à une place, envoyées et pas encore acceptées. */
  placesEnAttente: number;
  /**
   * Ce que la comptabilité est pour la société, au regard de son abonnement
   * (`facturation.origine_pour_la_comptabilite`, 20261231600400) — la même définition que le
   * refus d'attribution. Elle peut proposer de payer : `invitee_par_nous`, `reprise`.
   */
  origine: OrigineDuClient;
  /**
   * Le jour où un changement fait aujourd'hui par la comptabilité prendrait effet ; `null` quand il
   * serait immédiat (20261231600201). L'écran dit l'effet avant le geste.
   */
  frontiere: string | null;
  /** L'offre de la comptabilité qui attend la frontière pour remplacer l'offre payée. */
  relaiOffre: string | null;
  /** Le jour où l'offre qui attend (relai, ou première prise en charge acceptée) prend effet. */
  relaiLe: string | null;
}

/**
 * L'origine d'un client pour sa comptabilité : elle l'a amené sur Malica (`invitee_par_nous`) ;
 * elle l'a repris sous mandat accepté, une autre l'ayant amené (`reprise`) ; il s'est inscrit
 * seul (`inscrite_seule`) ; une autre l'a amené et notre mandat n'est pas accepté
 * (`sans_mandat_accepte`) ; notre mandat n'est pas accepté (`mandat_non_accepte`) ; ou c'est la
 * société que la personne tient en comptable interne (`interne`).
 */
export type OrigineDuClient =
  | "invitee_par_nous"
  | "reprise"
  | "inscrite_seule"
  | "sans_mandat_accepte"
  | "mandat_non_accepte"
  | "interne";

/** Le résultat de la vérification d'une ligne à importer. */
/** Les vérifications de matricules d'un cabinet, par jour (`plateforme.reglages_verification_matricules`). */
export interface PlafondsDeVerification {
  par_jour: number;
  decouvertes_par_jour: number;
  reste_annonce: number;
}

export interface LigneVerifiee {
  ligne: number;
  statut: "pret" | "existant" | "deja_client" | "a_corriger";
  motif: string | null;
  organisation: string | null;
  /**
   * Ce qui se signale sans arrêter la ligne : une lettre de contrôle qui ne
   * répond pas aux chiffres, quand la règle du pack avertit (3.4). Une clé.
   */
  avertissement?: string | null;
}

export interface FicheCourante {
  id: string;
  regimeImposition: string | null;
  regimeTva: string | null;
  prorataTva: string | null;
  secteur: string | null;
  debutActivite: string | null;
  clotureExercice: string | null;
  formeJuridique: string | null;
  modeDepot: string | null;
  /** Personne physique : sa catégorie de revenus. Vide : la fiche ne le sait pas. */
  categorieIrpp: string | null;
  /** Personne morale : la forme de la société (SARL, SA…). */
  formeSociete: string | null;
  /** Personne morale : `is`, ou `transparence` quand les associés paient. */
  impositionSociete: string | null;
  commissaireAuxComptes: boolean | null;
  /** Chiffre d'affaires au seuil et lien avec une entreprise étrangère. */
  prixDeTransfert: boolean | null;
  /** L'option pour l'impôt forfaitaire est exercée. */
  optionForfait: boolean | null;
  source: string;
  pieceId: string | null;
  validFrom: string;
  validTo: string | null;
}

/** Ce qu'une saisie change : un champ absent garde sa valeur, `null` la vide. */
export interface NouvelleFiche {
  tenantId: string;
  regimeImposition?: string | null;
  regimeTva?: string | null;
  prorataTva?: number | null;
  secteur?: string | null;
  debutActivite?: string | null;
  clotureExercice?: string | null;
  formeJuridique?: string | null;
  modeDepot?: string | null;
  categorieIrpp?: string | null;
  formeSociete?: string | null;
  impositionSociete?: string | null;
  commissaireAuxComptes?: boolean | null;
  prixDeTransfert?: boolean | null;
  optionForfait?: boolean | null;
  /** D'où vient la fiche, et elle ne ment pas : « carte » seulement si l'œil a rempli quelque chose. */
  source: "carte" | "saisie";
  pieceId?: string | null;
  /** Le jour d'effet. Absent : le jour du dossier. */
  validFrom?: string;
}

// ------------------------------------------------- les fils de Malica
/**
 * Aucune de ces méthodes ne dit à qui appartient un fil : la base le sait, et
 * elle seule décide. R6 — un filtre applicatif oublié ouvre l'accès, une
 * politique oubliée le refuse.
 */
export interface ConversationsRepository {
  lister(tenantId: string): Promise<ConversationResume[]>;
  ouvrir(conversationId: string): Promise<MessageDuFil[]>;
  renommer(input: { conversationId: string; titre: string }): Promise<void>;
  /**
   * Le geste du comptable : juste, ou faux. C'est ce qui construit la banque
   * de cas sans que personne n'écrive une question à froid.
   */
  juger(input: {
    tenantId: string;
    messageId: string;
    verdict: "juste" | "faux";
    attendu: string | null;
  }): Promise<void>;
  supprimer(conversationId: string): Promise<void>;
  /** Le micro de la discussion est-il allumé à la tour ? */
  microOuvert(): Promise<boolean>;
}

export interface ConversationResume {
  id: string;
  titre: string;
  createdAt: string;
  updatedAt: string;
  messages: number;
}

export interface MessageDuFil {
  id: string;
  role: "user" | "assistant";
  contenu: string;
  raisonnement: string | null;
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  latencyMs: number | null;
  createdAt: string;
  /**
   * Les sources que la réponse de l'assistant citait, rangées avec elle : un
   * fil rouvert les réaffiche. Nul pour une question, un fil ancien, ou une
   * réponse sans source.
   */
  sources?: SourceDeLAssistant[] | null | undefined;
  /** Les actions que la réponse proposait (boutons à confirmer) ; nul sinon. */
  propositions?: PropositionDAction[] | null | undefined;
  /** Les blocs que la réponse montrait (chiffre clé, tableau) ; nul sinon. */
  blocs?: BlocDeReponse[] | null | undefined;
  /** La réponse est déjà chez la comptabilité, et son domaine peut y aller (`FinDeLaReponse`). */
  auCabinet?: boolean | undefined;
  partageable?: boolean | undefined;
}

export interface JurisdictionPack {
  id: string;
  jurisdiction: string;
  version: string;
  effectiveFrom: string;
  ratified: boolean;
  currency: string;
}

/** Un pays proposé pour le téléphone d'une société (`ref.indicatifs_telephoniques`). */
export interface IndicatifTelephonique {
  pays: string;
  indicatif: string;
  /** Le préfixe national que la base retire (« 0 »), ou rien quand il fait partie du numéro. */
  prefixeNational: string | null;
  /** Le découpage d'affichage du numéro national. */
  groupes: number[];
  exemple: string;
  zone: string | null;
}

/** Ce que la base dit d'un téléphone saisi : le numéro E.164, ou la raison du refus. */
export interface TelephoneExamine {
  raison: "requis" | "pays" | "indicatif" | "longueur" | "debut" | null;
  e164: string | null;
  indicatif: string | null;
  min: number | null;
  max: number | null;
  exemple: string | null;
}

/** Un pays proposé pour l'identifiant fiscal d'un client étranger. */
export interface PaysDIdentifiantFiscal {
  pays: string;
  formeConnue: boolean;
}

/** Une juridiction que le produit sait traiter, telle que le référentiel la déclare. */
export interface Juridiction {
  jurisdiction: string;
  currency: string;
  version: string;
}

export interface ReferentialRepository {
  juridictions(): Promise<Juridiction[]>;
  /** Les pays proposés pour le téléphone d'une société, et le plan de chacun. */
  indicatifsTelephoniques(): Promise<IndicatifTelephonique[]>;
  /** Ce que la base dit d'un téléphone saisi pour ce pays (la règle de la porte). */
  examinerTelephone(pays: string, saisie: string): Promise<TelephoneExamine>;
  /**
   * Les pays qu'on peut donner à l'identifiant fiscal d'un client étranger : ceux dont la forme
   * est connue (`formeConnue`), et ceux du référentiel des indicatifs. Un autre pays se dit par
   * son code ; une forme connue n'est pas un identifiant vérifié.
   */
  paysDesIdentifiantsFiscaux(): Promise<PaysDIdentifiantFiscal[]>;
  activePack(jurisdiction: string): Promise<JurisdictionPack | null>;
  /**
   * Les taux du pack. Le libelle est traduit : il descend a l ecran. `traitements` : avec les codes
   * qui disent un traitement (TVA non déductible, fournisseur sans TVA), qu'aucune pièce n'imprime.
   * Le calcul de la TVA et la grille d'une écriture les demandent ; une facture émise, jamais.
   */
  taxRates(
    packId: string,
    jurisdiction: string,
    locale?: string,
    traitements?: boolean,
  ): Promise<TaxRate[]>;
  accountMappings(packId: string): Promise<AccountMapping[]>;
  /** Ce qu'est chaque classe du plan : le compte de résultat en a besoin. */
  classesDeComptes(packId: string): Promise<AccountClass[]>;
  /**
   * Les lignes de la déclaration de TVA en vigueur au jour dit, libellés
   * traduits, et la nature qui reçoit une ligne sans nature attribuée.
   */
  declarationTva(
    packId: string,
    dossierId: string,
    jour: string,
    locale?: string,
  ): Promise<DeclarationTva>;
  /** Les mêmes lignes pour plusieurs jours, en un seul appel, dans l'ordre des jours. */
  declarationsTva(
    packId: string,
    dossierId: string,
    jours: string[],
    locale?: string,
  ): Promise<DeclarationTva[]>;
  /**
   * La règle de change du dossier au jour dit, résolue (R10) : chaque code,
   * sa valeur, qui l'a décidée, et ce que le cabinet peut y choisir.
   */
  regleDeChange(
    packId: string,
    dossierId: string,
    jour: string,
    locale?: string,
  ): Promise<RegleDeChangeDuDossier>;
  /** Droits et taxes hors TVA du pack (droit de timbre…). */
  /** Les droits hors TVA du pack, libelle traduit. */
  fiscalCharges(packId: string, locale?: string): Promise<FiscalCharge[]>;
  /** Paramètres du Socle (décimales, méthode de stock, tolérances) lus au pack. */
  /**
   * Les types de document proposés au moment de la photo, traduits.
   *
   * Six, pas les dix-sept du pack : choisir dans une liste de dix-sept est un
   * autre genre d'abandon. Le libellé vient de `ref.labels`, pas de la
   * colonne française.
   */
  /**
   * Les moyens de paiement du pack, traduits, en vigueur à une date.
   *
   * La date vient de l'appelant — celle de la pièce — et non de l'horloge :
   * un cabinet peut retirer un moyen, et les pièces d'avant gardent celui
   * qu'elles portaient.
   */
  moyensDePaiement(
    packId: string,
    locale: string,
    au: string,
  ): Promise<
    Array<{
      code: string;
      libelle: string;
      tresorerieAccount: string | null;
      exigeJustificatif: boolean;
      /** Ce moyen porte-t-il une reference que l'extrait bancaire reprendra ? */
      exigeReference: boolean;
    }>
  >;
  typesDeDocument(locale: string): Promise<
    Array<{
      code: string;
      famille: string;
      libelle: string;
      porteEcriture: boolean;
      /**
       * Ce que devient une pièce de ce type (`ref.document_types.issue`) : écriture proposée,
       * écriture du règlement, écriture libre au choix du comptable, ou jamais d'écriture.
       */
      issue: IssueDuType;
      /** Le journal d'une écriture libre ; seulement si `issue` vaut « libre ». */
      journalLibre: string | null;
      transmissible: boolean;
      /** Vrai pour les types qu'un dossier donne à la capture — sept, un par dossier. */
      proposeALaCapture: boolean;
      /** Se choisit au second niveau du crayon, sous son dossier (`ref.document_types`). */
      proposeEnCorrection: boolean;
      /** Le dossier qui range ce type (`ref.dossiers`). */
      dossier: string;
      /** Le dossier quand la pièce est une vente (un avoir émis) ; sinon `null`. */
      dossierSiVente: string | null;
      /** Le signe de ses montants dans un total : -1 retranche (un avoir). */
      signe: 1 | -1;
      /**
       * Une pièce que Malica compose elle-même (la note justificative) : elle ne se dépose pas,
       * elle s'établit (`ref.document_types.etabli_par_malica`).
       */
      etabliParMalica: boolean;
      /**
       * La fin de la lecture demande « Déjà payée ? » pour ce type
       * (`ref.document_types.se_regle_a_la_capture`).
       */
      seRegleALaCapture: boolean;
    }>
  >;
  /**
   * Les journaux du référentiel (achats, ventes, banque, caisse, OD), dans leur
   * ordre, nommés dans la langue demandée — ceux où le comptable saisit.
   */
  journaux(locale: string): Promise<Array<{ code: string; libelle: string }>>;
  /** Les sept dossiers, dans leur ordre : de la capture à la bibliothèque. */
  dossiers(locale: string): Promise<
    Array<{
      code: string;
      libelle: string;
      /** Le nom d'une teinte du dessin, jamais une couleur. */
      teinte: string;
      /** Ce que compte la carte : le mois en cours, ou l'année. */
      periode: "mois" | "annee";
      /** Le type qu'une pièce reçoit quand on choisit ce dossier à la capture. */
      typeParDefaut: string;
      /** Le dossier où se range une pièce sans type (« Je ne sais pas », rien de reconnu). */
      recoitLInconnu: boolean;
      /** Le cabinet peut y déposer un document (« Fiscal et social », « Gouvernance »). */
      recoitLesDepots: boolean;
      /**
       * Le geste de la comptabilité en tête du dossier : y saisir une écriture libre, ou
       * rapprocher ses relevés ; `null` : rien de plus que la revue de chaque pièce.
       */
      gesteComptable: "ecriture_libre" | "rapprochement" | null;
    }>
  >;
  /**
   * Les types précis que le crayon propose : chaque grille qui a son écran, sous le type de
   * document qui la range (donc son dossier), et sa famille d'écran.
   */
  grillesAuCrayon(): Promise<Array<{ grille: string; type: string; famille: string }>>;
  /**
   * Les mentions que le pack exige, traduites.
   *
   * R4 : aucune mention obligatoire n'est écrite dans le code. Le reçu de
   * paiement les porte en pied, et c'est le pack qui dit lesquelles.
   */
  mentionsDuPack(packId: string, locale: string): Promise<MentionDuPack[]>;
  socleParams(packId: string): Promise<SocleParams>;
}

// ---------------------------------------------------------------- paramétrage
/**
 * Un rôle comptable, avec le compte que le paramétrage lui donne aujourd'hui.
 *
 * `origine` est la colonne qui porte le sens : elle dit QUI répond de ce
 * choix — le pack livré, le cabinet, ou ce dossier précis. Sans elle, l'écran
 * afficherait un numéro sans dire d'où il vient.
 */
export interface RoleComptable {
  code: string;
  libelle: string;
  famille: string;
  classesAdmises: number[];
  note: string | null;
  compte: string | null;
  compteLibelle: string | null;
  origine: "pack" | "cabinet" | "dossier" | "aucun";
  motif: string | null;
  decideLe: string | null;
  defautDuPack: string | null;
  justificationDuPack: string | null;
}

/** Une ligne du plan comptable tel qu'un cabinet le voit. */
export interface CompteDuPlan {
  code: string;
  libelle: string;
  parent: string | null;
  classe: string;
  sensUsuel: string | null;
  /** officiel = verbatim NC 01 ; extension = ouverte par Malica ; cabinet = la vôtre. */
  origine: "officiel" | "extension" | "cabinet";
  officiel: boolean;
  /** Un compte collectif reçoit des tiers, jamais des sous-comptes. */
  collectif: boolean;
  source: string | null;
  /** Fermé : gardé pour les écritures qui le portent, plus proposé, rouvrable. */
  ferme: boolean;
}

/** Les seuils et préférences d'un cabinet. `regle` dit si une ligne existe ou si ce sont les défauts. */
export interface ReglagesCabinet {
  /** Au-dessus de cette confiance de lecture, un lot se valide d'un geste (0..1). */
  seuilConfianceLot: number;
  /** En dessous de cette confiance, chaque pièce se revoit une à une (0..1). */
  seuilConfianceRevue: number;
  /** Au-delà de ce montant, une écriture demande deux signatures ; `null` : jamais. */
  doubleValidationAuDela: string | null;
  propositionsProactives: boolean;
  /** La capacité de référence d'un collaborateur, en dossiers actifs. */
  capaciteDossiers: number;
  /** Le registre des restitutions que Malica rédige : sobre | chaleureux. */
  ton: string;
  /** Au-dessus de cette certitude (0..1), Malica répond seule à une question de conseil ; en dessous, elle la remet au cabinet. */
  seuilCertitudeConseil: number;
  regle: boolean;
}

/** Une obligation du calendrier du cabinet, pour un exercice et un secteur. */
/** Un champ de la fiche fiscale dont une obligation a besoin. */
export type ManqueDeLaFiche =
  | "forme"
  | "mode"
  | "regime"
  | "categorie"
  | "imposition"
  | "societe"
  | "commissaire"
  | "prixDeTransfert"
  | "optionForfait"
  | "cloture";

export interface ObligationDuCalendrier {
  /** Le code du référentiel, ou « CAB:<id> » pour une obligation propre. */
  code: string;
  libelle: string;
  periodicite: string;
  echeanceJour: number;
  /** Date civile : le ou les mois de l'échéance. */
  echeanceMois: number[] | null;
  /** Date comptée depuis la clôture : combien de mois après elle. */
  moisApresCloture: number[] | null;
  /** La règle littérale, qui fait foi. */
  regle: string;
  texteSource: string | null;
  article: string | null;
  /** Le chiffre d'affaires à partir duquel elle s'applique, quand la loi en fixe un. */
  seuil: string | null;
  propre: boolean;
  secteur: string;
  /**
   * À qui l'obligation s'applique : la forme juridique (physique | morale),
   * le mode de dépôt (papier | electronique), le régime — ou rien quand elle
   * vise tout le monde. Une obligation propre ne vise personne en particulier.
   */
  formeJuridique: string | null;
  modeDepot: string | null;
  regime: string | null;
  /** Les mandats concernés, comptés depuis leurs fiches. */
  mandats: number;
  /** Les mandats dont la fiche ne dit pas si elle s'applique, et ce qui leur manque. */
  aPreciser: number;
  manque: ManqueDeLaFiche[];
  active: boolean;
  rappelJours: number;
  regleParLeCabinet: boolean;
}

/** Qui je suis dans ce cabinet, et si je suis opérateur de plateforme. */
export interface MonAcces {
  /** dirigeant | collaborateur | expert | assistant, ou rien si je ne suis pas membre. */
  role: string | null;
  plateforme: boolean;
  /**
   * Ce que le référentiel ouvre à la personne ici (`ref.droits_des_roles`).
   * L'écran montre d'après eux ; chaque porte de la base refait le contrôle.
   */
  droits: Droit[];
}

/**
 * Les droits qu'un cabinet règle (`ref.droits.reglable`), et ce qu'il en a décidé
 * (`identity.droits_regles`, la décision la plus récente). `regle` nul : le défaut du
 * référentiel vaut. Le rôle qui a l'accès total (le responsable) n'y figure pas : il ne se règle pas.
 */
export interface DroitsDuCabinet {
  droits: Droit[];
  roles: Array<{
    role: string;
    droits: Partial<Record<Droit, { defaut: boolean; regle: boolean | null }>>;
  }>;
  membres: Array<{ userId: string; droits: Partial<Record<Droit, boolean | null>> }>;
}

/** Ce qu'une décision règle : tout un rôle, ou un membre. */
export type CibleDuDroit = { role: string } | { membre: string };

export interface AccesRepository {
  monAcces(tenantId: string): Promise<MonAcces>;
  /** Les droits réglables du cabinet et ses décisions : la page Rôles du responsable. */
  droitsDuCabinet(cabinetId: string): Promise<DroitsDuCabinet>;
  /**
   * Accorde (vrai), retire (faux) ou rend au défaut (nul) un droit réglable, pour un rôle ou un
   * membre (`public.droit_regler`, au responsable seul). La décision du membre passe avant celle
   * du rôle.
   */
  reglerUnDroit(
    cabinetId: string,
    cible: CibleDuDroit,
    droit: Droit,
    accorde: boolean | null,
  ): Promise<void>;
  /**
   * Puis-je arrêter un paramétrage (R10) à cette portée ? La règle de la base
   * (`app.peut_arreter_le_parametrage`), lue telle quelle : pour un dossier,
   * l'expert ou le collaborateur qui y est affecté ; pour tout le cabinet,
   * son expert. L'écran n'offre que ce qu'elle accepte (recette H-19) ; la
   * porte refait le contrôle.
   */
  peutArreterLeParametrage(
    cabinetId: string,
    portee: "dossier" | "cabinet",
    porteeId: string,
  ): Promise<boolean>;
  /**
   * Puis-je valider ou retourner les écritures de ce dossier ? La règle de la porte
   * (`app.peut_superviser`), lue telle quelle : l'expert ou le collaborateur du cabinet engagé,
   * jamais l'assistant. La porte refait le contrôle.
   */
  peutSuperviser(dossierId: string): Promise<boolean>;
}

/**
 * Le fuseau horaire d'un cabinet. `defaut` vient du référentiel de sa
 * juridiction ; `regle` dit si le cabinet a arrêté le sien (R10 : un défaut se
 * dit). `fuseau` nul : ni l'un ni l'autre — le journal du jour le demande.
 */
export interface FuseauDuCabinet {
  fuseau: string | null;
  defaut: string | null;
  regle: boolean;
  aujourdhui: string | null;
}

export interface ParametrageRepository {
  reglagesCabinet(tenantId: string): Promise<ReglagesCabinet>;
  /** Quand la mise en route a été terminée, ou rien si elle ne l'a jamais été. */
  miseEnRoute(tenantId: string): Promise<{ termineeLe: string | null }>;
  terminerMiseEnRoute(tenantId: string): Promise<{ termineeLe: string }>;
  definirReglagesCabinet(input: {
    tenantId: string;
    seuilConfianceLot: number;
    seuilConfianceRevue: number;
    doubleValidationAuDela: string | null;
    propositionsProactives: boolean;
    capaciteDossiers: number;
    ton: string;
    seuilCertitudeConseil: number;
  }): Promise<ReglagesCabinet>;
  /** Le fuseau horaire du cabinet : celui qui fait foi pour son journal du jour. */
  fuseauDuCabinet(tenantId: string): Promise<FuseauDuCabinet>;
  /** L'expert arrête le fuseau ; `null` rend celui de la juridiction. */
  definirFuseauDuCabinet(tenantId: string, fuseau: string | null): Promise<FuseauDuCabinet>;
  calendrierCabinet(
    tenantId: string,
    exercice: number,
    secteur: string,
  ): Promise<ObligationDuCalendrier[]>;
  definirObligation(input: {
    tenantId: string;
    code: string;
    exercice: number;
    secteur: string;
    active: boolean;
    rappelJours: number;
  }): Promise<{ active: boolean; rappelJours: number }>;
  creerObligationPropre(input: {
    tenantId: string;
    libelle: string;
    periodicite: string;
    echeanceJour: number;
    echeanceMois: number | null;
    regle: string;
    secteur: string;
  }): Promise<{ id: string }>;
  secteursDuCabinet(tenantId: string): Promise<string[]>;
  /** Les reports qui touchent les dossiers du cabinet : les siens et ceux d'ALGORIA. */
  reportsDuCabinet(tenantId: string): Promise<ReportDEcheance[]>;
  /** Reporter une échéance d'une période, avec un motif. La date légale ne change pas. */
  poserReport(input: {
    tenantId: string;
    code: string;
    periode: string;
    nouvelleDate: string;
    motif: string;
    source: string | null;
  }): Promise<{ id: string }>;
  retirerReport(tenantId: string, id: string): Promise<{ id: string }>;
  roles(tenantId: string, dossierId: string | null): Promise<RoleComptable[]>;
  plan(tenantId: string, classes: number[] | null): Promise<CompteDuPlan[]>;
  ouvrirCompte(input: {
    tenantId: string;
    code: string;
    libelle: string;
    parent: string;
    sensUsuel?: string | null;
    motif?: string | null;
  }): Promise<string>;
  fermerCompte(tenantId: string, code: string): Promise<void>;
  rouvrirCompte(tenantId: string, code: string): Promise<void>;
  definirLiaison(input: {
    tenantId: string;
    portee: "cabinet" | "dossier";
    porteeId: string;
    roleCode: string;
    compte: string;
    motif?: string | null;
  }): Promise<void>;
  rendreAuPack(input: {
    tenantId: string;
    portee: "cabinet" | "dossier";
    porteeId: string;
    roleCode: string;
  }): Promise<void>;
  /**
   * Arrête (ou confirme) les lignes de la déclaration de TVA, pour le cabinet
   * ou pour un dossier qu'il supervise (R10). `ligne: null` rend au pack.
   */
  arreterDeclarationTva(input: {
    cabinetId: string;
    portee: "cabinet" | "dossier";
    porteeId: string;
    packId: string;
    depuis: string;
    affectations: Array<{ sens: SensDeTva; nature: string; ligne: string | null }>;
    motif?: string | null;
  }): Promise<{ decisions: number }>;
  /**
   * Les réglages comptables (R10) vus d'un cabinet ou d'un dossier, au jour
   * dit : chaque sujet, ses réglages résolus et d'où ils viennent, ce que le
   * Socle applique, et les tables existantes qui le portent déjà.
   */
  reglagesComptables(
    cabinetId: string,
    /** Le dossier vu ; nul : le cabinet lui-même. */
    dossierId: string | null,
    packId: string,
    jour: string,
    locale?: string,
  ): Promise<ReglagesComptables>;
  /**
   * Arrêter (ou CONFIRMER) des réglages comptables, pour tout le cabinet ou
   * pour un dossier qu'il supervise (`app.reglages_comptables_arreter`). Les
   * codes de la règle de change y passent aussi, vers leur table. `valeur:
   * null` rend au pack.
   */
  arreterReglagesComptables(input: {
    cabinetId: string;
    portee: "cabinet" | "dossier";
    porteeId: string;
    packId: string;
    depuis: string;
    valeurs: Array<{ code: string; valeur: string | null }>;
    motif?: string | null;
  }): Promise<{ decisions: number }>;
}

// ------------------------------------------------------------- intégrations
/** Une clé d'API du cabinet, telle que l'écran la voit : jamais la valeur en clair. */
export interface CleApi {
  id: string;
  libelle: string;
  /** Les huit premiers caractères après le préfixe, et les quatre derniers. */
  prefixe: string;
  suffixe: string;
  /** Ce que la clé ouvre : ecritures.lire, pieces.deposer. */
  portees: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** Rendue une seule fois, à la création : la valeur en clair ne se relit jamais. */
export interface CleApiCreee {
  id: string;
  cle: string;
  prefixe: string;
  suffixe: string;
}

/** L'état des intégrations, tel que les tables le disent — rien n'est déclaré. */
export interface EtatIntegrations {
  clesActives: number;
  dernierUsage: string | null;
  /** Les pièces arrivées par l'application PME, sur les mandats. */
  piecesApp30j: number;
  dernierePieceApp: string | null;
  /** Les lignes de relevé importées dans le rapprochement, sur les mandats. */
  lignesReleves30j: number;
  dernierImportReleve: string | null;
  /** Les exports produits par le cabinet. */
  exports30j: number;
  dernierExport: string | null;
}

export interface IntegrationsRepository {
  cles(tenantId: string): Promise<CleApi[]>;
  creerCle(tenantId: string, libelle: string, portees: string[]): Promise<CleApiCreee>;
  revoquerCle(id: string): Promise<void>;
  etat(tenantId: string): Promise<EtatIntegrations>;
}

// --------------------------------------------------------------------- tiers
/**
 * Un tiers : l'auxiliaire d'un compte collectif.
 *
 * Il appartient au DOSSIER, pas au cabinet qui le saisit — « DREAM OPTIC » est
 * un client de la PME A, et la PME B n'a rien à voir dans ses créances.
 */
export interface Tiers {
  id: string;
  nature: NatureTiers;
  code: string;
  raisonSociale: string;
  identifiantFiscal: string | null;
  compteCollectif: string;
  compteLibelle: string | null;
  actif: boolean;
  note: string | null;
  creeLe: string;
  /**
   * La catégorie de l'émetteur au barème d'un droit (le timbre :
   * `ref.categories_de_bareme`), donnée par le cabinet ; nulle : non classé.
   */
  categorieDeBareme: string | null;
}

/** Une catégorie d'émetteur d'un barème, nommée. */
export interface CategorieDeBareme {
  code: string;
  libelle: string;
}

export type NatureTiers = "client" | "fournisseur" | "salarie" | "associe" | "compte_bancaire";

/** Un compte du plan qui accepte un auxiliaire — 401, 411, 425, 442… */
export interface CompteCollectif {
  code: string;
  libelle: string;
  classe: string;
  exigeAuxiliaire: boolean;
}

/**
 * Un fournisseur qu'une personne a nommé au crayon sur un achat lu avec un matricule, et que
 * le fichier des tiers du dossier ne porte pas encore : une proposition, jamais une écriture.
 */
export interface TiersSuggere {
  raisonSociale: string;
  identifiantFiscal: string;
  /** Le nombre d'achats qui le nomment. */
  pieces: number;
  /** Le jour du plus récent. */
  derniere: string;
}

export interface TiersRepository {
  lister(tenantId: string, nature: NatureTiers | null): Promise<Tiers[]>;
  suggeres(tenantId: string): Promise<TiersSuggere[]>;
  comptesCollectifs(): Promise<CompteCollectif[]>;
  creer(input: {
    tenantId: string;
    nature: NatureTiers;
    code: string;
    raisonSociale: string;
    compteCollectif: string;
    identifiantFiscal?: string | null;
    note?: string | null;
  }): Promise<string>;
  modifier(input: {
    id: string;
    raisonSociale: string;
    compteCollectif: string;
    identifiantFiscal?: string | null;
    note?: string | null;
  }): Promise<void>;
  desactiver(id: string, actif: boolean): Promise<void>;
  categoriesDeBareme(locale?: string): Promise<CategorieDeBareme[]>;
  /** Classe l'émetteur au barème d'un droit ; nulle : non classé. */
  classer(id: string, categorie: string | null): Promise<void>;
  /** Les lignes des comptes de tiers : toutes les ouvertes, et les `lettrages` derniers lettrages. */
  lignesDuCompte(input: {
    tenantId: string;
    sens: "facture_achat" | "facture_vente";
    lettrages: number;
  }): Promise<LignesDeTiers>;
  /** Lettre des lignes d'un même compte et d'un même tiers, dont la somme est nulle. */
  lettrer(input: { tenantId: string; ligneIds: string[] }): Promise<string>;
  delettrer(input: { lettrageId: string; motifId: string; note: string | null }): Promise<void>;
}

/** Une ligne du journal sur un compte de tiers, et le lettrage qu'elle porte. */
export interface LigneDeTiers {
  id: string;
  ecritureId: string;
  pieceId: string | null;
  at: string;
  journal: string;
  compte: string;
  libelle: string;
  debit: string;
  credit: string;
  /** Le tiers de la pièce ; `null` : l'écriture n'en nomme aucun. */
  tiersCle: string | null;
  tiersNom: string | null;
  /** Sa facture est réglée en partie : elle ne se lettre qu'une fois soldée. */
  partielle: boolean;
  lettrage: { id: string; code: string; le: string; origine: "automatique" | "manuel" } | null;
}

export interface LignesDeTiers {
  /** Le compte de contrepartie de ce sens, tel que le référentiel du dossier le nomme. */
  compte: string | null;
  lignes: LigneDeTiers[];
  /** Combien de lignes sont lettrées en tout : la liste n'en porte que les dernières. */
  lettrees: number;
}

// ---------------------------------------------------------------- référentiel
/**
 * La déclaration de TVA telle que le référentiel la définit
 * (`ref.tva_declaration_lignes`, `ref.tva_natures`) : ses lignes, et la nature
 * où se range une TVA dont la nature n'a pas été attribuée. Aucun code ni
 * libellé n'est écrit en TypeScript (R4).
 */
/** D'où vient une valeur paramétrée (R10) : le défaut du pack, le cabinet, ce dossier. */
export type OrigineDuParametrage = "dossier" | "cabinet" | "pack";

/**
 * La règle de change d'un dossier (`app.regle_de_change`) : pour chacun des
 * quatre codes (`change.source`, `change.date_retenue`, `change.recul_jours`,
 * `change.ecart`), sa valeur résolue et d'où elle vient. `options` : les
 * valeurs que le référentiel connaît, libellées ; nul pour un nombre (le
 * recul, en jours).
 */
export interface RegleDeChangeDuDossier {
  valeurs: Array<{
    code: string;
    /** Le nom du réglage (`ref.labels`, `reglage_comptable`), traduit. */
    libelle: string;
    valeur: string | null;
    origine: OrigineDuParametrage;
    decideLe: string | null;
    options: Array<{ code: string; label: string }> | null;
  }>;
}

/**
 * Les réglages comptables d'un cabinet ou d'un dossier (`app.reglage_comptable`),
 * sujet par sujet, dans l'ordre du référentiel. Tout texte vient de `ref.labels`
 * (le français à défaut) ; aucun n'est écrit dans le code.
 */
export interface ReglagesComptables {
  /**
   * Le premier jour de l'exercice en cours (la clôture de la fiche fiscale
   * du dossier ; le 1er janvier pour le cabinet ou sans clôture) : la date
   * d'effet proposée d'une décision.
   */
  debutExercice: string;
  sujets: Array<{
    code: string;
    titre: string;
    /** Ce que dit le texte, la pratique des cabinets, le risque en cas de contrôle. */
    texte: string;
    pratique: string;
    risque: string;
    /** Le point qui reste INCERTAIN, à confirmer ; nul s'il n'y en a pas. */
    incertain: string | null;
    sources: Array<{ titre: string; url: string; dateeDu: string | null; consulteeLe: string }>;
    reglages: Array<{
      code: string;
      libelle: string;
      nature: "option" | "nombre";
      valeur: string | null;
      origine: OrigineDuParametrage;
      decideLe: string | null;
      /**
       * La valeur et l'origine au niveau du CABINET (les mêmes vu du cabinet) :
       * arrêter pour tout le cabinet se compare à elles.
       */
      valeurDuCabinet: string | null;
      origineDuCabinet: OrigineDuParametrage;
      /** La référence du défaut du pack (`ref.socle_params.legal_reference`). */
      reference: string | null;
      /**
       * Le Socle applique-t-il la valeur résolue ? Faux : « Enregistré — pas
       * encore appliqué par le Socle ».
       */
      appliquee: boolean;
      /**
       * Ce que le référentiel connaît, et si le Socle applique chaque option
       * (« pas encore appliqué » se dit avant de choisir) ; nul : un nombre.
       */
      options: Array<{ code: string; label: string; appliquee: boolean }> | null;
    }>;
    /** Les droits hors TVA du sujet, tels que le pack les impute (`ref.fiscal_charges`). */
    droits: Array<{
      sens: "facture_achat" | "facture_vente";
      compte: string;
      montantFixe: string | null;
      taux: string | null;
    }>;
    /** Le barème par tranches du sujet (`ref.timbre_baremes`). */
    bareme: Array<{
      /** À qui la tranche s'applique, nommé (`ref.labels`, `bareme_categorie`). */
      categorie: string;
      de: string;
      a: string | null;
      droit: string;
      uniteIncertaine: boolean;
    }>;
    /**
     * Les catégories d'immobilisations du pack : leur compte, leur taux
     * linéaire (100 / durée) et le taux maximal du décret 2008-492 quand il en
     * fixe un.
     */
    categories: Array<{
      code: string;
      libelle: string;
      compte: string;
      tauxLineaire: string;
      tauxMaximal: string | null;
      /** Le taux linéaire de la catégorie dépasse le taux maximal. */
      depasse: boolean;
    }>;
    /**
     * Les natures d'un article vendu (`ref.natures_de_vente`) et leur compte au
     * pack, pour le sujet des ventes ; `repli` : celle d'une vente dont la
     * nature ne se prouve pas, et le compte unique de l'option du cabinet.
     */
    naturesDeVente: Array<{ code: string; libelle: string; compte: string; repli: boolean }>;
  }>;
}

export interface DeclarationTva {
  natureParDefaut: string;
  lignes: Array<{
    code: string;
    /** Traduit ; le français à défaut. */
    label: string;
    sens: SensDUneLigneDeTva;
    /** `null` : la ligne reçoit toutes les natures de son sens. */
    nature: string | null;
    /** Le code de taxe qu'une ligne d'information reçoit ; `null` pour les autres. */
    codeDeTaxe?: string | null;
    /** Ce code couvre une TVA payée et non déduite : une pièce qui ne la dit pas compte TTC. */
    taxeSupportee?: boolean;
    ordinal: number;
    /**
     * R10 : un défaut livré range une TVA sur cette ligne sans qu'un
     * expert-comptable l'ait arrêtée — « à confirmer ».
     */
    incertain: boolean;
  }>;
  /** Les natures, dans l'ordre du référentiel, et leur nom traduit. */
  natures: Array<{ code: string; label: string }>;
  /**
   * Pour chaque (sens, nature), la ligne qui la reçoit et qui l'a décidé : le
   * dossier, son cabinet, ou le pack (`app.declaration_tva`, R10).
   */
  affectations: Array<{
    sens: SensDeTva;
    nature: string;
    ligne: string | null;
    origine: OrigineDuParametrage;
    decideLe: string | null;
  }>;
}

export interface TaxRate {
  code: string;
  label: string;
  rate: string; // chaîne décimale, ex. "0.190"
  validFrom: string;
  validTo: string | null;
  jurisdiction: string;
  /** Le côté qui peut porter ce code ; `tous`, ou absent, pour un taux ordinaire. */
  sens?: SensDUnTaux;
  /** Ce code demande un motif (`motifsDeTvaNonDeductible`). */
  motifRequis?: boolean;
}

/** À quel côté un code de taxe est réservé (`ref.tva_rates.sens`). */
export type SensDUnTaux = "tous" | "achat" | "vente";

/** Pourquoi une TVA ne se déduit pas (`ref.motifs_de_tva_non_deductible`). */
export interface MotifDeTvaNonDeductible {
  code: string;
  libelle: string;
  /** Ce que la comptabilité peut faire pour déduire la prochaine ; nul : rien à dire. */
  aide: string | null;
  /** Les types de pièce qui portent ce motif d'office (un ticket de caisse). */
  typesDePiece: string[];
}

export interface AccountMapping {
  documentKind: "facture_achat" | "facture_vente";
  taxCode: string | null;
  mainAccount: string;
  vatAccount: string;
  counterpartyAccount: string;
  /**
   * Le journal où l'écriture s'inscrit, lu au pack.
   *
   * Il était écrit dans le code — « achat ? ACH : VEN » — et un code de
   * journal appartient au plan de l'organisation, pas au produit (R4). `null`
   * quand le pack ne le dit pas : la proposition REFUSE alors, plutôt que de
   * ranger l'écriture dans un journal inventé qu'aucun grand-livre ne
   * retrouverait.
   */
  journalCode: string | null;
}

/**
 * Ce qu'est une classe du plan comptable : charge, produit, actif ou passif.
 *
 * Le moteur du compte de résultat testait `code.startsWith("6")`. C'est une
 * propriété du plan tunisien écrite dans le code du produit, et la première
 * juridiction numérotant autrement aurait rendu un résultat VIDE — sans
 * aucune erreur à l'écran.
 *
 * La reconnaissance se fait par PRÉFIXE, le plus long d'abord : c'est la règle
 * du plan lui-même, et elle vaut aussi pour un compte qu'un cabinet a créé et
 * qui n'est pas dans le plan livré.
 */
export interface AccountClass {
  prefix: string;
  nature: "charge" | "produit" | "actif" | "passif";
}

export interface FiscalCharge {
  code: string;
  label: string;
  documentKind: "facture_achat" | "facture_vente";
  accountCode: string;
  fixedAmount: string | null;
  /**
   * Le droit entre dans la BASE de la TVA (`ref.fiscal_charges.taxable` : le
   * FODEC, Code de la TVA art. 6-I, cité par le référentiel). La lecture
   * l'admet dans l'équation de la facture (`normaliser-montants.ts`).
   */
  taxable: boolean;
  legalReference: string | null;
}

// ------------------------------------------------------------------- capture
export type PieceStatus =
  "capturee" | "lue" | "proposee" | "comptabilisee" | "supervisee" | "retournee";

export interface Piece {
  id: string;
  tenantId: string;
  entityId: string | null;
  status: PieceStatus;
  source: "photo" | "pdf";
  /** Les trois lieux : l'espace privé, la bibliothèque de la société, le cabinet. */
  vis: Visibility;
  storagePath: string;
  createdAt: string;
  /**
   * Le type de la pièce (facture d'achat, de vente…) et ce qu'on en sait :
   * lu par Malica (`a_confirmer`), tranché par une personne (`confirme`),
   * ou encore inconnu. Le verrou R2 n'accepte une écriture que sur un type
   * confirmé : dans un dossier tenu par un cabinet, c'est le cabinet qui
   * l'établit, sens compris — jamais la PME (29 octobre 2026).
   */
  documentKind: string | null;
  documentKindStatut: "a_determiner" | "a_confirmer" | "confirme";
  /** Le côté déclaré à l'import d'un type rangé des deux côtés (un avoir, un bon). */
  coteDeclare?: "facture_achat" | "facture_vente" | null;
  /** La facture dont cette pièce est issue — un reçu, un justificatif. */
  sourcePieceId: string | null;
  /** La photo que celle-ci remplace (« Reprendre la photo ») : sa version précédente. */
  remplace: string | null;
  /** La photo qui a remplacé celle-ci : elle a quitté les listes, jamais effacée. */
  remplaceePar: string | null;
  /**
   * La photo qui fait foi : celle-ci, ou la dernière de sa chaîne de reprises.
   * Le lien d'une version précédente y mène en un geste, même après A → B → C.
   */
  versionCourante: string;
  /**
   * Quand le dirigeant a décidé de garder la pièce chez lui.
   *
   * `null` ne veut pas dire « non » : il veut dire « pas encore répondu », et
   * c'est à cela que l'écran reconnaît qu'il doit poser la question. Sans
   * cette distinction, `vis = "personnel"` disait à la fois « j'ai décidé »
   * et « je n'ai rien dit », et la question revenait à chaque visite.
   */
  gardeeLe: string | null;
  /**
   * Quand la pièce est partie chez le cabinet — posé par la base au passage
   * en `partage`, et seulement là. L'écran « Envoyé » et la trace de la pièce
   * disent « chez AUDICORP depuis 10:42 » avec cette heure-là, pas celle du
   * téléphone.
   */
  transmiseLe: string | null;
}

export interface Token {
  page: number;
  ordinal: number;
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Ce qu'on peut demander sur une pièce envoyée : au propriétaire, ou au cabinet. */
export type DemandeSurPiece = "rappel" | "suppression";

/** À qui la demande est faite : le siège au propriétaire, le propriétaire au cabinet. */
export type EtapeDeDemande = "proprietaire" | "cabinet";

/**
 * Un fait d'une demande. Une demande n'est pas une ligne qui change d'état :
 * c'est une suite de faits, et l'état courant est le dernier inscrit (R7).
 */
export interface FaitDeDemande {
  objet: DemandeSurPiece;
  /** `retiree` : la demande n'a plus d'objet (la pièce est revenue au privé par un rappel accordé). */
  fait: "demandee" | "accordee" | "refusee" | "retiree";
  note: string | null;
  createdAt: string;
  etape: EtapeDeDemande;
}

/**
 * L'ÉTAT d'une demande à une étape : son dernier fait, lu par la base
 * (`app.etat_des_demandes`). `transmise` : accordée par le propriétaire sur une
 * pièce chez le comptable, elle y est partie — c'est alors l'état de l'étape
 * « cabinet » que son auteur attend.
 */
export interface EtatDeDemande {
  objet: DemandeSurPiece;
  etape: EtapeDeDemande;
  fait: FaitDeDemande["fait"];
  note: string | null;
  createdAt: string;
  transmise: boolean;
}

/** Un paiement inscrit sur une pièce. Un fait, jamais réécrit (R7). */
export interface PaiementDUnePiece {
  /** Dette éteinte comptabilisée, net + retenues qualifiées ; jamais le montant du reçu. */
  detteEteinteMineur?: number | null;
  id: string;
  moyenCode: string;
  /** En unités mineures. Nul quand rien n'a encore été payé. */
  montantMineur: number | null;
  devise: string;
  /** Les décimales de SA devise (`ref.devises`) : celles qui rendent son montant lisible. */
  decimales: number;
  payeLe: string | null;
  /** La photo du talon, du ticket ou de l'avis — une pièce à part entière. */
  justificatifPieceId: string | null;
  createdAt: string;
  /** Le numero du cheque, de la traite, la reference du virement. */
  reference: string | null;
  /** Le paiement que cette ligne eteint, si c'est une annulation. */
  annulePaiementId: string | null;
  /** Le motif de l'annulation, sur une ligne d'annulation. */
  annulationMotifId?: string | null;
  /**
   * Eteint : annule, ou annulation d'un autre.
   *
   * Les deux faces, repondues par la base. « Ce qui est paye aujourd'hui »
   * est la somme des lignes NON eteintes — une seule definition, un seul
   * endroit, et aucun ecran qui choisit.
   */
  eteint: boolean;
  /**
   * L'écriture d'annulation proposée qui attend l'expert, s'il y en a une :
   * dans un dossier confié, la PME annule, l'expert inscrit (24 octobre 2026).
   */
  annulationAInscrire?: string | null;
}

/** Le règlement d'une facture, tel que `reglementsDesFactures` le rend ; montants en unités mineures. */
export interface ReglementDUneFacture {
  pieceId: string;
  devise: string;
  decimales: number;
  /** Le total, retenue comprise ; nul s'il n'est pas prouvé. */
  totalMineur: number | null;
  avoirsMineur: number;
  retenueMineur: number;
  retenueAVerifier: boolean;
  /** La pièce est un avoir : elle réduit une facture, elle ne se paie pas. */
  avoir: boolean;
  /** La même pièce est déjà au dossier. */
  doublon: boolean;
  /** Le client dit par une personne, sinon lu. */
  client: string | null;
  /** Le numéro de la facture, tel que le papier le porte ; nul s'il n'est pas lu. */
  numero: string | null;
  /** L'échéance imprimée ou corrigée, AAAA-MM-JJ ; nulle quand le papier n'en porte pas ou qu'elle ne se lit pas. */
  echeance: string | null;
  reglements: Array<ReglementAJuger & { payeLe: string | null }>;
}

/** Ce qu'un achat payé en espèces peut coûter (`app.amende_pour_especes`), dans la devise des livres. */
export interface AmendePourEspeces {
  /** Le montant à partir duquel la loi la prévoit. */
  seuil: string;
  amende: string;
  devise: string;
  /** Le texte qui la prévoit. */
  reference: string;
}

/**
 * Ce qui reste dû d'une pièce, tel que la base le compte (`app.solde_de_la_piece`) : la règle qui
 * accepte un règlement et l'écran qui le propose lisent la même chose. En unités mineures.
 */
export interface SoldeDUnePiece {
  devise: string;
  /** Le total, retenue comprise ; nul s'il n'est pas prouvé. */
  totalMineur: number | null;
  eteintMineur: number;
  /** Les avoirs rattachés, déjà déduits du reste. Un avoir ne réduit qu'une facture. */
  avoirs: Array<{ pieceId: string; reference: string | null; montantMineur: number }>;
  /** La retenue imprimée qu'aucune écriture n'a encore constatée ; 0 sans retenue. */
  retenueMineur: number;
  /** Payé au-delà du net alors que la facture imprime une retenue. */
  retenueAVerifier: boolean;
  /** Une comptabilité tient le dossier et voit la pièce : elle est avertie. */
  suivieParLaComptabilite: boolean;
}

/** Un code du référentiel et son libellé dans la langue de l'écran. */
export interface CodeLibelle {
  code: string;
  libelle: string;
}

/**
 * Un champ tel que le lecteur prouvé l'a lu (`capture.champs_lus`). La famille
 * d'experts et le rôle ne sont pas recopiés dans la ligne : ils se lisent par
 * le champ de la grille (`ref.grille_champs` → `ref.concepts`).
 */
export interface ChampObserve {
  /** Le code du champ dans la grille. */
  code: string;
  /** Le libellé du champ dans la grille (le référentiel ne le traduit pas encore). */
  libelle: string;
  /** À qui appartient la notion sur la pièce ; nul : elle ne porte sur aucune partie. */
  role: CodeLibelle | null;
  /** La famille d'experts qui lit ce champ. */
  expert: CodeLibelle | null;
  statut: "prouve" | "conforme" | "signale" | "absent" | "deduit" | "coupe";
  /** La valeur lue, telle que le moteur l'a inscrite ; nulle sans citation (R2). */
  valeur: string | null;
  /**
   * Le libellé de la valeur quand elle est un code du domaine de sa notion (le sens d'un
   * mouvement, la nature d'une opération bancaire), dans la langue de l'écran, à défaut en
   * français ; nul pour une valeur libre (un montant, une date, un nom).
   */
  valeurLibelle: string | null;
  /** La n-ième ligne d'un tableau, à partir de 1 ; nul hors tableau. */
  rang: number | null;
  /** L'instance d'un champ de groupe (le code du taux) ; nulle sinon. */
  instance: string | null;
  /** Les jetons qui portent la valeur, ou la case où elle devrait être. */
  citations: unknown[];
  /** Ce que l'expert dit du champ sans le refuser. */
  avertissement: CodeLibelle | null;
}

/**
 * La dernière lecture prouvée d'une pièce, en OBSERVATION : ce que le moteur a
 * lu, sans rien changer à la lecture retenue.
 */
export interface LectureObservee {
  lectureId: string;
  issue: "prouvee" | "signalee" | "ambigue" | "aucune";
  /** La grille lue : son code et son nom. */
  grille: CodeLibelle | null;
  /** L'heure de l'inscription, celle de la base. */
  le: string;
  /** Triés par rang (hors tableau d'abord), puis par parcelle et code du champ. */
  champs: ChampObserve[];
}

/** Un motif d'annulation du referentiel, traduit. */
export interface MotifDAnnulation {
  id: string;
  code: string;
  libelle: string;
  exigeUneNote: boolean;
  /** Le motif sert à corriger un règlement, à retirer « pas encore payé », ou à la base. */
  pour: "reglement" | "non_paye" | "systeme";
  /** Proposé à la personne ; sinon seulement lu dans l'historique. */
  proposable: boolean;
  /** Vrai : la correction réinscrit un règlement. Faux : il est seulement retiré. */
  remplace: boolean;
}

export interface Citation {
  field: string;
  page: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  zone: string | null;
}

export interface Extraction {
  id: string;
  contract: string;
  payload: unknown;
  flags: Array<{ field: string; code: string; detail?: string }>;
  createdAt: string;
}

/** Un matricule fiscal lu, et le champ de lecture qui le cite (`references.…`). */
export interface MatriculeLu {
  valeur: string;
  champ: string;
}

/** Les matricules fiscaux lus sur la pièce (`PieceDossier.matricules`) ; `null` : non lu. */
export interface MatriculesLus {
  emetteur: MatriculeLu | null;
  client: MatriculeLu | null;
}

/**
 * L'identifiant fiscal ÉTRANGER du client (`PieceDossier.identifiantEtranger`) : dit au crayon
 * (`dit`), il l'emporte sur la lecture. `pays` est nul quand la forme ne le dit pas. Une forme
 * reconnue n'est pas un identifiant vérifié.
 */
export interface IdentifiantEtranger {
  pays: string | null;
  valeur: string;
  champ: string;
  dit: boolean;
}

/** La TVA de chaque taux et leur total, prouvés par le jugement (`PieceDossier.tvaDuJugement`). */
export interface TvaDuJugement {
  total: string;
  origineDuTotal: "lue" | "somme";
  parTaux: Array<{
    /** Le taux décimal du paramétrage (« 0.07 »). */
    taux: string;
    /** Le code de TVA lu sur la ligne, s'il l'est. */
    code: string | null;
    base: string;
    tva: string;
    imprimee: string | null;
    origine: "lue" | "calculee" | "ecart";
  }>;
}

export interface PieceDossier {
  piece: Piece;
  /**
   * Les octets de la pièce, pas une URL.
   *
   * Une URL signée supposait un stockage qui en émettait. Les pièces sont
   * servies par l'API, sous cookie de session : ni un `<img src>` vers une
   * autre origine ni une règle CSS `url()` n'emporteraient ce cookie. On
   * transporte donc le contenu, et la visionneuse en fabrique ce qu'il lui faut.
   *
   * `null` : les octets n'ont pas été rendus. `fichierAbsent` dit pourquoi : `true`, la ligne
   * existe et son fichier n'est jamais arrivé (un dépôt interrompu) ; `false`, une panne du
   * moment. C'est une information, pas une erreur à masquer.
   */
  contenu: ArrayBuffer | null;
  fichierAbsent: boolean;
  extraction: Extraction | null;
  /**
   * Les précisions posées par la personne, par champ, la dernière faisant
   * foi. Le payload de l'extraction rendu ici les intègre déjà ; elles sont
   * exposées à part pour que l'écran sache ce qui vient d'elle.
   */
  precisions: Record<string, string>;
  /**
   * Ce que la personne a corrigé sur la facture elle-même (le crayon, 10
   * novembre 2026) : la valeur saisie, la valeur LUE qui reste, qui a saisi et
   * quand. Le cabinet les lit comme la PME.
   */
  corrections: CorrectionDeLecture[];
  /** Ce que la personne a confirmé tel que lu (« C'est juste ») : le cabinet le voit. */
  confirmations?: ConfirmationDeLecture[];
  /**
   * Les champs que l'arithmétique de la dernière lecture a VÉRIFIÉS (chemins de
   * citation) : « prouvé par le calcul », à côté de « lu » et de « saisi ».
   */
  prouves: string[];
  /** Les décimales de la devise de la pièce au référentiel (R4) ; `null` si elle n'y est pas. */
  decimalesDeLaPiece: number | null;
  /**
   * La devise dans laquelle la pièce se règle, celle que la base exige d'un règlement
   * (`app.devise_de_la_piece`), et ses décimales. Elle peut différer de celle des montants
   * affichés quand la comptabilité a écrit une facture étrangère en dinars.
   */
  deviseDuReglement: { code: string; decimales: number } | null;
  /**
   * Le client que la dernière lecture a nommé (`ref.grille_parties`, rôle `client`), ou `null`.
   * Sur une vente, c'est lui que l'écran nomme : l'émetteur est la société elle-même.
   */
  client?: string | null;
  /**
   * La base qu'un code de TVA à taux nul prouve (TTC − droits) quand la base
   * SAISIE ne fait pas tenir la facture : l'écran la propose en un geste.
   * `null` sinon.
   */
  /**
   * La retenue à la source que le dernier jugement a retenue, et le dû avant elle
   * (« Total TTC ») ; le TTC lu est alors le net à payer. `null` sans retenue.
   */
  retenue?: { montant: string; totalTtc: string } | null;
  /**
   * La TVA de chaque taux et leur total, que le jugement a prouvés (12 décembre 2026) : le
   * calcul de la proposition, jamais un calcul d'écran. `origine` d'un taux : `lue` (la pièce
   * imprime la même), `calculee` (elle ne l'imprime pas), `ecart` (elle imprime autre chose,
   * `imprimee`). Le total : `lue` (imprimé) ou `somme` (des taux). `null` dès qu'une base manque.
   */
  tvaDuJugement?: TvaDuJugement | null;
  baseProposee: string | null;
  /**
   * La pièce se lit dans l'ARCHIVE d'une comptabilité dont le mandat a pris fin
   * (`mandatClosLe`, AAAA-MM-JJ) : lecture seule, aucun geste. `null` partout
   * ailleurs — y compris chez la même comptabilité, mandatée de nouveau.
   */
  archive: { mandatClosLe: string } | null;
  /**
   * La remise globale lue au pied par le sudoku, montrée sans crayon : la base HT lue est
   * déjà nette, la corriger ne changerait aucun total. `prouvee` : l'arithmétique l'a fermée.
   * `null` sans remise lue.
   */
  remiseLue?: { valeur: string; prouvee: boolean } | null;
  /**
   * Le TTC que la pièce imprime AVANT son timbre quand elle imprime aussi un net à payer qui en
   * diffère (12 décembre 2026), en décimales de sa devise ; montré sans crayon. `null` sinon.
   */
  ttcImprime?: { valeur: string; prouvee: boolean } | null;
  /** Les matricules fiscaux lus, émetteur et client, avec le champ qui les cite. */
  matricules?: MatriculesLus;
  identifiantEtranger?: IdentifiantEtranger | null;
  /**
   * Où elle en est chez le cabinet — envoyée, vue, corrigée, prise en charge —
   * ou `null` si elle n'y est jamais partie. Le mot se dérive au Socle
   * (`statut-d-envoi.ts`), le même pour la PME et le cabinet.
   */
  suivi: SuiviDEnvoi | null;
  /** Voir `PieceLue.circuit` : le passage siège → propriétaire, dans la société. */
  circuit: CircuitInterne | null;
  /** Voir `PieceLue.lectureRefusee` : le motif, tant que la pièce n'est pas lue. */
  lectureRefusee?: LectureRefusee | null;
  /**
   * Les montants que le cabinet a arrêtés en prenant la pièce en charge, ou
   * `null` avant : la lecture fait alors foi. Le cabinet décide ; la PME n'en
   * voit que les montants, jamais l'écriture (1er novembre 2026).
   */
  montantsDuCabinet?: MontantsDuCabinet | null;
  /**
   * Prise en charge, mais son écriture ne se lit pas comme une facture (une
   * contrepartie du côté de la pièce, des totaux qui ne se recoupent pas) :
   * aucun montant n'est publié, la pièce garde sa lecture, et le cabinet le voit.
   */
  ecritureIllisible?: boolean;
  citations: Citation[];
  tokens: Token[];
}

/** Une composante de la facture corrigée à la main : une précision, jamais une réécriture (R7). */
export interface CorrectionDeLecture {
  /** Le chemin de citation du champ (`totals.vat`, `other_charges[0].amount`). */
  champ: string;
  /** La valeur retenue, celle de la personne. */
  valeur: string;
  /** Ce que la lecture avait lu, intact ; `null` si elle n'avait rien lu. */
  lue: string | null;
  /** Le nom de la personne qui a saisi, tel que la base le donne à qui lit la pièce. */
  par: string | null;
  le: string;
  /** La valeur saisie redit la valeur lue : « C'est juste », pas une correction. */
  confirme?: boolean;
}

/** Un champ que la personne a confirmé tel que lu (« C'est juste »), et qui l'a dit. */
export interface ConfirmationDeLecture {
  champ: string;
  par: string | null;
}

/**
 * Le jugement rendu APRÈS une correction : c'est lui, jamais l'écran, qui dit
 * si la facture tombe juste (R3). Les montants sont ceux que le moteur
 * retient, aux décimales de la devise du référentiel (R4).
 */
export interface JugementDUneCorrection {
  /** La facture tombe juste : le moteur a tranché une lecture qui ferme. */
  ferme: boolean;
  /** L'état de la normalisation (`tranche`, `incoherent`, `illisible`…). */
  etat: string;
  devise: string | null;
  /** Les montants retenus ; `null` quand le moteur n'en retient aucun. */
  montants: {
    baseHt: string | null;
    tva: string | null;
    droits: Array<string | null>;
    ttc: string | null;
    /** La retenue à la source que le moteur retient (jamais nulle) ; absente sans retenue. */
    retenue?: string | null;
  } | null;
  /** Les champs à vérifier, par chemin de citation, quand la facture ne ferme pas. */
  aVerifier: string[];
}

/** Une retenue à la source du référentiel, à choisir au crayon (`retenuesAChoisir`). */
export interface ChoixDeRetenue {
  code: string;
  /** Une fraction : « 0.015 », jamais 1,5. */
  taux: string;
  /** Le libellé, dans la langue demandée (sans pourcentage : le taux se dit à part). */
  libelle: string;
  /** Le seuil TTC propre au taux, ou `null` sans seuil. */
  seuil: string | null;
  /** Ce sur quoi le taux s'applique : le TTC (HT + TVA) ou la TVA. */
  base: "ttc" | "tva";
  /** `ir` : impôt sur le revenu ; `tva` : TVA retenue. */
  famille: "ir" | "tva";
  sens: "tous" | "achat" | "vente";
}

/** HT, TVA, droits et TTC d'une pièce, tirés de l'écriture prise en charge. */
export interface MontantsDuCabinet {
  baseHt: string;
  tva: string;
  ttc: string;
  /** Un droit hors TVA par code du pack (`ref.fiscal_charges`), non nul. */
  droits: Array<{ code: string; amount: string }>;
  /** La devise, le sens et la date de l'écriture : le cabinet en décide aussi. */
  devise: string;
  documentKind: string;
  dateEcriture: string;
}

export interface NewPiece {
  tenantId: string;
  entityId: string | null;
  file: Blob;
  fileName: string;
  source: "photo" | "pdf";
  vis: Visibility;
  idempotencyKey: string;
}

/**
 * Le suivi d'une opération à travers ses appels : l'identifiant de trace né à
 * la capture (`x-malica-trace`), et la clé d'idempotence du pas (`x-malica-cle`)
 * — un renvoi après reconnexion réutilise les deux, et l'API ne le compte
 * qu'une fois. Voir `MEMOIRE-DU-PROJET.md`.
 */
export interface SuiviDeTrace {
  trace: string;
  cle?: string;
}

/** La ligne d'une pièce, sans ses octets — ce que `enregistrer` écrit. */
export interface NouvellePiece {
  tenantId: string;
  entityId: string | null;
  source: "photo" | "pdf";
  /**
   * Où la pièce naît. `personnel`, toujours, depuis le 7 octobre 2026 : rien
   * ne part avant d'être connu, et la destination se répond ensuite, sur
   * l'écran de capture (`visibilite-a-la-capture.ts`).
   */
  vis: Visibility;
  /** Générée AVANT tout appel : la même clé rend la même pièce, toujours. */
  idempotencyKey: string;
  contentType: string | null;
  /**
   * Ce que la personne a DÉCLARÉ au moment de la photo.
   *
   * Déclaré, pas vérifié : la pièce naît « a_confirmer », et la lecture
   * pourra le contredire — c'est elle qui tranche, par la position du
   * matricule. Une déclaration est une intention, pas une preuve.
   *
   * Nul quand la question n'a pas été posée : un import, une reprise.
   */
  documentKind?: string | null;
  /**
   * Le côté déclaré avec un type rangé des deux côtés : « Ventes → Avoir » est un avoir sur vente.
   * Une déclaration, comme le type : la lecture l'emporte quand elle prouve le côté.
   */
  coteDeclare?: "facture_achat" | "facture_vente" | null;
  /**
   * La facture dont cette pièce est issue : un reçu de paiement, un
   * justificatif. Sans ce lien, le cabinet voit un document flottant et
   * personne ne peut dire ce qu'il atteste.
   */
  sourcePieceId?: string | null;
  /**
   * Pour un reçu : les règlements qu'il atteste, inscrits avec lui. Un reçu
   * sans cette liste ne saurait pas qu'il ne compte plus quand l'un d'eux est
   * annulé.
   */
  paiementsAttestes?: string[] | null;
  /**
   * La pièce que cette photo REMPLACE (« Reprendre la photo ») : la nouvelle
   * prend sa place — retour en cours, rattachements, file du cabinet —, et
   * l'ancienne reste comme version précédente.
   */
  remplace?: string | null;
}

/**
 * Une pièce telle que l'écran « Vos documents » doit la montrer.
 *
 * L'état seul ne suffisait pas : une liste qui dit « comptabilisée » sans dire
 * DE QUI ni COMBIEN oblige à ouvrir chaque ligne pour reconnaître sa facture.
 * Ce que Malica a lu vient donc avec — et vaut `null` tant qu'elle n'a pas lu.
 */
export interface PieceLue {
  id: string;
  status: PieceStatus;
  createdAt: string;
  /**
   * Le compte qui a déposé la pièce (`pieces.created_by`) : le siège. Le
   * prénom, lui, vient du circuit ; l'identifiant sert à regrouper sans
   * confondre deux personnes du même prénom.
   */
  auteurId: string | null;
  /**
   * Un reçu généré depuis une pièce, ou le justificatif d'un paiement : il
   * accompagne une autre pièce et ne se lit jamais (`app.piece_accompagne`,
   * la même règle que le verdict de lecture). Jamais « à lire ».
   */
  accompagne?: boolean;
  /**
   * Un document joint à sa pièce — un BL ou un avoir joint à sa facture, un
   * document non lu joint à une pièce lue (`app.piece_jointe`, planche 3) :
   * il part avec elle, sans lecture. Jamais « à lire », jamais « à envoyer »
   * à lui seul.
   */
  jointe?: boolean;
  /**
   * Où la pièce est — et c'est ce qui décide si elle peut être lue.
   *
   * Une pièce `personnel` n'est jamais lue (B6). L'écran qui l'affiche doit
   * donc le DIRE, plutôt que de la ranger avec celles qui attendent leur
   * tour : trente pièces privées disaient « en attente de lecture » alors
   * qu'elles n'attendaient rien.
   */
  vis: Visibility;
  /** Le jour où le dirigeant a DÉCIDÉ de la garder chez lui ; `null` s'il n'a rien décidé. */
  gardeeLe?: string | null;
  /** Quand elle est partie chez le cabinet (la base le pose au passage en `partage`). */
  transmiseLe?: string | null;
  /** Où elle en est chez le cabinet ; `null` si elle n'y est jamais partie. */
  suivi?: SuiviDEnvoi | null;
  /**
   * Le passage siège → propriétaire, et le côté de la personne qui regarde
   * (`app.circuit_de_la_piece`) ; `null` pour qui n'est pas de la société.
   */
  circuit?: CircuitInterne | null;
  /** L'émetteur, tel que la lecture l'a relevé. */
  emetteur: string | null;
  /** La date portée par le DOCUMENT, qui décide de son mois. */
  dateDocument: string | null;
  /** Une déclaration déposée par la comptabilité : elle porte sa période. */
  declaration?: DeclarationDeLaPiece | null;
  kind: "facture_achat" | "facture_vente" | null;
  /**
   * La société a une comptabilité (un mandat en vigueur) : le même fait que
   * `identity.monCabinet`, lu une fois par société dans la liste. `false` : la
   * pièce n'a personne à qui partir (`statutPme` : « Rangée »). Absent : on ne
   * sait pas, et le statut ne change pas.
   */
  comptabilite?: boolean;
  /**
   * Le jour du dernier export de la bibliothèque qui a remis cette pièce à un
   * comptable extérieur (G5). `null` : jamais remise. Absent : on ne sait pas.
   */
  remiseLe?: string | null;
  /**
   * Le type de document retenu par la base (`pieces.document_kind`), tous
   * types confondus — celui qui range la pièce dans son dossier. `kind`, lui,
   * ne dit que le sens lu (achat ou vente).
   */
  typeDeDocument: string | null;
  /**
   * La grille du type que le sudoku a lu HORS FACTURE, d'après le titre imprimé (`pv_ago`,
   * `releve_bancaire`, `recu_quittance`…) ; absent ou nul : une facture. L'écran s'en sert pour
   * dire ce qu'est la pièce et ne pas lui réclamer un fournisseur ni un TTC.
   */
  typeLu?: string | null;
  /**
   * Le même type, par son code de type de document (`pv_ago`, `releve_bancaire`,
   * `recu_de_paiement`) : `referentiel.typesDeDocument` le nomme en fr, en et ar. Nul ou absent :
   * une facture (ou un type que le référentiel ne nomme pas).
   */
  typeLuDocument?: string | null;
  /**
   * Le type lu hors facture ne porte pas de total dans sa grille (relevé, procès-verbal) : l'écran ne
   * lui réclame ni total, ni base HT, ni TVA. Absent : une facture, ou un type qui attend un total.
   */
  typeSansTotal?: boolean;
  /**
   * Le montant de la pièce, chaîne décimale du Socle : le TTC, ou le net à payer quand une
   * retenue à la source est tranchée (même règle que la fiche).
   */
  total: string | null;
  /** La retenue tranchée et le TTC avant elle ; `null` ou absent : aucune. */
  retenue?: { montant: string; totalTtc: string } | null;
  /**
   * La base HT et la TVA que la lecture a rendues, chaînes décimales du Socle ; `null` : non
   * lues. L'étape « Vérifier la lecture » les montre, pour que la somme se relise (OCR-40).
   */
  ht?: string | null;
  tva?: string | null;
  devise: string | null;
  /** Les décimales de `devise` au référentiel (`ref.devises`) ; `null` si elle n'y est pas. */
  decimales?: number | null;
  /**
   * Ce que la pièce doit DIRE avant de partir : un total absent, que rien ne prouve, un avoir
   * (`alerteDeLecture`, une seule règle). `null` ou absent : rien à dire.
   */
  alerte?: AlerteDeLecture | null;
  /**
   * Les cases que le jugement dit « à vérifier » et que personne n'a réglées (9 décembre 2026) :
   * la Bibliothèque les compte. 0 ou absent : rien à vérifier.
   */
  casesAVerifier?: number;
  /** Un côté proposé par la PME au cabinet qui tient les livres, pas encore tranché. */
  sensAConfirmer?: boolean;
  /**
   * Pourquoi Malica a refusé de lire cette pièce — `null` si elle ne l'a pas
   * refusée, ou si elle a été lue depuis. `motif` est le CODE de la base
   * (`plafond_atteint`, `licence_suspendue`…), jamais une phrase : l'écran le
   * traduit. Une pièce refusée est photographiée et rangée, seulement non lue.
   */
  lectureRefusee?: LectureRefusee | null;
  /**
   * Le dernier travail de lecture de la pièce, tel que la file durable le
   * dérive — `null` si aucune lecture n'a été demandée. C'est ce qui permet
   * à TOUS les écrans de dire qu'une lecture a échoué (`issueDeLecture`).
   */
  lecture?: DerniereLecture | null;
}

/** Un refus de lecture, tel que la base l'a inscrit. */
export interface LectureRefusee {
  motif: string;
  le: string;
}

/**
 * Une pièce qui en accompagne une autre, telle que sa fiche la montre
 * (`public.piece_qui_accompagne`). Les libellés sont déjà traduits.
 */
export interface PieceQuiAccompagne {
  genre: "recu" | "justificatif";
  vis: Visibility;
  creeLe: string;
  /** La pièce à laquelle elle est rattachée, résumée par sa lecture. */
  mere: {
    id: string;
    typeDeDocument: string | null;
    emetteur: string | null;
    date: string | null;
    /** Le TTC lu, chaîne décimale du Socle. */
    ttc: string | null;
    devise: string | null;
  } | null;
  /** Ce que le reçu atteste, ou ce que le justificatif prouve. */
  reglements: ReglementAccompagne[];
  /** Faux dès qu'un de ces règlements est éteint. */
  vaut: boolean;
  /** L'extinction qui la fait ne plus compter : sa date, son motif traduit. */
  annulation: { paiementId: string; le: string; motif: string } | null;
  /** Justificatif : les règlements du dossier sans preuve, où il peut aller. */
  candidats: CandidatAuJustificatif[];
}

export interface ReglementAccompagne {
  id: string;
  moyenCode: string;
  /** « Chèque » */
  moyen: string;
  /** « par chèque » */
  moyenPar: string;
  /** « Talon de chèque » */
  nomDeLaPreuve: string;
  montantMineur: number | null;
  devise: string;
  /** Les décimales de sa devise (`ref.devises`). */
  decimales: number;
  payeLe: string | null;
  eteint: boolean;
}

export interface CandidatAuJustificatif {
  id: string;
  moyenCode: string;
  moyen: string;
  montantMineur: number | null;
  devise: string;
  /** Les décimales de sa devise (`ref.devises`). */
  decimales: number;
  payeLe: string | null;
  pieceId: string;
  /** L'émetteur lu sur la pièce du règlement. */
  tiers: string | null;
}

/**
 * Le rangement d'un papier de l'espace privé (planche 10) : un rayon (un code
 * proposé, ou le nom d'un rayon à soi) et, s'il y en a un, son nom.
 */
export interface RangementPrive {
  pieceId: string;
  rayon: string;
  nom: string | null;
}

/**
 * La note courte qu'une personne pose sur une pièce (`capture.notes_de_piece`). Elle se lit comme la
 * pièce, se fige dès que la pièce est transmise, et n'est donnée à aucun modèle.
 */
export interface NoteDeLaPiece {
  /** Le texte, ou `null` : aucune note (ou la personne ne la lit pas). */
  texte: string | null;
  ecriteLe: string | null;
  /** La note se change encore : la pièce n'est ni transmise, ni archivée, ni remplacée. */
  modifiable: boolean;
  /** La longueur maximale en caractères, réglée à la Tour (`plateforme.reglages_note_de_piece`). */
  longueurMax: number;
}

export interface CaptureRepository {
  /** La note d'une pièce, son état et sa borne. */
  noteDeLaPiece(pieceId: string): Promise<NoteDeLaPiece>;
  /** Écrire, remplacer ou (texte vide) effacer la note, par sa porte (`piece_note_ecrire`). */
  ecrireLaNote(
    pieceId: string,
    texte: string,
  ): Promise<{ pieceId: string; texte: string | null; ecriteLe: string | null }>;
  /** Son Mon espace hors des sociétés quittées : il part avec son compte (lot 4). */
  monEspaceHorsSociete(): Promise<PieceDeMonEspace[]>;
  /** Les rangements de son espace privé dans cette société ; à soi seul (planche 10). */
  mesRangementsPrives(tenantId: string): Promise<RangementPrive[]>;
  /** Ranger un papier privé dont on est l'auteur : son rayon, et son nom s'il en a un. */
  rangerPrive(pieceId: string, rayon: string, nom: string | null): Promise<RangementPrive>;
  /**
   * Renommer un rayon de son espace privé : le mot change sur tous ses rangements de la société,
   * jamais sur ceux d'un autre. Renvoie combien de papiers ont changé de rayon.
   */
  renommerRayon(tenantId: string, ancien: string, nouveau: string): Promise<{ renommes: number }>;
  /**
   * Les deux pas d'un dépôt, séparés pour que la file hors ligne reprenne
   * entre les deux : la ligne d'abord (même clé → même pièce), les octets
   * ensuite (redéposer remplace). Une application tuée au milieu rejoue le pas
   * manquant, jamais les deux.
   */
  enregistrer(piece: NouvellePiece, suivi?: SuiviDeTrace | null): Promise<string>;
  deposerOctets(
    pieceId: string,
    octets: Blob,
    contentType: string,
    suivi?: SuiviDeTrace | null,
  ): Promise<void>;
  /**
   * La note justificative d'une écriture sans justificatif externe : le serveur compose la page
   * de la pièce (née par `collab.deposerDocument`, d'un type que Malica établit) et la scelle.
   */
  etablirLaNote(pieceId: string, objet: string, langue: string): Promise<void>;
  /** Les deux pas d'un trait, pour qui n'a pas de file — le cabinet, un import. */
  register(input: NewPiece): Promise<string>;
  list(tenantId: string): Promise<Piece[]>;
  /**
   * Les pièces d'un dossier, chacune avec sa dernière lecture.
   *
   * Une seule requête pour tout l'écran : demander la lecture pièce par pièce
   * ferait autant d'allers-retours que de documents, et l'écran s'ouvre sur
   * un mois qui peut en compter cinquante.
   */
  listAvecLecture(tenantId: string): Promise<PieceLue[]>;
  /**
   * Les pièces de PLUSIEURS sociétés en un aller-retour, une entrée par
   * société demandée (vide si l'appelant n'y voit rien), dans l'ordre demandé.
   * La bibliothèque d'un propriétaire de cent sociétés faisait cent appels.
   */
  listAvecLectureDesSocietes(
    tenantIds: readonly string[],
  ): Promise<Array<{ tenantId: string; pieces: PieceLue[] }>>;
  /**
   * Inscrire un paiement sur une pièce. Append-only (R7).
   *
   * Un acompte puis un solde font DEUX lignes : une colonne sur la pièce
   * dirait « payée par chèque » là où il y a eu des espèces le 3 et un
   * chèque le 28. Une erreur se corrige par un paiement d'annulation, daté.
   */
  enregistrerPaiement(input: {
    pieceId: string;
    packId: string;
    moyenCode: string;
    montantMineur?: number | null;
    devise: string;
    payeLe?: string | null;
    justificatifPieceId?: string | null;
    /**
     * Le numero du cheque, de la traite, la reference du virement.
     *
     * C'est ce que l'extrait bancaire reprendra : sans lui, le rapprochement
     * n'est pas outille, il est photographie. Quels moyens en portent une est
     * une donnee du pack (R4).
     */
    reference?: string | null;
  }): Promise<string>;
  /**
   * Les pièces issues d'une pièce : son reçu, ses justificatifs.
   *
   * Le cabinet les télécharge avec la facture. Sans cette lecture, elles
   * existent, sont transmises, et restent introuvables depuis la pièce
   * qu'elles accompagnent.
   */
  piecesIssuesDe(pieceId: string): Promise<Piece[]>;
  /** Les documents rattachés à cette pièce après la lecture, dans un sens ou dans l'autre. */
  piecesRattachees(pieceId: string): Promise<Piece[]>;
  /** Rattacher `autreId` à `pieceId` ; `deja` si la paire l'était. */
  rattacher(pieceId: string, autreId: string): Promise<{ deja: boolean }>;
  /** Détacher : un fait nouveau, motivé (R7). */
  detacher(pieceId: string, autreId: string, motif: string): Promise<void>;
  /**
   * Donner a la main la date qu'on n'a pas su lire.
   *
   * La precision s'inscrit, puis les articles SE REPROJETTENT : sans la
   * reprojection, la date serait enregistree et la piece resterait hors de
   * tous les mois — le drapeau changerait, pas le chiffre.
   */
  daterLaPiece(pieceId: string, date: string): Promise<{ periode: string | null }>;
  /**
   * Rattacher une preuve à un paiement déjà inscrit.
   *
   * Le paiement ne se réécrit pas : la preuve tardive est une écriture
   * nouvelle, et c'est la dernière qui vaut. Sans ce chemin, il faudrait soit
   * bloquer le paiement jusqu'à la photo — donc faire cocher « espèces » pour
   * avancer — soit inscrire un second paiement, qui doublerait le montant.
   */
  rattacherJustificatif(paiementId: string, pieceId: string): Promise<void>;
  /** Les paiements d'une pièce, du plus ancien au plus récent. */
  paiementsDUnePiece(pieceId: string): Promise<PaiementDUnePiece[]>;
  /** Ce qui reste dû, avoirs rattachés et retenue imprimée comptés ; `null` si la pièce ne se lit pas. */
  soldeDUnePiece(pieceId: string): Promise<SoldeDUnePiece | null>;
  /**
   * L'amende à laquelle expose ce règlement d'un achat, avec ceux déjà payés en espèces sur la même
   * facture, sans celui qu'il corrige ; `null` : rien à dire.
   */
  amendePourEspeces(
    pieceId: string,
    moyenCode: string,
    jour: string,
    montantMineur: number,
    corrigeId?: string | null,
  ): Promise<AmendePourEspeces | null>;
  /**
   * Annuler un paiement — par une ecriture nouvelle, motivee.
   *
   * La table refuse l'UPDATE (R7) : un paiement est un fait declare, date,
   * qui a pu partir au cabinet. Une ligne l'eteint donc, et l'ancienne reste
   * lisible. Refuse d'annuler deux fois, ou d'annuler une annulation.
   */
  annulerPaiement(paiementId: string, motifId: string): Promise<void>;
  /** Corriger d'un geste : l'ancien s'annule, le nouveau s'inscrit, ensemble. */
  corrigerPaiement(input: {
    paiementId: string;
    motifId: string;
    moyenCode: string;
    montantMineur: number;
    payeLe: string;
    /** La devise du montant ; absente, celle du règlement corrigé. */
    devise?: string;
    reference?: string | null;
  }): Promise<string>;
  /** Les motifs d'annulation du referentiel, traduits. */
  motifsDAnnulation(locale: string): Promise<MotifDAnnulation[]>;
  /**
   * La fiche d'une pièce qui en ACCOMPAGNE une autre — un reçu produit par
   * Malica, le justificatif d'un règlement —, ou `null` pour toute autre pièce.
   */
  /** Le retour du cabinet sur cette pièce, s'il y en a un. */
  retourDeLaPiece(pieceId: string, locale: string): Promise<RetourDuCabinet | null>;
  /** Répondre au cabinet sur une pièce transmise. */
  repondreAuCabinet(pieceId: string, texte: string): Promise<void>;
  /**
   * Renvoyer au cabinet une pièce qu'il a retournée : le retour est clos, rien
   * ne s'inscrit — le cabinet propose sur la lecture courante, ou force. Rend
   * l'heure du renvoi, celle de la base.
   */
  renvoyer(pieceId: string): Promise<{ le: string }>;
  pieceQuiAccompagne(pieceId: string, locale: string): Promise<PieceQuiAccompagne | null>;
  /** Rattacher un justificatif à un autre règlement sans preuve du dossier. */
  deplacerJustificatif(pieceId: string, paiementId: string): Promise<void>;
  /**
   * Reprendre la photo : la nouvelle devient la preuve des mêmes règlements et
   * l'ancienne est supprimée, ensemble. Refusé (`refus.accompagne.transmise`)
   * sur une pièce transmise au cabinet.
   */
  remplacerJustificatif(ancienId: string, nouveauId: string): Promise<boolean>;
  /** Supprimer un reçu, ou un justificatif détaché de ses règlements. Même refus. */
  supprimerPieceQuiAccompagne(pieceId: string): Promise<boolean>;
  dossier(pieceId: string): Promise<PieceDossier>;
  /**
   * Ce que le lecteur prouvé a lu sur cette pièce à sa dernière inscription,
   * libellés dans la langue demandée ; `null` si rien n'est inscrit, ou si
   * l'appelant ne peut pas lire la pièce (RLS).
   */
  lectureObservee(pieceId: string, locale: string): Promise<LectureObservee | null>;
  /**
   * Ce que la dernière lecture d'une pièce typée (relevé, procès-verbal) a trouvé, regroupé pour
   * être relu : soldes, lignes, résolutions, voix, et ce qui se ferme. `null` : une facture, ou une
   * pièce que rien n'a lue sous une grille typée.
   */
  vueDeLaLecture(
    pieceId: string,
    locale?: string,
    /** `revue` : aussi les rubriques que seule la revue de la comptabilité montre. */
    options?: { readonly revue?: boolean },
  ): Promise<VueDeLaLecture | null>;
  /**
   * Corriger la lecture d'une pièce typée au crayon (l'en-tête et les lignes d'un relevé) : des
   * précisions datées et signées, jamais une modification de la lecture. Un montant s'écrit en
   * décimal ; une valeur nulle vide la case ; redire la valeur lue la confirme. Le débit et le
   * crédit d'une ligne s'envoient ensemble, l'un des deux nul. Pour la société comme pour le
   * cabinet ; refusé une fois les lignes du relevé importées.
   */
  corrigerLaLecture(
    pieceId: string,
    corrections: readonly {
      readonly champ: string;
      readonly rang: number | null;
      readonly valeur: string | null;
    }[],
  ): Promise<{ corrigees: number }>;
  /**
   * Les octets d'une pièce seuls, pour son aperçu dans une liste — sans sa
   * lecture, ses citations ni ses jetons. `null` quand la ligne existe mais
   * pas son contenu (un dépôt interrompu).
   */
  apercu(pieceId: string): Promise<Blob | null>;
  /**
   * Sa miniature JPEG, faite une fois par le serveur, pour les listes : quelques
   * dizaines de kilo-octets au lieu des octets complets. `null` quand le
   * contenu n'en donne pas (un PDF de texte) ou qu'il n'existe pas.
   */
  miniature(pieceId: string): Promise<Blob | null>;
  /**
   * Ce que la personne précise ou corrige : le type de la pièce, un code que
   * le référentiel propose au choix (`propose_a_la_capture`), ou le nom de
   * son émetteur (`issuer`, 3 novembre 2026), ou le côté d'un avoir (`sens`,
   * 22 novembre 2026 : proposé au cabinet quand il tient les livres), ou son type
   * précis (`grille`, 9 décembre 2026 : le type de la pièce suit). Une entrée
   * nouvelle, jamais une modification de la lecture (R7) ; la base contraint
   * le champ, la valeur et l'état de la pièce.
   */
  preciser(
    pieceId: string,
    champ: "document_kind" | "grille" | "issuer" | "client" | "sens",
    valeur: string,
  ): Promise<{ id: string | null; champ: string; valeur: string }>;
  /**
   * Corriger une composante de la facture lue (le crayon) : la précision
   * s'inscrit, la pièce est rejugée, et le jugement revient avec elle. Le
   * message que la personne lit vient de ce jugement.
   */
  corrigerLeChamp(
    pieceId: string,
    champ: string,
    valeur: string,
  ): Promise<{
    id: string | null;
    champ: string;
    valeur: string;
    jugement: JugementDUneCorrection;
  }>;
  /**
   * Les codes de TVA qu'une personne peut choisir pour une ligne, lus au
   * référentiel à la DATE de la pièce (R4) : jamais un taux saisi.
   */
  codesDeTva(
    pieceId: string,
    locale: string,
  ): Promise<Array<{ code: string; label: string; taux: string }>>;
  /**
   * Les retenues à la source qu'une personne peut choisir quand la lecture n'a pas lu la
   * retenue : celles du référentiel en vigueur à la DATE de la pièce, dans son sens, avec leur
   * libellé traduit, leur famille, leur base et leur seuil (R4 : jamais un taux saisi).
   */
  retenuesAChoisir(pieceId: string, locale: string): Promise<ChoixDeRetenue[]>;
  /**
   * Corriger la retenue en CHOISISSANT un taux du référentiel, ou « aucune retenue » (`null`).
   * Le montant n'est jamais envoyé : le serveur le calcule d'après le taux, puis le moteur
   * rejuge le net et le jugement revient, comme pour `corrigerLeChamp`.
   */
  corrigerLaRetenue(
    pieceId: string,
    code: string | null,
  ): Promise<{
    id: string | null;
    champ: string;
    valeur: string;
    jugement: JugementDUneCorrection;
  }>;
  /**
   * Rejuger la pièce après une précision : le verdict suit la réponse de la
   * personne. Sans ce geste, l'écran garderait le verdict d'avant.
   */
  analyser(pieceId: string): Promise<unknown>;
  /**
   * Efface une pièce qui n'est pas partie, ou que le cabinet a retournée.
   *
   * La base refuse si elle a été transmise sans être retournée, si une
   * écriture vivante l'engage, ou si quoi que ce soit s'en sert de
   * justificatif. Une écriture contre-passée la retient : elle est alors
   * archivée — invisible pour le client, gardée par le cabinet. Une pièce
   * effacée emporte ses citations, son plan de tokens et ses octets.
   */
  supprimer(pieceId: string): Promise<boolean>;
}

// ------------------------------------------------------------------- écriture
export interface EcritureLine {
  ordinal: number;
  accountCode: string;
  libelle: string;
  debit: string;
  credit: string;
  taxCode: string | null;
  /**
   * Une ligne convertie d'une pièce en devise (31 octobre 2026) : la devise
   * et le montant d'origine, le taux pour une unité. Nuls (ou absents, pour
   * une ligne composée à l'écran) sinon.
   */
  deviseOrigine?: string | null;
  montantOrigine?: string | null;
  tauxDeChange?: string | null;
}

/**
 * Le cours qui manque à une pièce en devise : la règle de change du pack le
 * nomme — la devise, celle du dossier, le jour et la source. Le cabinet le
 * saisit en un geste depuis la pièce (`office.saisirLeCoursDeLaPiece`).
 */
export interface CoursASaisir {
  devise: string;
  versDevise: string;
  jour: string;
  source: string;
}

/** Le dernier cours connu d'une paire, pour une source, au plus tard un jour donné. */
export interface DernierCours {
  devise: string;
  versDevise: string;
  date: string;
  taux: string;
  unite: number;
  /** Le nom de la source, et l'origine traduite. */
  source: string;
  origine: string;
  /** Une dérogation : elle ne vaut que pour son jour. */
  ceJourSeul: boolean;
}

/** Un cours de change, tel que le cabinet le lit (`office.coursDeChange`). */
export interface CoursDeChange {
  id: string;
  devise: string;
  versDevise: string;
  date: string;
  taux: string;
  unite: number;
  source: string;
  /**
   * Son origine (`ref.rangs_des_cours`) : `import` (officiel, pour tous),
   * `saisie` (le cabinet, faute d'import), `derogation_cabinet`,
   * `derogation_dossier` — une dérogation, motivée, passe devant l'import.
   */
  origine: string;
  /** Son libellé, traduit (`ref.labels`, espace `origine_du_cours`). */
  libelleOrigine: string;
  /** Le motif d'une dérogation ou d'une correction ; nul sinon. */
  motif: string | null;
  /** Le dossier d'une dérogation pour un seul dossier ; nul sinon. */
  dossierId: string | null;
  saisiLe: string;
}

/**
 * Une dérogation au cours officiel : pourquoi, et pour qui — ce dossier, ou
 * tout le cabinet. Sans elle, un cours saisi cède devant l'import officiel.
 */
export interface DerogationDeCours {
  motif: string;
  portee: "dossier" | "cabinet";
}

export interface Ecriture {
  id: string;
  pieceId: string | null;
  journal: string;
  dateEcriture: string;
  devise: string;
  libelle: string;
  status: string;
  /**
   * L'écriture vivante de sa pièce : inscrite, ni contre-passation ni
   * contre-passée, pas un règlement. C'est elle qu'on corrige.
   */
  vivante: boolean;
  /**
   * Le pack sous lequel cette écriture a été arrêtée.
   *
   * Une correction doit rester sous LE MÊME pack, pas sous celui du jour :
   * une écriture de 2025 corrigée en 2026 relève du droit de 2025. Sans cette
   * colonne, l'écran ne pouvait que deviner, et il aurait deviné faux au
   * premier changement de version.
   */
  packVersionId: string;
  /**
   * Quand l'écriture a été inscrite — donc quand la personne a confirmé la
   * lecture. `null` tant qu'elle ne l'est pas.
   */
  bookedAt: string | null;
  lines: EcritureLine[];
  /**
   * Inscrite par une AUTRE comptabilité que celle de la personne (un mandat
   * précédent) : son nom, et l'écriture se lit seulement — elle ne se corrige
   * que par une contre-passation au jour, puis une régularisation (7.3).
   */
  inscritePar?: string | null;
}

export interface ProposedEcriture {
  pieceId: string;
  journal: string;
  date: string;
  libelle: string;
  packVersionId: string;
  devise: string;
  lignes: Array<{
    account_code: string;
    libelle: string;
    debit: string;
    credit: string;
    tax_code?: string | null;
  }>;
}

/** Une ligne comptabilisée d'une période — de quoi calculer, rien de plus. */
export interface LigneDePeriode {
  ecritureId: string;
  dateEcriture: string;
  journal: string;
  /** Le libellé de la ligne ; nul quand l'écriture n'en porte pas. */
  libelle: string | null;
  accountCode: string;
  debit: string;
  credit: string;
}

/**
 * Le total comptabilisé d'un mois pour une classe du plan (lot S2) : ce que
 * l'accueil de la PME montre, sans une ligne, un compte ni une écriture.
 */
export interface TotalDeClasse {
  /** « 2026-10 ». */
  mois: string;
  /** Le préfixe de la classe, tel que le pack le dit (`AccountClass.prefix`). */
  classe: string;
  debit: string;
  credit: string;
}

/** La proposition d'écriture calculée par le serveur (3B-6), ou son refus motivé. */
/**
 * La proposition d une piece, ou son refus.
 *
 * Le verdict voyage sous DEUX formes : la phrase inscrite en base, qui est
 * l historique (R7), et le CODE, sur lequel les ecrans branchent. L ecran
 * comparait la phrase francaise accent par accent, dans un autre paquet que
 * celui qui la produit.
 */
/**
 * Pourquoi un verdict qui laisse passer ne donne pas d'écriture. La phrase
 * (`raison`) se lit ; le code se compte — le rejeu des pièces
 * (`office.rejugerLesPieces`) dit combien restent sans proposition, et pourquoi.
 */
export type RaisonSansEcriture =
  | "non_lue"
  | "montants"
  | "devise"
  /** Rien ne prouve la devise, ou plusieurs s'impriment : `devise` la fait choisir. */
  | "devise_a_confirmer"
  | "base_non_lue"
  | "droit_non_lu"
  | "desequilibre"
  | "a_completer"
  | "compte_manquant"
  /** Une pièce en devise sans cours applicable : `coursASaisir` le nomme. */
  | "taux_de_change"
  /** Une pièce en devise imprime un droit que le pack fixe dans la devise du dossier. */
  | "droit_fixe_en_devise"
  /** La conversion est refusée (`ConversionRefusee`) : la raison est dite. */
  | "conversion_refusee"
  /** Un réglage comptable lu par le jugement a changé : la pièce attend d'être rejugée. */
  | "reglages_perimes"
  /**
   * Un avoir lié (1er novembre 2026) : sa facture d'origine n'est pas
   * rattachée, ou pas encore comptabilisée — `avoir` le précise.
   */
  | "facture_d_origine"
  /** L'avoir excède sa facture, au total, sur un taux ou sur un droit. */
  | "avoir_excede_la_facture"
  /** L'avoir porte un taux ou un droit que sa facture n'a pas. */
  | "avoir_hors_facture"
  /** L'écriture de l'avoir ne s'équilibrerait pas, ou l'avoir ne tient pas. */
  | "avoir_desequilibre"
  /** L'écriture de la facture d'origine ne se lit pas comme une facture. */
  | "facture_illisible"
  /**
   * Un avoir partiel reprend un droit que la facture a porté au coût, et
   * qu'aucune de ses lignes ne désigne : sa part ne se devine pas.
   */
  | "droit_au_cout_non_attribue"
  /**
   * Aucun pack n'est en vigueur à la date de la pièce : le plus souvent une
   * date mal lue, à vérifier — `dateHorsReferentiel` la cite.
   */
  | "date_hors_referentiel";

/**
 * Une réserve que la PROPOSITION porte (1er novembre 2026) : la vente dont le
 * compte est à choisir, sa nature n'étant pas prouvée (`nature_de_vente`) — la
 * raison, et les désignations que le référentiel ne reconnaît pas ; ou le
 * droit imprimé au tarif d'une catégorie d'émetteur que rien ne confirme
 * (`categorie_d_emetteur`, barème daté du timbre) — le droit, la catégorie
 * (`ref.categories_de_bareme`) et le montant imprimé.
 *
 * Et (11 novembre 2026) le mois de TVA à vérifier (`mois_de_tva`) : la nature
 * changerait le mois mais ne se reconnaît pas, un encaissement antérieur
 * partiel ne fixe pas le mois, ou (option `date_facture_alerte`) la TVA
 * serait exigible avant le mois de la facture (`app.jour_d_imputation_tva`).
 *
 * Et l'extourne exacte d'une facture dont le droit porté au coût ne se
 * retrouve sur aucune ligne (`droit_au_cout`, `ecritureDAvoir`) : le droit.
 */
export type ReserveDeProposition =
  | {
      /** La nature de ce qu'une vente vend, ou de ce qu'un achat achète, à préciser. */
      code: "nature_de_vente" | "nature_de_charge";
      raison: "inconnue" | "sans_article" | "non_ventilable";
      articles: string[];
    }
  | { code: "categorie_d_emetteur"; droit: string; categorie: string; montant: string }
  | {
      code: "mois_de_tva";
      raison: RaisonDuMoisDeTva;
      articles: string[];
    }
  | { code: "droit_au_cout"; droit: string }
  /** Un avoir écrit sans sa facture d'origine : solde provisoire (13 décembre 2026). */
  | { code: "facture_d_origine_non_rattachee" }
  /**
   * L'avoir imprime un timbre (un droit par pièce) que l'écriture n'extourne pas : le cabinet
   * le qualifie avant de valider (décision du dirigeant, 13 décembre 2026).
   */
  | { code: "timbre_a_qualifier" }
  /** Un avoir de vente motivé par un impayé : NC 03 § 25, le revenu ne s'annule pas. */
  | { code: "revenu_non_annulable" }
  /** La qualification du timbre ne concorde pas avec le net que l'avoir imprime (14 h 37). */
  | { code: "timbre_discordant" }
  /** L'achat touche un véhicule : sa TVA reste au coût tant que la comptabilité n'a rien dit. */
  | { code: "vehicule_a_dire" }
  /** Une part de l'achat ne se déduit pas, et les montants lus ne disent pas laquelle. */
  | { code: "tva_exclue_a_repartir" }
  /** L'avoir réduit une base dont la TVA a déjà été retenue et déclarée au paiement. */
  | { code: "tva_retenue_a_regulariser"; restitution: TvaARestituer[] };

/**
 * La TVA retenue en trop sur un paiement, que l'avoir rend à demander en restitution
 * (`app.tva_retenue_a_restituer`). Rien ne se compense : la comptabilité fait la demande.
 */
export interface TvaARestituer {
  payeLe: string;
  montant: string;
  devise: string;
  /** Ce qui en a été déduit au même moment, et sort de la TVA déductible ; zéro : rien. */
  aRetirer: string;
  /** Le jour du dépôt de la déclaration du mois du paiement ; nul : la comptabilité ne l'a pas inscrit. */
  deposeeLe: string | null;
  /** Le dernier jour pour demander, si la taxe a été versée au dépôt. */
  limite: string | null;
  /** Le délai du référentiel, en années ; nul : le référentiel n'en a pas pour ce pays. */
  annees: number | null;
}

/**
 * L'avoir en devise d'une facture : ce qu'il annule de ce qu'elle doit encore, au cours de la
 * facture, et ce qu'il laisse à rendre, au cours de son jour.
 */
export interface AvoirEnDevise {
  /** Le côté de la facture : son fournisseur, ou son client. */
  sens: "facture_achat" | "facture_vente";
  devise: string;
  versDevise: string;
  /** Pour une unité de la devise. */
  coursDeLaFacture: { taux: string; date: string | null };
  /** Dans la devise de la facture. */
  partDue: string;
  partRendue: string;
  /** Ce que l'écriture doit porter au compte du tiers pour solder la part annulée ; nul sans elle. */
  attendu: {
    compte: string;
    /** Dans la devise du dossier. */
    montant: string;
    /** Dans la devise de la facture. */
    origine: string;
    perte: { compte: string; libelle: string };
    gain: { compte: string; libelle: string };
  } | null;
}

/** Pourquoi le mois de TVA d'une pièce est à vérifier (`app.jour_d_imputation_tva`). */
export type RaisonDuMoisDeTva =
  "nature_indecidable" | "encaissement_partiel" | "exigibilite_anterieure";

/** La facture d'origine d'un avoir lié, telle que la proposition la lit. */
export interface FactureDOrigine {
  /** La pièce de la facture ; nulle quand aucune n'est rattachée. */
  facture: string | null;
  /** Le lien : posé par le numéro de l'avoir, par le cabinet, ou à poser (le numéro la désigne). */
  origine: "numero" | "cabinet" | null;
  /** Le lien est-il déjà un fait (`capture.avoirs_rattaches`) ? */
  lie: boolean;
  /** Pourquoi rien ne se propose : aucune facture, ou une facture sans écriture prise en charge. */
  manque?: "introuvable" | "non_comptabilisee";
  /** L'extourne ou le rabais, quand l'écriture se propose. */
  traitement?: "extourne" | "rabais";
  /** Dans une autre devise que celle du dossier : le cours de la facture, et ce qu'il annule. */
  enDevise?: AvoirEnDevise;
}

export type PropositionDePiece = (
  | {
      ok: true;
      verdict: string;
      verdictCode: CodeVerdict | null;
      packVersionId: string;
      proposition: ProposalResult;
      /** Ce que l'écran montre, en une empreinte : VALIDER la renvoie, le serveur n'inscrit qu'elle. */
      empreinte?: string;
      /** Les réserves de la proposition (la nature d'une vente à préciser). */
      reserves?: ReserveDeProposition[];
      /** Un avoir : la facture qu'il contre-passe, et comment. */
      avoir?: FactureDOrigine;
    }
  | {
      ok: false;
      raison: string;
      /** La raison par ses clés, que l'écran dit dans la langue de la personne. */
      dites?: readonly Dit[];
      verdict?: string;
      verdictCode?: CodeVerdict | null;
      /** Les codes des contrôles en défaut (`sens_de_la_piece`…), quand le verdict bloque. */
      controlesEnDefaut?: string[];
      /** Les codes de taux entre lesquels la personne choisit : ils font tous tenir la pièce. */
      tauxAChoisir?: string[];
      /** Pourquoi l'écriture ne se compose pas, en un code stable, quand le verdict ne bloque pas. */
      raisonCode?: RaisonSansEcriture;
      /** Le cours qui manque, quand `raisonCode` vaut `taux_de_change`. */
      coursASaisir?: CoursASaisir;
      /** Un avoir : sa facture d'origine, ou ce qui manque pour la lire. */
      avoir?: FactureDOrigine;
      /** La date hors de tout pack, quand `raisonCode` vaut `date_hors_referentiel`. */
      dateHorsReferentiel?: string;
      /**
       * Les champs qui manquent, en clés métier (`type`, `date`…), quand
       * `raisonCode` vaut `a_completer`. Le cabinet tranche le sens quand
       * c'est le `type` qui manque (recette du 2 novembre 2026).
       */
      aCompleter?: string[];
    }
) & {
  /**
   * Le contrôle automatique n'a pas tourné sur la lecture : l'écriture ne s'inscrit qu'après
   * `confirmerLeControle`, dit par la personne qui a comparé la pièce.
   */
  aControler?: boolean;
  /**
   * Les champs que le contrôle `confiance_lecture` du dernier jugement de la
   * dernière lecture dit réellement à vérifier (`issuer`, `document_date`…) :
   * ceux qu'aucun calcul, recoupement ni source bien lue ne prouve. Un champ
   * que seule la confiance GLOBALE abaisse n'y est pas (`confianceGlobale`).
   * L'écran les dit « à vérifier » au lieu de « source ».
   */
  champsAVerifier?: string[];
  /**
   * Pourquoi chaque champ à vérifier l'est, en un mot que l'écran traduit
   * (`lecture-par-champ.ts`). Absent d'un champ : le jugement ne le dit pas.
   */
  raisonsDeLecture?: Record<string, RaisonDeLecture>;
  /**
   * La confiance de la désignation quand c'est elle qui abaisse des champs sous la
   * réserve : « lecture globalement peu sûre », dite une fois en tête de l'écran.
   * `null` : rien de tel — ou un jugement qui ne le dit pas.
   */
  confianceGlobale?: number | null;
  /**
   * D'où vient le sens que la proposition retient : une déclaration de la PME, une lecture de
   * la pièce, ou une confirmation (PME ou comptabilité). `null` : aucun sens retenu.
   */
  sensOrigine?: OrigineDuSens | null;
  /**
   * La devise retenue, d'où elle vient, et celles que la personne peut dire à la place
   * (25 décembre 2026). Absente : la pièce n'a pas de sens, ou son jugement ne le dit pas.
   */
  devise?: DeviseDeLaProposition;
  /**
   * Une facture en devise soldée dans sa devise, mais pas dans les livres : ce que le compte du
   * tiers garde à tort. Absent : les deux se soldent, ou la facture doit encore.
   */
  soldeEnDevise?: { compte: string; montant: string; devise: string; versDevise: string };
  /**
   * Les champs qu'une personne a corrigés (une précision, R7) : le nom, la date donnée, le type,
   * un montant du pied, une ligne. L'écran les dit « corrigé par vous » (ou par qui) ; le jugement
   * dit encore s'ils sont à revoir (`champsAVerifier`).
   */
  champsCorriges?: ChampCorrige[];
};

/** La devise d'une pièce à la revue : ce qui est retenu, et ce qui se choisit. */
export interface DeviseDeLaProposition {
  /** La devise retenue ; `null` tant qu'une personne ne l'a pas confirmée. */
  code: string | null;
  /** Dite par une personne, lue ou imprimée sur la pièce, ou prise au dossier faute de mieux. */
  origine: "dite" | "lue" | "dossier" | null;
  /** La devise des livres du dossier. */
  dossier: string;
  /** Les devises que la pièce imprime, à départager, avec le total imprimé dans chacune s'il se lit. */
  imprimees: Array<{ code: string; total: string | null }>;
  /** Les devises du référentiel, celle du dossier d'abord. */
  choix: string[];
}

/** Un champ corrigé par une personne, et par qui. */
export interface ChampCorrige {
  /** Le chemin du champ (`issuer`, `totals.vat`, `document_kind`…). */
  champ: string;
  /** Le nom de la personne, tel que la base le rend à qui lit la pièce ; `null` s'il ne se dit pas. */
  par: string | null;
  /** C'est la personne qui regarde l'écran qui l'a corrigé. */
  parVous: boolean;
  /**
   * La précision redit la valeur lue (« C'est juste », 9 décembre 2026) : une confirmation,
   * dite « Confirmé par … », pas une correction.
   */
  confirme: boolean;
}

/** L'origine d'un sens (achat ou vente), dite pour que la comptabilité sache qui l'a posé. */
export type OrigineDuSens = "declare" | "lu" | "confirme";

/** Une facture à laquelle un avoir peut se rattacher : lue, et déjà comptabilisée. */
export interface FactureARattacher {
  id: string;
  numero: string | null;
  date: string | null;
  emetteur: string | null;
  ttc: string | null;
  /** La devise du total : celle de la facture, qui n'est pas toujours celle du dossier. */
  devise: string;
}

export interface OfficeRepository {
  propose(input: ProposedEcriture): Promise<string>;
  /**
   * La proposition d'écriture d'une pièce, calculée côté SERVEUR : depuis les
   * montants imprimés et normalisés, seulement si le verdict la déclare
   * comptabilisable. `dateSaisie` complète une date non lue, jamais une date lue.
   */
  propositionDePiece(pieceId: string, dateSaisie?: string | null): Promise<PropositionDePiece>;
  /** Enregistre la proposition du serveur : aucune ligne ne vient du client. */
  proposerDepuisPiece(pieceId: string, dateSaisie?: string | null): Promise<string>;
  /**
   * VALIDER : le cabinet prend en charge l'écriture que le Socle propose — il
   * établit le type lu, propose et inscrit, en une transaction. Le client ne
   * confirme rien. Rend l'identifiant de l'écriture. `empreinte` : celle de la
   * proposition affichée (`propositionDePiece`) ; si elle a changé, refus
   * `refus.proposition.changee`. `null` pour une écriture déjà inscrite.
   */
  valider(pieceId: string, empreinte: string | null): Promise<string>;
  /**
   * TRANCHER LE SENS : le cabinet du dossier établit un achat ou une vente
   * (un type qui porte une écriture) quand la lecture ne le dit pas ou se
   * contredit — précision datée, à son nom — puis le Socle rejuge la pièce.
   * La PME ne tranche jamais le sens d'un dossier dont le cabinet tient les
   * livres. Refus `refus.sens.ecriture_vivante` si une écriture vit déjà.
   */
  trancherLeSens(pieceId: string, sens: string): Promise<{ type: string }>;
  /**
   * RÉGLER UN DOUTE DE LECTURE : le comptable qui prépare le dossier confirme la valeur lue d'un
   * champ « à vérifier » (la même valeur) ou la corrige (date, émetteur, montant, ligne). Une
   * précision à son nom ; la pièce est rejugée. `id` nul : rien ne s'est écrit.
   */
  reglerUnDouteDeLecture(
    pieceId: string,
    champ: string,
    valeur: string,
  ): Promise<{ id: string | null; champ: string; valeur: string }>;
  /**
   * RATTACHER la facture d'origine d'un avoir (`avoirs.traitement` =
   * `lie_facture`) : le cabinet qui supervise le dossier la désigne ; le lien
   * est un fait, en ajout seul. Rend la proposition relue. Refus
   * `refus.avoir.*` (droits, facture d'un autre dossier ou d'un autre sens).
   */
  rattacherLaFacture(pieceId: string, factureId: string): Promise<PropositionDePiece>;
  /**
   * « J'ai contrôlé cette pièce » : lève, pour cette lecture, le refus
   * `refus.ecriture.piece_non_controlee` (alerte `non_controlee`). Un fait daté, au nom de qui
   * supervise le dossier ; l'écriture s'inscrit ensuite par le geste habituel.
   */
  confirmerLeControle(pieceId: string): Promise<void>;
  /**
   * QUALIFIER LE TIMBRE imprimé sur un avoir (13 décembre 2026) : un code de
   * `ref.qualifications_du_timbre_d_avoir`, un fait daté, puis la proposition relue.
   * `refus.timbre.*` (droits, saisie, écriture déjà vivante).
   */
  qualifierLeTimbre(pieceId: string, qualification: string): Promise<PropositionDePiece>;
  /** La nature de chaque article d'une vente, et celles que la comptabilité peut choisir. */
  naturesDeLaVente(pieceId: string, locale: string): Promise<NaturesDeLaVente>;
  /**
   * La nature d'un article d'une vente, choisie par la comptabilité ; `designation` nulle : toute la
   * pièce. `pourLArticle` : elle se propose aux prochaines ventes du même article.
   */
  choisirLaNatureDeVente(
    pieceId: string,
    designation: string | null,
    nature: string,
    pourLArticle?: boolean,
  ): Promise<{ id: string }>;
  /** Les qualifications du timbre d'un avoir, dans leur ordre, et leurs mots dans la langue. */
  qualificationsDuTimbre(locale: string): Promise<Array<{ code: string; libelle: string }>>;
  /** Pourquoi une TVA ne se déduit pas : la liste fermée du référentiel, dans la langue. */
  motifsDeTvaNonDeductible(locale: string): Promise<MotifDeTvaNonDeductible[]>;
  /** À quoi sert un véhicule : les réponses du référentiel, dans leur ordre et dans la langue. */
  usagesDuVehicule(locale: string): Promise<Array<{ code: string; libelle: string }>>;
  /**
   * DIRE L'USAGE DU VÉHICULE d'un achat : une précision au nom de la comptabilité, puis la
   * proposition relue. `refus.vehicule.*` (droits, saisie, écriture déjà vivante).
   */
  direLUsageDuVehicule(pieceId: string, usage: string): Promise<PropositionDePiece>;
  /** Les factures comptabilisées du même dossier et du même sens, pour un avoir. */
  facturesARattacher(pieceId: string): Promise<FactureARattacher[]>;
  /** La facture identique déjà comptabilisée dans le dossier, ou rien. */
  dejaComptabilisee(
    pieceId: string,
  ): Promise<{ pieceId: string; numero: string; ttc: string | null } | null>;
  /**
   * SAISIR LE COURS d'une pièce en devise, en un geste : le cours que son
   * jugement demande (ou sa correction au même jour), pour l'organisation
   * qui supervise le dossier ; puis le Socle rejuge et rend la proposition.
   * `taux` : une écriture décimale pour `unite` unités (1, 10, 100…). `tauxConfirme` : le taux
   * retapé, quand la base le demande.
   */
  saisirLeCoursDeLaPiece(
    pieceId: string,
    taux: string,
    unite: number,
    derogation?: DerogationDeCours | null,
    tauxConfirme?: string | null,
  ): Promise<PropositionDePiece>;
  /**
   * L'écran des cours : ceux que l'organisation lit (les siens, et ceux de
   * l'exploitation), et ce qu'une saisie peut nommer — les sources et les
   * devises du référentiel.
   */
  coursDeChange(
    orgId: string,
    locale?: string,
  ): Promise<{
    cours: CoursDeChange[];
    sources: Array<{ code: string; nom: string }>;
    devises: string[];
  }>;
  /** Saisir un cours depuis l'écran des cours. Rend son identifiant. */
  saisirUnCours(input: {
    orgId: string;
    devise: string;
    versDevise: string;
    date: string;
    taux: string;
    unite: number;
    source: string;
    /** Une dérogation : son motif ; `dossierId` la borne à un dossier. */
    motif?: string | null;
    dossierId?: string | null;
    /** Le taux retapé, quand la base demande de le confirmer (`refus.cours.*`). */
    tauxConfirme?: string | null;
  }): Promise<string>;
  /**
   * FORCER : le comptable modifie l'écriture, ou la saisit quand le Socle ne
   * propose rien. La vivante est contre-passée, la nouvelle inscrite et
   * marquée « forcée » ; la pièce n'est ni retournée ni signalée au client.
   * `typeDeDocument` établit le type quand la lecture n'en a reconnu aucun.
   */
  forcer(input: {
    pieceId: string;
    journal: string;
    date: string;
    libelle: string;
    lignes: LigneSaisie[];
    typeDeDocument?: string | null;
  }): Promise<string>;
  /**
   * Ce que le moyen de paiement engage : l'ecriture du reglement.
   *
   * La facture constate une dette ; le reglement l'eteint. Deux faits, deux
   * dates — les confondre rend tout rapprochement bancaire impossible.
   */
  propositionDeReglement(
    paiementId: string,
    qualification?: QualificationDeRetenue,
  ): Promise<PropositionDeReglement>;
  /**
   * Saisir le cours du jour où un règlement en devise a été payé, pour l'organisation qui supervise
   * le dossier ; rend la proposition relue. Un cours déjà appliqué ne change que par une dérogation.
   */
  saisirLeCoursDuReglement(
    paiementId: string,
    taux: string,
    unite: number,
    derogation?: DerogationDeCours | null,
    tauxConfirme?: string | null,
  ): Promise<PropositionDeReglement>;
  /** Ce que la dernière clôture demande à une facture en devise encore ouverte ; null si rien. */
  reevaluationDeLaPiece(pieceId: string): Promise<ReevaluationDeCloture | null>;
  /** Inscrire la réévaluation montrée ; `valeur` est la valeur à la clôture que l'écran a lue. */
  inscrireLaReevaluation(pieceId: string, cloture: string, valeur: string): Promise<string>;
  /** Annuler une réévaluation par l'écriture inverse. */
  annulerLaReevaluation(pieceId: string, cloture: string): Promise<string>;
  /** Saisir le cours du jour de la clôture ; rend la réévaluation relue. */
  saisirLeCoursDeCloture(
    pieceId: string,
    taux: string,
    unite: number,
    derogation?: DerogationDeCours | null,
    tauxConfirme?: string | null,
  ): Promise<ReevaluationDeCloture | null>;
  /** Les factures en devise d'un dossier que sa dernière clôture laisse à réévaluer. */
  piecesAReevaluer(tenantId: string): Promise<PieceAReevaluer[]>;
  /** Inscrire le reglement propose. Rend l'identifiant de l'ecriture. */
  proposerLeReglement(paiementId: string, qualification?: QualificationDeRetenue): Promise<string>;
  /**
   * Proposer puis comptabiliser le règlement, en une transaction. Idempotent :
   * un règlement déjà inscrit rend son écriture.
   */
  inscrireLeReglement(paiementId: string, qualification?: QualificationDeRetenue): Promise<string>;
  /**
   * Les lignes comptabilisées entre deux dates.
   *
   * C'est la fonction `socle_periode_lignes` du Socle, pas une requête montée
   * ici : le périmètre de ce qui est « comptabilisé » est une décision de la
   * base, et un écran qui la redéfinirait afficherait un résultat que la
   * balance ne confirmerait pas.
   */
  periodeLignes(tenantId: string, from: string, to: string): Promise<LigneDePeriode[]>;
  /**
   * Les totaux comptabilisés par mois et par classe du plan, entre deux dates
   * — la porte de l'accueil de la PME, qui ne voit jamais les écritures.
   */
  totauxParClasse(tenantId: string, from: string, to: string): Promise<TotalDeClasse[]>;
  /**
   * Les retenues à la source d'un mois (`periode` : un jour du mois), lues
   * dans les écritures : opérées (à reverser) et subies (créances sur l'État).
   */
  retenuesDuMois(tenantId: string, periode: string): Promise<RetenueDuMois[]>;
  book(ecritureId: string): Promise<void>;
  /**
   * Contre-passe, au jour et au nom de la comptabilité, une écriture que sa
   * devancière a inscrite (7.3). Rend l'identifiant de la contre-passation.
   */
  contrePasserLEcritureDuConfrere(ecritureId: string): Promise<string>;
  ecrituresForPiece(pieceId: string): Promise<Ecriture[]>;
  ecrituresByIds(ids: string[]): Promise<Ecriture[]>;
  bookedExtracts(tenantId: string, from: string, to: string): Promise<LigneDeLaTva[]>;
  /**
   * Les lectures des pièces TRANSMISES au cabinet dans la fenêtre.
   *
   * La lecture de la PME, là où `bookedExtracts` est celle du cabinet. Une
   * TVA se récupère sur une déclaration, et le cabinet ne déclare que ce
   * qu'il a reçu : une pièce gardée au coffre pèse zéro, et c'est juste.
   */
  extraitsTransmis(
    tenantId: string,
    from: string,
    to: string,
  ): Promise<
    Array<
      LigneDeLaTva & {
        /** Le jour du paiement pour la taxe retenue au règlement. */
        transmiseLe: string;
        imputeeLe: string;
      }
    >
  >;
  /** La case « Prendre dans la déclaration » d'une pièce ; nul : elle n'en a pas. */
  tvaDeLaPiece(pieceId: string): Promise<TvaDeLaPiece | null>;
  /** La comptabilité prend la TVA de la pièce dans la déclaration d'un mois ; nul : elle la retire. */
  prendreDansLaDeclaration(pieceId: string, mois: string | null): Promise<void>;
  /** Le calcul de Malica pour la déclaration d'un mois (`AAAA-MM`). */
  tvaADeclarer(tenantId: string, periode: string): Promise<TvaADeclarer>;
  /** Les déclarations de TVA déposées d'une société, toutes versions, de la plus récente. */
  declarationsDeTva(tenantId: string): Promise<DeclarationDeTva[]>;
  /** Les années où la société déduit au prorata, parmi celle-ci et la précédente. */
  anneesAuProrata(tenantId: string, annee: number): Promise<AnneeAuProrata[]>;
  /** Le prorata définitif d'une année civile et ce qu'il change ; confirmé, le calcul retenu. */
  prorataDeLAnnee(
    tenantId: string,
    annee: number,
    reponses: ReponsesDuProrata,
    locale: string,
  ): Promise<ProrataDeLAnnee>;
  /** La comptabilité confirme : l'écriture de janvier, et le prorata provisoire de l'année nouvelle. */
  confirmerLeProrata(tenantId: string, annee: number, c: ConfirmationDuProrata): Promise<void>;
  /** L'écriture inverse de la régularisation : l'année redevient à confirmer. */
  annulerLeProrata(tenantId: string, annee: number): Promise<void>;
  /** Les pièces parties au cabinet sans qu'on sache quand. Voir `extraitsTransmis`. */
  transmisesSansDate(tenantId: string): Promise<number>;
}

// --------------------------------------------------------------- supervision
export type ReviewOutcome = "valide" | "retourne";

/** Le geste qu'un motif de retour demande au client (ref.rejet_motifs.geste). */
export type GesteDeRetour =
  | "joindre_document"
  | "joindre_facture_conforme"
  | "reprendre_photo"
  | "corriger_date"
  | "repondre"
  | "demander_suppression"
  | "voir_reglement";

/**
 * À quoi un motif sert : retourner une pièce, défaire un rapprochement, ignorer une ligne du relevé.
 */
export type UsageDuMotif = "retour" | "delettrage" | "ligne_ignoree";

export interface RejetMotif {
  id: string;
  code: string;
  label: string;
  severity: string;
  requiresNote: boolean;
  /** Ce que le client devra faire : le référentiel le dit, l'écran le montre. */
  geste: GesteDeRetour;
}

/**
 * Un retour, tel que la PME le lit sur sa pièce : du cabinet, ou du
 * propriétaire au siège — la même carte (lot 4).
 */
export interface RetourDuCabinet {
  le: string;
  note: string | null;
  motif: string;
  motifLibelle: string;
  geste: GesteDeRetour;
  /** Qui l'a retournée : le cabinet, ou le propriétaire. */
  chez: "proprietaire" | "cabinet";
  /** Son nom : celui du cabinet, ou le prénom du propriétaire. */
  qui: string | null;
  /** Le geste demandé est fait : une preuve postérieure au retour existe. */
  fait: boolean;
}

export interface ClientSummary {
  tenantId: string;
  name: string;
  legalId: string | null;
  jurisdiction: string;
  currency: string;
  validationMode: ValidationMode;
  engagementStatus: string;
  /** Le premier jour du mandat, ou rien si l'engagement ne le dit pas. */
  mandatDepuis: string | null;
  /** Le dernier jour d'un mandat terminé ; rien tant qu'il court. */
  mandatJusquau: string | null;
  /**
   * Mandat terminé, travail fait : la comptabilité garde l'archive de ce
   * qu'elle a pris en charge, en lecture seule (règle 10 du 16 octobre 2026).
   */
  archive: boolean;
  /** Pièces partagées par statut — le mur de visibilité est tenu par la base. */
  counts: Record<PieceStatus, number>;
  /** Les mêmes pièces, classées comme la file (Reçue · Vue · Corrigée · Retournée · Validée · Forcée). */
  parStatut: Record<StatutCabinet, number>;
  /** Ce qui attend le cabinet : `A_TRAITER` sur `parStatut`. */
  aTraiter: number;
}

export interface QueueItem {
  pieceId: string;
  tenantId: string;
  clientName: string;
  status: PieceStatus;
  /** Le mot du cabinet (Reçue · Vue · Corrigée · Retournée · Validée · Forcée), dérivé au Socle. */
  statut: StatutCabinet;
  suivi: SuiviDEnvoi | null;
  source: "photo" | "pdf";
  createdAt: string;
  /**
   * Quand la pièce est arrivée au cabinet : sa transmission, héritée par une
   * photo reprise. La file se classe par elle, et l'attente se compte d'elle.
   */
  envoyeeLe: string;
  /** L'écriture vivante de la pièce — celle de la facture d'abord, sinon un règlement. */
  ecritureId: string | null;
  libelle: string | null;
  dateEcriture: string | null;
  /** La somme des débits de l'écriture comptabilisée, posée par le Socle. */
  montant: string | null;
  /**
   * Le TTC de la dernière lecture jugée, tant qu'aucune écriture ne porte de
   * montant : la file ne montre plus « — » pour une pièce lue (7 novembre 2026).
   */
  montantLu: string | null;
  /** L'adresse du collaborateur affecté au client, s'il y en a un. */
  collaborateur: string | null;
  /** La confiance globale de la dernière lecture (0..1), ou rien si elle n'a pas été mesurée. */
  confiance: number | null;
  /** Le verdict de la dernière analyse : il dit si une écriture peut se proposer. */
  verdict?: string | null;
  /**
   * Ce que la lecture de la pièce doit dire avant qu'elle soit prête : un total absent ou en
   * écart, un avoir (`alerteDeLecture`). Une pièce en alerte n'est jamais « prête » (CAB-42).
   */
  alerte?: AlerteDeLecture | null;
  /** Où en est une pièce qui n'est pas une facture ; `null` : elle suit les règles d'une facture. */
  revue?: EtatDeLaRevue | null;
  /** Le sens de la pièce est connu : sans lui, aucune écriture ne se propose. */
  sensEtabli?: boolean;
  /** Un achat ou une vente dont la nature reste à choisir : son écriture ne se valide pas encore. */
  natureAChoisir?: boolean;
  /** La devise de la pièce attend une personne : elle non plus n'est pas « prête ». */
  deviseAConfirmer?: boolean;
  /**
   * Ce que la PME demande sur cette pièce, et qui attend le cabinet.
   *
   * Dans la file, et non dans un écran séparé : une demande qu'il faut aller
   * chercher est une demande qui dort. `null` quand il n'y a rien à trancher.
   */
  demandeEnAttente: DemandeSurPiece | null;
  /**
   * POURQUOI le client le demande (LEC-15) : le motif de la demande en attente,
   * tel que la base l'a conservé. Toujours exigé pour une suppression ; un
   * rappel peut n'en porter aucun. `null` quand rien n'attend, ou sans motif.
   */
  demandeMotif?: string | null;
  /**
   * La pièce, arrivée avant, que celle-ci répète — même émetteur, même date,
   * même numéro, même montant : « Doublon probable ». `null` sinon. Un
   * signal, jamais une suppression : la PME décide.
   */
  doublonDe: string | null;
  /**
   * Le fournisseur de la pièce : l'émetteur dit par une personne, sinon lu.
   * `null` pour une facture de vente, ou quand rien n'a été lu. La file le
   * montre quand aucune écriture ne porte encore de libellé.
   */
  tiers: string | null;
}

export interface AuditEntry {
  id: string;
  action: string;
  actor: string | null;
  at: string;
  motifId: string | null;
  payload: unknown;
  /** Le code du compte de service qui a agi (`relecteur_de_nuit`), nul pour une personne. */
  service: string | null;
}

/** La fenêtre des indicateurs : 7 jours, 30 jours, 12 mois. */
export type FenetreDesIndicateurs = 7 | 30 | 365;

/**
 * Les indicateurs d'un cabinet sur une fenêtre, agrégés en base sur ses mandats en vigueur
 * (maquette « Indicateurs » du 13 décembre 2026). La série est par jour, par mois sur 12 mois.
 */
export interface IndicateursCabinet {
  fenetre: FenetreDesIndicateurs;
  pas: "jour" | "mois";
  serie: Array<{
    /** « YYYY-MM-DD », ou « YYYY-MM » par mois. */
    periode: string;
    recues: number;
    lues: number;
    proposees: number;
    comptabilisees: number;
  }>;
  totaux: {
    recues: number;
    lues: number;
    proposees: number;
    comptabilisees: number;
    /** De la première lecture à la comptabilisation, médiane en heures ; rien sans mesure. */
    delaiMedianHeures: number | null;
    /** Les pièces reçues que le moteur a jugées, et celles dont il a établi les montants. */
    jugees: number;
    prouvees: number;
  };
  /** D'où viennent les pièces reçues : photo, fichier, dépôt de la comptabilité. */
  sources: { photo: number; pdf: number; depot: number };
  /** Les comptabilisations de la fenêtre, par délai depuis la première lecture. */
  delais: { moinsDe4h: number; de4a24h: number; de1a3j: number; plusDe3j: number };
}

/** Les statistiques d'un cabinet, agrégées en base sur ses mandats. */
export interface StatistiquesCabinet {
  /** Écritures supervisées, par mois (« YYYY-MM ») et par collaborateur (adresse, ou rien). */
  parMois: Array<{ mois: string; collaborateur: string | null; supervisees: number }>;
  /** Les cinq motifs de retour les plus fréquents, dans la langue demandée. */
  motifsDeRetour: Array<{ label: string; retours: number }>;
  /** Ce que le Socle a produit sur trente jours ; le délai est une médiane, en heures, ou rien. */
  socle: {
    lues: number;
    proposees: number;
    comptabilisees: number;
    delaiMedianHeures: number | null;
  };
}

export interface ResultatsDeRecherche {
  pieces: Array<{
    pieceId: string;
    tenantId: string;
    client: string | null;
    emetteur: string | null;
    reference: string | null;
    montant: string | null;
  }>;
  ecritures: Array<{
    ecritureId: string;
    pieceId: string | null;
    tenantId: string;
    client: string | null;
    libelle: string | null;
    compte: string | null;
    dateEcriture: string;
  }>;
}

/** Un compte du sommaire d'un dossier : un mois, un type, et son côté quand il décide du dossier. */
export interface MoisDuDossier {
  mois: string;
  type: string | null;
  kind: DocumentComptable["kind"];
  /** Les PIÈCES : sans reçus, justificatifs ni documents joints (la règle de la société). */
  n: number;
  /** Tout ce que `documents` rend, joints compris : c'est lui qui se compare au plafond. */
  documents: number;
}

export interface SupervisionRepository {
  /** Bibliothèque des seules pièces transmises d'un mandat actif et affecté. */
  documents(
    cabinetId: string,
    clientId: string,
    periode: string | null,
  ): Promise<DocumentComptable[]>;
  /**
   * Le sommaire du dossier : pièces transmises par mois de classement et par
   * type (et par côté, pour un type rangé selon le sens), et la borne au-delà de laquelle
   * `documents` exige un mois.
   */
  moisDuDossier(
    cabinetId: string,
    clientId: string,
  ): Promise<{ plafond: number; mois: MoisDuDossier[] }>;
  /** Ferme les liens documentaires sous la même autorisation, sans inclure de pièce privée. */
  documentsLies(cabinetId: string, clientId: string, pieces: string[]): Promise<DossierComptable>;
  /**
   * Inscrit au journal des sorties l'archive que le cabinet vient de construire (ses pièces et
   * ses octets) ; rend sa référence « S-0042 ». L'impression s'inscrit côté serveur.
   */
  inscrireTelechargement(
    cabinetId: string,
    pieces: string[],
    octets: number,
  ): Promise<{ reference: string }>;
  /** Les dernières sorties du cabinet pour un client, de la plus récente à la plus ancienne. */
  sorties(cabinetId: string, clientId: string, limite?: number): Promise<SortieDeBibliotheque[]>;
  controlesPiece(cabinetId: string, pieceId: string): Promise<ControlesComptables | null>;
  statistiques(cabinetTenantId: string, locale: string): Promise<StatistiquesCabinet>;
  indicateurs(cabinetTenantId: string, fenetre: FenetreDesIndicateurs): Promise<IndicateursCabinet>;
  /** Les derniers événements d'un dossier mandaté, du plus récent au plus ancien. */
  journalDuMandat(
    tenantId: string,
    limite?: number,
  ): Promise<
    Array<{ id: string; action: string; at: string; objet: string | null; objetId: string | null }>
  >;
  /** Les pièces de ce dossier retournées au client entre deux jours inclus, selon le journal. */
  piecesRetourneesEntre(tenantId: string, du: string, au: string): Promise<number>;
  /** Organisations cabinet dont l'utilisateur est membre. */
  listMyCabinets(): Promise<Organization[]>;
  listClients(cabinetTenantId: string): Promise<ClientSummary[]>;
  /**
   * La recherche ⌘K du cabinet : pièces (n°, émetteur, montant) et écritures
   * (compte, libellé) de ses mandats visibles, huit au plus de chaque.
   */
  chercher(cabinetTenantId: string, texte: string): Promise<ResultatsDeRecherche>;
  /** File priorisée : corrigée, reçue, vue d'abord ; retournée ; prise en charge. */
  queue(cabinetTenantId: string, tenantId?: string): Promise<QueueItem[]>;
  motifs(locale: string, usage?: UsageDuMotif): Promise<RejetMotif[]>;
  review(input: {
    ecritureId: string;
    outcome: ReviewOutcome;
    motifId?: string | null;
    note?: string | null;
  }): Promise<string | null>;
  /**
   * Retourner au client à toute étape (motif gouverné, note). Prise en charge,
   * son écriture est contre-passée au journal du jour.
   */
  retourner(input: { pieceId: string; motifId: string; note?: string | null }): Promise<void>;
  /**
   * « Pas d'écriture » : classer la pièce sous un type qui ne porte pas d'écriture. Elle sort
   * de la file, « Classée » ; une écriture prise en charge plus tard passe avant.
   */
  classerSansEcriture(pieceId: string, type: string): Promise<{ id: string }>;
  /**
   * Le comptable a rangé ces copies imprimées pour classer : elles passent « classées sur
   * papier ». La base refuse le tout si une seule n'est pas imprimée pour classer.
   */
  marquerClasseesSurPapier(cabinetId: string, pieces: string[]): Promise<{ n: number }>;
  /** Le cabinet ouvre la pièce : elle est « Vue », une fois par envoi. */
  voir(pieceId: string): Promise<{ vueLe: string | null; deja: boolean }>;
  auditForPiece(pieceId: string): Promise<AuditEntry[]>;
}

/** Le classement papier d'une pièce comptabilisée, au cabinet. */
export type StatutPapier = "a_classer" | "imprimee" | "classee";

export interface DocumentComptable {
  id: string;
  tenantId: string;
  type: string | null;
  status: PieceStatus;
  /** Le mot du cabinet, dans la bibliothèque ; un dossier exporté garde le seul `status`. */
  statut?: StatutCabinet;
  /** L'écriture de la pièce a été acceptée au dernier import confirmé de son lot. */
  comptabilisee?: boolean;
  /** Le numéro du dernier lot d'export qui porte l'écriture de la pièce, chez ce cabinet. */
  lotNumero?: number | null;
  /**
   * Le classement papier au cabinet : « a_classer » (comptabilisée, sans copie rangée),
   * « imprimee » (copie sortie pour classer), « classee » (rangée). Absent : rien à classer.
   */
  papier?: StatutPapier;
  /** Quand le dernier fait papier s'est inscrit (ISO). */
  papierLe?: string | null;
  /**
   * Un reçu ou un justificatif qui accompagne sa pièce, ou un document joint : visible sous
   * sa pièce, il ne compte pas comme une pièce (même règle que la société, 23 décembre 2026).
   */
  accompagne?: boolean;
  jointe?: boolean;
  reference: string | null;
  tiers: string | null;
  dateDocument: string | null;
  recuLe: string;
  /** « YYYY-MM-DD » : la date du document, sinon le jour de réception dans le fuseau de la personne. */
  dateDeClassement: string;
  /** Une déclaration déposée : son nom et son mois viennent de sa période. */
  declaration?: DeclarationDeLaPiece | null;
  /** SHA-256 scellée à la réception, telle qu'en base ; nulle si la pièce n'a jamais été scellée. */
  empreinte: string | null;
  /** Le TTC lu, dans la devise de la PIÈCE (`devise`), à son exposant. */
  montant: string | null;
  /**
   * La devise de la pièce telle que son jugement l'a décidée ; celle du
   * dossier quand le jugement n'en dit rien (revue de #148 : une facture en
   * euros s'affichait « 1 190,000 DT »).
   */
  devise: string;
  sourcePieceId: string | null;
  /**
   * Le sens retenu d'une pièce qui change de dossier selon lui (un avoir émis se range dans
   * Ventes) ; `null` : son type dit seul son dossier. La règle est `sensRetenuDeLaPiece`.
   */
  kind: "facture_achat" | "facture_vente" | null;
}

export interface ControlesComptables {
  pieceId: string;
  analyseId: string;
  aJour: boolean;
  controles: Array<{
    code: string;
    statut: string;
    motif: string;
    /** Le motif par ses clés ; absent, le jugement date d'avant elles. */
    dites?: readonly Dit[] | undefined;
  }>;
}

/** Une sortie de la bibliothèque : une impression ou un téléchargement, numéroté. */
export interface SortieDeBibliotheque {
  id: string;
  reference: string;
  nature: "impression" | "telechargement";
  pieces: number;
  duplicatas: number;
  pages: number | null;
  octets: number;
  parNom: string | null;
  le: string;
}

export interface DossierComptable {
  documents: DocumentComptable[];
  paiements?: Array<{
    id: string;
    pieceId: string;
    moyen: string;
    montantMineur: string | null;
    devise: string;
    date: string | null;
    reference: string | null;
    justificatifId: string | null;
    annule: boolean;
  }>;
  /** Journal technique de restitution : aucun certificat fiscal n'est inventé. */
  ecritures: Array<{
    id: string;
    pieceId: string;
    paiementId: string | null;
    nature: string;
    journal: string;
    date: string;
    libelle: string;
    statut: string;
    compte: string;
    compteLibelle?: string;
    devise?: string;
    revue?: string | null;
    debit: string;
    credit: string;
  }>;
  controles?: ControlesComptables[];
}

// ------------------------------------------------------- paramètres du Socle
/** Aucune constante fiscale en TypeScript : tout vient du pack (R4). */
export interface SocleParams {
  packVersionId: string;
  /** L'exposant de la devise du pack, dans `ref.devises` (sa seule source). */
  moneyDecimals: number;
  stockMethode: "cump" | "fifo";
  stockQuantiteDecimals: number;
  rapprochementToleranceJours: number;
  rapprochementToleranceMontant: string;
}

export interface ImmoCategory {
  id: string;
  code: string;
  label: string;
  method: "lineaire" | "degressif";
  dureeAnnees: number;
  coefficient: string;
  accountImmo: string;
  accountAmort: string;
  accountDotation: string;
  legalReference: string | null;
}

// ----------------------------------------------------------- immobilisations
export interface Asset {
  id: string;
  tenantId: string;
  categoryId: string;
  label: string;
  miseEnService: string;
  valeurBrute: string;
  valeurResiduelle: string;
  method: "lineaire" | "degressif";
  dureeAnnees: number;
  coefficient: string;
  devise: string;
  status: "en_service" | "cede" | "rebute";
  pieceId: string | null;
  /** Bien de faible valeur : doté en entier l'année de sa mise en service. */
  amortiEnUneFois: boolean;
  /** La clôture qu'il suit après son dernier exercice doté, « MM-JJ » : celle de la fiche fiscale. */
  cloture: string;
  /** Les clôtures de ses exercices dotés : son plan garde leur découpage. */
  cloturesDotees: string[];
  /** Le seul constat qui s'annule maintenant : le dernier. */
  dernierConstatId: string | null;
  createdAt: string;
}

/** Un constat annulé : son motif, et ses écritures (l'original, puis sa contre-passation). */
export interface AnnulationDeConstat {
  id: string;
  assetId: string;
  nature: "dotation" | "depreciation" | "sortie";
  /** L'exercice d'une dotation et sa clôture, la date des autres constats. */
  exercice: number | null;
  cloture: string | null;
  at: string | null;
  motif: string;
  ecritures: string[];
  createdAt: string;
}

export interface NewAsset {
  tenantId: string;
  entityId: string | null;
  categoryId: string;
  label: string;
  miseEnService: string;
  valeurBrute: string;
  valeurResiduelle: string;
  method: "lineaire" | "degressif";
  dureeAnnees: number;
  coefficient: string;
  devise: string;
  packVersionId: string;
  pieceId?: string | null;
  vis?: "personnel" | "partage";
}

export interface Dotation {
  id: string;
  assetId: string;
  exercice: number;
  /** Le dernier jour de l'exercice doté : deux exercices peuvent se clore la même année. */
  cloture: string;
  months: number;
  dotation: string;
  cumul: string;
  vnc: string;
  ecritureId: string | null;
  createdAt: string;
}

export interface Depreciation {
  id: string;
  assetId: string;
  at: string;
  vnc: string;
  valeurRecouvrable: string;
  mouvement: string;
  cumul: string;
  note: string | null;
  ecritureId: string | null;
  createdAt: string;
}

export interface Cession {
  id: string;
  assetId: string;
  at: string;
  prix: string;
  vnc: string;
  resultat: string;
  /** Cession (à prix) ou mise au rebut (prix nul). */
  motif: "cede" | "rebute";
  /** L'écriture de sortie de l'actif ; absente pour une cession d'avant le 5 novembre 2026. */
  ecritureId: string | null;
  /** L'écriture du prix de cession ; absente pour une mise au rebut. */
  ecriturePrixId: string | null;
  createdAt: string;
}

/** Les comptes d'un bien : ceux de sa catégorie, et ceux de sa sortie (null : rôle sans compte). */
export interface ComptesDuBien {
  immo: string;
  amort: string;
  dotation: string;
  deprec: string;
  deprecDotation: string;
  deprecReprise: string;
  charge: string | null;
  produit: string | null;
  debiteur: string | null;
  tva: string | null;
}

export interface ImmoRepository {
  categories(packVersionId: string, locale?: string): Promise<ImmoCategory[]>;
  listAssets(tenantId: string): Promise<Asset[]>;
  createAsset(input: NewAsset): Promise<string>;
  dotations(tenantId: string, assetId?: string): Promise<Dotation[]>;
  depreciations(tenantId: string, assetId?: string): Promise<Depreciation[]>;
  /** Édition d'un bien — permise tant qu'aucune dotation n'est constatée. */
  updateAsset(input: {
    id: string;
    label: string;
    miseEnService: string;
    valeurBrute: string;
    valeurResiduelle: string;
    method: "lineaire" | "degressif";
    dureeAnnees: number;
    coefficient: string;
    status: "en_service" | "cede" | "rebute";
  }): Promise<void>;
  /** Geste indivisible : écriture du Socle comptabilisée + dotation au journal. */
  constaterDotation(input: {
    assetId: string;
    exercice: number;
    months: number;
    dotation: string;
    cumul: string;
    vnc: string;
    packVersionId: string;
    date?: string | null;
  }): Promise<{ dotationId: string; ecritureId: string }>;
  /** Dépréciation (mouvement > 0) ou reprise (mouvement < 0), écriture comprise. */
  constaterDepreciation(input: {
    assetId: string;
    at: string;
    vnc: string;
    valeurRecouvrable: string;
    mouvement: string;
    cumul: string;
    packVersionId: string;
    note?: string | null;
  }): Promise<{ depreciationId: string; ecritureId: string }>;
  cessions(tenantId: string): Promise<Cession[]>;
  /** Les comptes que ses écritures touchent, pour les montrer avant de comptabiliser. */
  comptesDuBien(assetId: string, packVersionId: string): Promise<ComptesDuBien | null>;
  /**
   * Geste indivisible : dotation de l'exercice de sortie, écriture de sortie,
   * écriture du prix, sortie et état du bien (`immo_sortir`).
   */
  sortir(input: {
    assetId: string;
    motif: "cede" | "rebute";
    at: string;
    exercice: number;
    mois: number;
    dotation: string;
    cumul: string;
    prixHt: string;
    tva: string;
    packVersionId: string;
  }): Promise<{
    sortieId: string;
    ecritureId: string;
    ecriturePrixId: string | null;
    vnc: string;
    resultat: string;
  }>;
  /** Geste indivisible : le constat s'annule, ses écritures se contre-passent (`immo_constat_annuler`). */
  annulerLeConstat(input: { constatId: string; motif: string }): Promise<void>;
  annulations(tenantId: string): Promise<AnnulationDeConstat[]>;
  /** Le seuil qui range cette valeur parmi celles de faible valeur ; null : elle est au-dessus. */
  seuilDeFaibleValeur(input: {
    tenantId: string;
    packVersionId: string;
    miseEnService: string;
    valeurBrute: string;
    devise: string;
  }): Promise<string | null>;
}

// -------------------------------------------------------------------- stocks
export interface StockCategory {
  id: string;
  code: string;
  label: string;
  accountStock: string;
  accountVariation: string;
  accountProvision: string;
  accountProvisionDotation: string;
  accountProvisionReprise: string;
  legalReference: string | null;
}

export interface StockItem {
  id: string;
  tenantId: string;
  categoryId: string | null;
  reference: string;
  designation: string;
  unite: string;
  methode: "cump" | "fifo";
  accountStock: string;
  accountVariation: string;
  devise: string;
  active: boolean;
}

export interface NewStockItem {
  tenantId: string;
  entityId: string | null;
  categoryId: string | null;
  reference: string;
  designation: string;
  unite: string;
  methode: "cump" | "fifo";
  accountStock: string;
  accountVariation: string;
  devise: string;
  packVersionId: string;
}

export interface StockMouvementRow {
  id: string;
  itemId: string;
  sens: "entree" | "sortie";
  at: string;
  quantite: string;
  coutUnitaire: string | null;
  reference: string | null;
  pieceId: string | null;
}

export interface StockInventaireRow {
  id: string;
  itemId: string | null;
  period: string;
  initial: string;
  final: string;
  variation: string;
  ecritureId: string | null;
  createdAt: string;
}

export interface StockDepreciationRow {
  id: string;
  itemId: string;
  at: string;
  valeurStock: string;
  valeurNette: string;
  mouvement: string;
  cumul: string;
  note: string | null;
  ecritureId: string | null;
  createdAt: string;
}

export interface StocksRepository {
  categories(packVersionId: string, locale?: string): Promise<StockCategory[]>;
  listItems(tenantId: string): Promise<StockItem[]>;
  createItem(input: NewStockItem): Promise<string>;
  updateItem(input: {
    id: string;
    designation: string;
    unite: string;
    methode: "cump" | "fifo";
    active: boolean;
  }): Promise<void>;
  mouvements(tenantId: string, itemId?: string): Promise<StockMouvementRow[]>;
  addMouvement(input: {
    tenantId: string;
    itemId: string;
    sens: "entree" | "sortie";
    at: string;
    quantite: string;
    coutUnitaire?: string | null;
    reference?: string | null;
    pieceId?: string | null;
  }): Promise<string>;
  inventaires(tenantId: string, itemId?: string): Promise<StockInventaireRow[]>;
  constaterInventaire(input: {
    itemId: string;
    period: string;
    initial: string;
    final: string;
    variation: string;
    packVersionId: string;
    date: string;
  }): Promise<{ inventaireId: string; ecritureId: string }>;
  depreciations(tenantId: string, itemId?: string): Promise<StockDepreciationRow[]>;
  constaterDepreciation(input: {
    itemId: string;
    at: string;
    valeurStock: string;
    valeurNette: string;
    mouvement: string;
    cumul: string;
    packVersionId: string;
    note?: string | null;
  }): Promise<{ depreciationId: string; ecritureId: string }>;
}

// -------------------------------------------------------------------- banque
export interface BankAccount {
  id: string;
  tenantId: string;
  label: string;
  iban: string | null;
  devise: string;
  accountCode: string;
  active: boolean;
}

export interface BankStatementLine {
  id: string;
  compteId: string;
  at: string;
  label: string;
  montant: string;
  reference: string | null;
  status: "ouverte" | "rapprochee" | "ignoree";
  /** Pourquoi une ligne est ignorée ; absent d'une ligne ignorée avant que le motif soit demandé. */
  motifId?: string | null;
  note?: string | null;
}

/** Écriture comptabilisée candidate au lettrage, avec sa pièce d'origine. */
export interface BankBookLine {
  id: string;
  pieceId: string | null;
  at: string;
  journal: string;
  label: string;
  montant: string;
  reference: string | null;
  lettree: boolean;
}

/**
 * État courant du lettrage d'une ligne : un actif au plus par écriture, plusieurs par ligne quand
 * elle règle plusieurs factures.
 */
export interface LettrageEtat {
  ligneId: string;
  ecritureId: string;
  active: boolean;
  score: number;
  ecartMontant: string;
  ecartJours: number;
  referenceExacte: boolean;
  updatedAt: string;
}

/** Décision consignée : lettrage ou délettrage. Rien ne s'efface (R7). */
export interface LettrageRow {
  id: string;
  ligneId: string;
  ecritureId: string;
  action: "lettre" | "delettre";
  seq: number;
  score: number;
  ecartMontant: string;
  ecartJours: number;
  referenceExacte: boolean;
  motifId: string | null;
  note: string | null;
  createdAt: string;
}

export interface BanqueRepository {
  listAccounts(tenantId: string): Promise<BankAccount[]>;
  createAccount(input: {
    tenantId: string;
    entityId: string | null;
    label: string;
    iban?: string | null;
    devise: string;
    accountCode: string;
  }): Promise<string>;
  lines(tenantId: string, compteId: string): Promise<BankStatementLine[]>;
  /** Changer le compte comptable, tant que rien n'est inscrit depuis ce compte bancaire. */
  corrigerLeCompte(input: { compteId: string; accountCode: string }): Promise<void>;
  /** Import idempotent : une opération déjà au compte n'y revient pas. */
  importLines(input: {
    tenantId: string;
    compteId: string;
    batchId: string;
    lines: Array<{
      at: string;
      label: string;
      montant: string;
      reference: string | null;
    }>;
  }): Promise<number>;
  /**
   * Lignes comptables du compte bancaire, dans sa devise. Bornes nulles : toutes les dates.
   * `aLettrer` : celles seulement qui n'ont pas encore leur ligne de relevé.
   */
  bookLines(input: {
    tenantId: string;
    accountCode: string;
    from: string | null;
    to: string | null;
    aLettrer?: boolean;
  }): Promise<BankBookLine[]>;
  /** État courant des appariements du tenant. */
  etat(tenantId: string): Promise<LettrageEtat[]>;
  /** Journal append-only des décisions d'appariement. */
  lettrages(tenantId: string): Promise<LettrageRow[]>;
  /**
   * Rapprocher une ligne d'une écriture de sa banque. Le serveur calcule l'écart et le score ; un
   * écart demande une explication (`note`).
   */
  lettrer(input: { ligneId: string; ecritureId: string; note?: string | null }): Promise<string>;
  /** Contre-passation du lettrage : motif gouverné obligatoire. */
  delettrer(input: { ligneId: string; motifId: string; note?: string | null }): Promise<string>;
  /** Journal d'audit des gestes bancaires du tenant. */
  audit(tenantId: string): Promise<AuditEntry[]>;
  /** Ignorer une ligne demande un motif ; la remettre à traiter, non. */
  setLineStatus(
    ligneId: string,
    status: "ouverte" | "ignoree",
    motif?: { motifId: string; note?: string | null },
  ): Promise<void>;
  /**
   * Ce qu'une ligne peut éteindre : les factures inscrites, pour ce qui leur reste dû, et les
   * règlements déclarés sur la banque que personne n'a inscrits.
   */
  facturesOuvertes(tenantId: string): Promise<FactureOuverte[]>;
  /** Les familles, leurs sous-familles et les opérations bancaires, dans la langue demandée. */
  familles(locale: string): Promise<FamilleBancaire[]>;
  /**
   * Ce que chaque ligne ouverte d'une période peut recevoir comme écriture. Une TVA que sa
   * commission porte n'a pas la sienne. Vide pour qui ne tient pas les livres.
   */
  propositions(input: { compteId: string; from: string; to: string }): Promise<EcritureDeLigne[]>;
  /** Les écritures inscrites depuis les lignes d'un compte, de la plus ancienne à la plus récente. */
  inscrites(compteId: string): Promise<LigneInscrite[]>;
  /**
   * L'écriture d'une ligne sous la sous-famille `nature`, ou sous la sienne. Une ligne déjà
   * inscrite se rouvre à qui peut la corriger. `null` : rien ne s'inscrit d'ici.
   */
  ecritureDeLigne(ligneId: string, nature: string | null): Promise<EcritureDeLigne | null>;
  /**
   * Inscrire l'écriture d'une ligne, et de la TVA qui lui est mariée, et les lettrer. La ligne
   * de la banque n'est pas envoyée : c'est la ligne du relevé, que le serveur ajoute.
   */
  inscrireLaLigne(input: EcritureAInscrire): Promise<string[]>;
  /** Contre-passer l'écriture d'une ligne et inscrire la nouvelle, d'un geste (R7). */
  corrigerLaLigne(input: EcritureAInscrire): Promise<string[]>;
  /**
   * Régler des factures depuis une ligne : chaque règlement s'inscrit sur le compte de sa banque et
   * se lettre à la ligne. Les montants font exactement la ligne, sinon rien n'est écrit.
   */
  reglerLesFactures(input: ReglementsDUneLigne): Promise<void>;
  /** Ce que ces règlements inscriraient, dans leur ordre, retenue comprise ; rien n'est écrit. */
  apercuDesReglements(input: ReglementsDUneLigne): Promise<PropositionDeReglement[]>;
  /** Oublier le choix que Malica a retenu pour un libellé. */
  oublierLeChoix(input: { tenantId: string; sens: SensDuReleve; cle: string }): Promise<void>;
  /**
   * Ce qu'un relevé LU propose à l'import (relevé fermé et prouvé seulement), le compte que son
   * RIB désigne, et ce qui en est déjà à la banque ; rien n'est écrit. `null` : la pièce n'est pas
   * un relevé lu.
   */
  releveLu(tenantId: string, pieceId: string): Promise<ReleveDUnePiece | null>;
  /** Importer les lignes d'un relevé lu sur le compte choisi, relues par le serveur. */
  /**
   * Les relevés que Malica a lus dans un dossier, les plus récents d'abord, chacun jugé comme à
   * l'import : il se ferme et s'importe, il ne se ferme pas (et où), ou ses lignes sont déjà à la
   * banque. Rien n'est écrit (maquette « Importer un relevé lu » du 23 décembre 2026).
   */
  relevesLus(tenantId: string): Promise<ReleveDuDossier[]>;
  importerLeReleveLu(input: {
    tenantId: string;
    pieceId: string;
    compteId: string;
  }): Promise<{ added: number; skipped: number }>;
}

/** Un relevé lu, face à la banque du dossier. */
export type ReleveDUnePiece = ReleveLu & {
  /** Le seul compte ouvert que le RIB lu désigne ; `null` : la personne choisit, ou en ouvre un. */
  compteId: string | null;
  /** Ses lignes déjà déposées à la banque. */
  importees: BankStatementLine[];
  /** Le compte comptable qu'un compte bancaire à ouvrir propose, au paramétrage du dossier. */
  compteAOuvrir: { code: string; libelle: string } | null;
};

/** Un relevé lu d'un dossier, avec la pièce qui le porte. */
export type ReleveDuDossier = ReleveDUnePiece & {
  pieceId: string;
  /** Le jour où la pièce est arrivée, au fuseau du dossier (ISO). */
  recueLe: string;
  /** La forme de la pièce : `pdf`, `photo`… (`capture.pieces.source`). */
  source: string;
  pages: number | null;
};

/** L'écriture qu'une ligne du relevé peut recevoir (24 et 28 décembre 2026). */
export interface EcritureDeLigne {
  /** La ligne qui porte l'écriture : celle qu'on ouvre, ou les frais dont elle est la TVA. */
  ligneId: string;
  sens: SensDuReleve;
  /** La TVA mariée, que le relevé imprime sur sa propre ligne : elle s'inscrit avec. */
  mariee: { ligneId: string; montant: string } | null;
  packVersionId: string;
  decimales: number;
  /** Le compte comptable de la banque, et son nom. */
  banque: { compte: string; libelle: string };
  /** Le compte de la TVA déductible du dossier : une ligne qui le porte dit sa taxe. */
  compteDeTva: string | null;
  /** La sous-famille et son écriture ; `null` : à la comptabilité de la dire. */
  nature: NatureDEcriture | null;
  /** L'opération bancaire (`ref.operations_bancaires`) ; `null` : non reconnue. */
  operation: string | null;
  /** Le libellé auquel un choix se retient ; `null` : trop général, rien ne se retient. */
  cle: string | null;
  /** L'instant où le choix appliqué a été retenu ; `null` : rien d'appris ici. */
  appris: string | null;
}

export interface NatureDEcriture extends EcritureComposee {
  code: string;
  /** Le code de taxe déjà dit pour ce libellé par la comptabilité ; `null` : à choisir. */
  taxe: string | null;
}

/** Ce que l'écran envoie pour inscrire ou corriger l'écriture d'une ligne. */
export interface EcritureAInscrire {
  ligneId: string;
  nature: string;
  operation: string | null;
  lignes: LigneDEcritureBancaire[];
  /** Proposer ce choix aux prochaines lignes du même libellé. */
  retenir: boolean;
  /**
   * La personne a dit que la ligne ne règle aucune facture ouverte. Sans ce mot, une charge que
   * porte déjà une facture ouverte est refusée.
   */
  sansFacture?: boolean;
}

/** Une écriture inscrite depuis une ligne du relevé. */
export interface LigneInscrite {
  ligneId: string;
  ecritureId: string;
  nature: string;
  operation: string | null;
  /** Fausse : contre-passée depuis. */
  vivante: boolean;
}

/** Une famille : pourquoi l'argent bouge (`motif`), ou comment (`operation`). */
export interface FamilleBancaire {
  code: string;
  axe: "motif" | "operation";
  libelle: string;
  /** Le nom de son icône (lucide). */
  icone: string;
  /** Les mots qui la trouvent à la recherche, en plus de son nom. */
  mots: string | null;
  choix: ChoixBancaire[];
}

/** Une sous-famille, ou une opération bancaire. */
export interface ChoixBancaire {
  code: string;
  libelle: string;
  /** Le seul sens où elle se choisit ; `null` : les deux. */
  sens: SensDuReleve | null;
  mots: string | null;
  /** Le sens où elle se propose parmi les fréquentes. */
  frequentePour: SensDuReleve | null;
  /** Elle règle des factures : l'écran propose de les cocher. */
  regleFactures: boolean;
}

// ------------------------------------------------------------- collaboration
/**
 * Les trois lieux où une pièce peut être.
 *
 * ================================================= POURQUOI TROIS, ET PAS DEUX
 *
 * `entite` existe en base depuis le 18 octobre 2026
 * (`20261018100000_la_societe_est_un_troisieme_lieu.sql`) et l'API l'accepte
 * (`apps/api/src/depots/collab.ts`). Ce type n'en portait que deux : la
 * migration n'avait donc AUCUN effet visible, et « la société, sans
 * transmettre » était une option morte à l'écran.
 *
 *   personnel  l'espace privé de la personne. Jamais transmise, jamais LUE —
 *              c'est B6, et `public.lecture_autorisee` le refuse.
 *   entite     la bibliothèque de la société. Lue, rangée, pas transmise.
 *   partage    chez le cabinet. C'est la seule transmission, et le retour
 *              demande son accord.
 */
export type Visibility = "personnel" | "entite" | "partage";

/** Collaborateur du cabinet, seul destinataire possible d'une affectation. */
export interface CabinetMember {
  tenantId: string;
  userId: string;
  role: string;
  email: string;
  /** Le nom que la personne a donné ; `null` sans nom, et l'écran montre l'adresse. */
  nom: string | null;
}

/** Affectation d'un dossier client à un collaborateur. Rien ne s'efface (R7). */
export interface Assignment {
  id: string;
  cabinetTenantId: string;
  clientTenantId: string;
  collaboratorId: string;
  briefing: string | null;
  active: boolean;
  seq: number;
  createdAt: string;
}

/** Une section du procès-verbal : un intitulé et son corps. Le texte, jamais un chiffre. */
export interface PvSection {
  kicker: string;
  corps: string;
}

/**
 * Un chiffre cité par le procès-verbal, avec le moteur qui l'a produit.
 *
 * `label` et `source` sont des codes que l'écran traduit ; `valeur` est la
 * chaîne décimale du Socle, ou un comptage. Aucune de ces valeurs n'a
 * traversé un modèle de langage (R3).
 */
export interface PvChiffre {
  label: string;
  valeur: string;
  source: string;
  genre: "montant" | "nombre";
  devise: string | null;
}

export interface PvReunion {
  id: string;
  cabinetTenantId: string;
  clientTenantId: string | null;
  at: string;
  titre: string;
  participants: string | null;
  ordreDuJour: string | null;
  decisions: string | null;
  createdAt: string;
  sections: PvSection[];
  chiffres: PvChiffre[];
  /** Le registre demandé à Malica : sobre | chaleureux, ou rien si personne n'a rédigé. */
  ton: string | null;
  /** brouillon | envoye — envoyé, le PV est figé (R7). */
  statut: string;
  envoyeLe: string | null;
  redigeParMalica: boolean;
  /**
   * Le jour où s'arrête le cumul des chiffres ; nul pour un PV rédigé avant
   * le 5 novembre 2026, arrêté à la fin du mois de la réunion.
   */
  arrete: string | null;
}

/** Une invitation à rejoindre le cabinet, consignée en attendant d'être acceptée. */
export interface Invitation {
  id: string;
  tenantId: string;
  email: string;
  role: string;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

/** Agrégats de lecture — comptages d'états, jamais un montant. */
export interface ClientStats {
  tenantId: string;
  pieces: number;
  capturees: number;
  lues: number;
  proposees: number;
  comptabilisees: number;
  supervisees: number;
  retournees: number;
  heuresMoyennes: number;
  dernierePiece: string | null;
}

export interface Notification {
  id: string;
  tenantId: string;
  kind: string;
  payload: unknown;
  readAt: string | null;
  createdAt: string;
}

export interface Echeance {
  id: string;
  tenantId: string;
  /** Le code de l'obligation dans le référentiel. */
  kind: string;
  label: string;
  period: string | null;
  dueDate: string;
  /** Le dernier jour où elle n'est pas en retard : `dueDate`, ou la date fixe d'une date prudente. */
  enRetardApres: string;
  /** a_venir | fait | en_retard — le retard se constate, il ne se saisit pas. */
  status: string;
  faitLe: string | null;
  /** La règle littérale du référentiel, qui fait foi. */
  regle: string | null;
  texteSource: string | null;
  article: string | null;
  periodicite: string | null;
  /** La date que la loi fixe ; `dueDate` est celle qu'on retient. */
  dateLegale: string;
  /** D'où vient la date retenue : loi | jour_ouvrable | report_algoria | report_cabinet. */
  dateOrigine: OrigineDeLEcheance;
  reportMotif: string | null;
  reportSource: string | null;
  /** La pièce déposée sur l'échéance par le cabinet : l'écran la dit « Déposée ». */
  depotPieceId: string | null;
  /** Le type du document qui la déclare : son PDF est exigé. Nul : elle se marque faite. */
  documentType: string | null;
  /** Le formulaire qui la porte (`ref.grilles.code`) : plusieurs impôts partagent le même. */
  grille: string | null;
  /** Le nom court de l'impôt (« TCL »), pour les échéances que le même PDF couvre. */
  nomCourt: string | null;
  /** Elle déclare la TVA : son dépôt porte les montants. */
  estTva: boolean;
  /** Déposée, à revoir : une vente prise après, ou le crédit repris rectifié ; nul : rien. */
  tvaARevoir: "rectificative" | "credit" | null;
}

/** Les montants de TVA d'une déclaration, tels que la comptabilité les a déposés. */
export interface MontantsDeTva {
  collectee: string;
  deductible: string;
  /** Le crédit repris du mois précédent. */
  credit: string;
  /** La TVA retenue à un fournisseur étranger, déposée en plus ; absente : aucune. */
  tvaRetenue?: string;
  /** Pourquoi le déposé s'écarte du calcul ; exigé dès qu'il s'en écarte. */
  motif?: string | null;
  /** Le jour du dépôt chez l'administration (`AAAA-MM-JJ`). */
  deposeeLe: string;
}

/** Une déclaration de TVA dont le PDF est reçu ; la dernière version fait foi. */
export interface DeclarationDeTva {
  id: string;
  echeanceId: string;
  pieceId: string;
  /** `AAAA-MM`. */
  periode: string;
  echeance: string;
  version: number;
  derniere: boolean;
  collectee: string;
  deductible: string;
  creditAnterieur: string;
  aPayer: string;
  creditReporte: string;
  /** La TVA retenue à un fournisseur étranger, déposée en plus ; absente d'un serveur d'avant. */
  tvaRetenue?: string;
  motif: string | null;
  deposeeLe: string;
  parNom: string | null;
}

/** Une pièce inscrite dont la TVA n'est prise dans aucune déclaration. */
export interface PieceACocher {
  pieceId: string;
  libelle: string;
  jour: string;
  montant: string;
}

/** Une pièce cochée que le calcul ne porte pas ; montant nul : aucune écriture ne le dit. */
export interface PieceHorsDuCalcul extends Omit<PieceACocher, "montant"> {
  montant: string | null;
}

/** La TVA d'une écriture sans pièce (une immobilisation vendue, des frais lus au relevé). */
export interface TvaSansPiece {
  ecritureId: string;
  /** Nul : la personne ne lit pas les écritures de cette société. */
  libelle: string | null;
  jour: string;
  sens: SensDeTva;
  montant: string;
  /** Son taux ne se retrouve pas : elle est nommée, pas comptée. */
  horsDuCalcul: boolean;
}

/** La taxe d'une pièce déjà déclarée, qui a changé depuis : ce que le mois en reprend, signé. */
export interface TvaReprise extends PieceACocher {
  sens: SensDeTva;
}

/** Ce que Malica calcule pour la déclaration d'un mois, avant son dépôt. */
export interface TvaADeclarer {
  periode: string;
  devise: string;
  decimales: number;
  collectee: string;
  deductible: string;
  /** Le crédit de la déclaration précédente ; nul : Malica ne la connaît pas. */
  credit: string | null;
  /** La TVA retenue au règlement d'un fournisseur non établi, due en plus ; nulle : aucune. */
  tvaRetenue: string | null;
  /** Ce qui s'en déduit, déjà compté dans `deductible` ; nulle ou absente : rien. */
  tvaRetenueDeduite?: string | null;
  /** Les pièces prises dans ce mois. */
  pieces: string[];
  aCocher: PieceACocher[];
  /** Combien de pièces prises, ou d'écritures sans pièce, le calcul ne sait pas compter. */
  horsDuCalcul: number;
  /** Ces pièces, nommées ; absentes d'un serveur d'avant. */
  manquantes?: PieceHorsDuCalcul[];
  /** Les écritures sans pièce du mois ; absentes d'un serveur d'avant. */
  sansPiece?: TvaSansPiece[];
  /** Les pièces d'un mois déjà déclaré que ce mois reprend ; absentes d'un serveur d'avant. */
  reprises?: TvaReprise[];
}

/** Une année où la société déduit au prorata ; `prorata` nul : le définitif n'est pas confirmé. */
export interface AnneeAuProrata {
  annee: number;
  prorata: string | null;
}

/** Une classe de recettes du prorata, au référentiel. */
export interface RecetteDuProrata {
  code: string;
  libelle: string;
  /** La TVA n'est pas exigée, mais elle compte : il faut dire à quel taux. */
  tvaNonExigee: boolean;
}

/** Ce que la comptabilité dit des recettes que les livres ne classent pas, par `cle`. */
export type ReponsesDuProrata = Record<string, { recette?: string; taux?: string }>;

/** La TVA supportée au prorata, par taux, par prorata provisoire, charges et biens à part. */
export type AchatsAuProrata = {
  /** Biens amortissables ; sinon, charges. */
  biens: boolean;
  provisoire: string;
  code: string;
  supportee: string;
  deduite: string;
  /** Nuls tant que le prorata définitif n'est pas connu. */
  due: string | null;
  ecart: string | null;
  /** Un bien ne se régularise qu'au-delà du seuil de la loi. */
  regularisable: boolean | null;
};

export interface LigneDuProrata {
  compte: string;
  code: string | null;
  biens: boolean;
  debit: string;
  credit: string;
}

/** Le prorata de TVA d'une année civile (CTVA art. 9), calculé par la base. */
export interface ProrataDeLAnnee {
  annee: number;
  devise: string;
  decimales: number;
  /** Les prorata que la fiche a portés dans l'année. */
  provisoires: string[];
  recettes: Array<{
    cle: string;
    code: string | null;
    compte: string | null;
    libelle: string | null;
    ht: string;
    tva: string;
    /** La comptabilité répond, ou peut changer la réponse. */
    demandee: boolean;
    aDire: boolean;
    recette: string | null;
    taux: string | null;
    tvaNonExigee: string | null;
    numerateur: string | null;
    denominateur: string | null;
  }>;
  /** Combien de recettes attendent une réponse ; sans elles, aucun pourcentage. */
  aDire: number;
  numerateur: string | null;
  denominateur: string | null;
  prorata: string | null;
  /** En points : au-delà, un bien amortissable se régularise. */
  seuil: string;
  achats: AchatsAuProrata[];
  /** La TVA que ce calcul laisse de côté, et pourquoi. */
  aPart: Array<{ raison: "en_entier" | "sans_taux"; ecritures: number; tva: string }>;
  /** Les ventes de l'année que personne n'a encore inscrites. */
  ventesNonInscrites: number;
  /** Le premier jour du mois où la régularisation se porte. */
  regularisation: string;
  lignes: LigneDuProrata[];
  confirme: { le: string; ecritureId: string | null } | null;
  /** Le mois de la régularisation est arrivé. */
  ouvert: boolean;
  classes: RecetteDuProrata[];
  /** Les codes de taxe et leurs mots ; `positif` : un taux au-dessus de zéro. */
  codes: Array<{ code: string; libelle: string; positif: boolean }>;
}

export interface ConfirmationDuProrata {
  reponses: ReponsesDuProrata;
  /** Ce que l'écran a montré : la base le recalcule, et refuse s'il a changé. */
  prorata: string;
  achats: AchatsAuProrata[];
  charges: boolean;
  biens: boolean;
  /** Le définitif devient le provisoire de l'année nouvelle, sur la fiche. */
  reporter: boolean;
}

/** La case « Prendre dans la déclaration » d'une pièce. */
export interface TvaDeLaPiece {
  /** Le mois où la comptabilité l'a prise ; nul : la case est vide. */
  pris: string | null;
  prisLe: string | null;
  parNom: string | null;
  /** Le mois de la déclaration déposée où elle est entrée : son choix ne change plus. */
  figee: string | null;
  vente: boolean;
  /** Le mois de la facture ; pour une prestation encaissée d'avance, celui de l'encaissement. */
  moisDeLaPiece: string;
  /** Les mois possibles, du plus ancien au plus récent. */
  mois: Array<{ mois: string; echeance: string; declaree: boolean }>;
  /** Le mois que l'échéance désigne quand la comptabilité coche. */
  defaut: string | null;
}

/** Ce qu'un document déposé déclare : l'écran le nomme et le range par sa période, pas par son arrivée. */
export interface DeclarationDeLaPiece {
  /** `AAAA-MM`, `AAAA-Tn` ou `AAAA`. */
  periode: string;
  /** Le mois où la période finit (`AAAA-MM`) : celui où la pièce se range. */
  mois: string;
  /** Le formulaire (`ref.grilles.code`), quand le référentiel le nomme. */
  grille: string | null;
  /** Son PDF est enregistré : la déclaration est déposée. */
  recue: boolean;
}

/** Un document déposé par le cabinet dans le dossier d'un client (`collab.documents_deposes`). */
export interface DocumentDepose {
  id: string;
  pieceId: string;
  /** Le type du document (`ref.document_types`). */
  type: string;
  /** Visible par le dirigeant (rangé dans son dossier), ou interne au cabinet. */
  visible: boolean;
  parNom: string | null;
  deposeLe: string;
  /** L'échéance sur laquelle il a été déposé, et sa période. */
  echeance: string | null;
  periode: string | null;
}

/** D'où vient la date retenue d'une échéance (`ref.echeance_origines`). */
export type OrigineDeLEcheance = "loi" | "jour_ouvrable" | "report_algoria" | "report_cabinet";

/** Un report exceptionnel d'échéance, saisi par le cabinet ou publié par ALGORIA. */
export interface ReportDEcheance {
  id: string;
  origine: "report_cabinet" | "report_algoria";
  code: string;
  libelle: string | null;
  /** AAAA-MM, AAAA-Tn ou AAAA. */
  periode: string;
  nouvelleDate: string;
  motif: string;
  source: string | null;
  creeLe: string;
}

/** Un jour férié : fixe (mois, jour, chaque année) ou daté (une seule fois). */
export interface JourFerie {
  id: string;
  mois: number | null;
  jour: number | null;
  le: string | null;
  libelle: string;
  source: string;
}

/** Ce que la tour règle du calendrier d'une juridiction. */
export interface CalendrierDeLaJuridiction {
  regle: { joursRepos: number[]; reportJourOuvrable: boolean; source: string } | null;
  joursFeries: JourFerie[];
  reports: ReportDEcheance[];
  obligations: Array<{ code: string; libelle: string; periodicite: string }>;
}

/** Ce que la dérivation a produit pour un dossier — ou pourquoi rien. */
export interface DerivationEcheances {
  tenantId: string;
  generees: number;
  /**
   * Pourquoi rien n'a été dérivé : fiche.absente | fiche.incomplete | pack.absent. Ou ce qui manque
   * à l'annuel : fiche.cloture_absente | fiche.categorie_irpp_absente. Ou rien.
   */
  raison: string | null;
}

export interface CollabRepository {
  members(cabinetTenantId: string): Promise<CabinetMember[]>;
  assignments(cabinetTenantId: string): Promise<Assignment[]>;
  /** Réaffectation atomique : l'ancienne reste au journal avec son briefing. */
  assign(input: {
    cabinetTenantId: string;
    clientTenantId: string;
    collaboratorId: string;
    briefing?: string | null;
  }): Promise<string>;
  /** Retirer l'affectation active d'un dossier : il redevient sans collaborateur. */
  desaffecter(input: { cabinetTenantId: string; clientTenantId: string }): Promise<string>;
  /** Retirer un collaborateur ou un assistant qui part : il ne lit plus rien (F-11). */
  retirerCollaborateur(
    cabinetTenantId: string,
    membreId: string,
  ): Promise<{ retire: boolean; affectations: number }>;
  pvList(cabinetTenantId: string): Promise<PvReunion[]>;
  /** Seulement les PV publiés de ce client ; les brouillons ne franchissent pas la RLS. */
  pvDuClient(
    clientTenantId: string,
  ): Promise<Array<{ document: PvReunion; recuLe: string | null; comptabilite: string | null }>>;
  /** Un accusé explicite, idempotent, qui ne vaut ni approbation ni paiement. */
  pvAccuserReception(id: string): Promise<string>;
  pvReceptions(id: string): Promise<Array<{ id: string; recuLe: string }>>;
  addPv(input: {
    cabinetTenantId: string;
    clientTenantId?: string | null;
    at: string;
    titre: string;
    participants?: string | null;
    ordreDuJour?: string | null;
    decisions?: string | null;
  }): Promise<string>;
  pvOuvrir(id: string): Promise<PvReunion | null>;
  /** Ce qu'on ne passe pas reste tel quel. Refusé par la base une fois envoyé (R7). */
  pvEnregistrer(input: {
    id: string;
    titre?: string;
    participants?: string | null;
    decisions?: string | null;
    sections?: PvSection[];
    chiffres?: PvChiffre[];
    ton?: string | null;
    redigeParMalica?: boolean;
  }): Promise<PvReunion>;
  /** Fige le PV, le journalise et prévient le client. */
  pvEnvoyer(id: string): Promise<{ id: string; statut: string; envoyeLe: string | null }>;
  /** Les invitations qui attendent encore : ni acceptées, ni remplacées, ni annulées, ni expirées. */
  invitations(cabinetTenantId: string): Promise<Invitation[]>;
  /** Les invitations adressées à mon adresse, encore valables. */
  invitationsPourMoi(): Promise<InvitationRecue[]>;
  repondreAInvitation(
    id: string,
    accepte: boolean,
  ): Promise<{ id: string; tenantId: string; role: string; rejoint: boolean }>;
  inviter(input: { tenantId: string; email: string; role: string }): Promise<InvitationEnvoyee>;
  stats(tenantIds: string[]): Promise<ClientStats[]>;
  notifications(tenantIds: string[]): Promise<Notification[]>;
  markRead(id: string): Promise<void>;
  /** « Tout lire » : la même lecture, pour une liste (500 au plus). */
  markAllRead(ids: string[]): Promise<void>;
  echeances(tenantIds: string[], locale?: string): Promise<Echeance[]>;
  /** Dériver le calendrier de chaque dossier depuis le pack ; idempotent. */
  deriverEcheances(tenantIds: string[]): Promise<DerivationEcheances[]>;
  marquerEcheance(id: string, fait: boolean): Promise<{ status: string }>;
  /**
   * Le cabinet dépose un document dans le dossier d'un client : la pièce naît, ses octets
   * suivent (`capture.deposerOctets`). L'échéance est faite quand ils sont enregistrés.
   */
  deposerDocument(input: {
    clientId: string;
    type: string;
    visible: boolean;
    idempotencyKey: string;
    echeanceId?: string | null;
    /**
     * Un justificatif à saisir (« Écriture libre », 14 décembre 2026) : tout type, visible, hors
     * échéance ; la pièce entre dans la file au lieu d'être rangée.
     */
    aSaisir?: boolean;
    /** Les autres échéances que le même PDF déclare. */
    couvre?: string[];
    /** Les montants d'une déclaration de TVA : exigés quand l'échéance en est une. */
    tva?: MontantsDeTva | null;
  }): Promise<{ pieceId: string; deja: boolean }>;
  /** Les documents déposés par le cabinet dans le dossier d'un client, du plus récent. */
  documentsDeposes(clientId: string, locale?: string): Promise<DocumentDepose[]>;
  /** Mur de visibilité (R6) : bascule journalisée, refusée après comptabilisation. */
  setPieceVis(pieceId: string, vis: Visibility): Promise<boolean>;
  /**
   * LE geste « Envoyer » : le siège au propriétaire, qui en a le droit au
   * cabinet (une pièce retournée par le cabinet s'y renvoie). La base choisit.
   */
  envoyer(pieceId: string): Promise<EnvoiDUnePiece>;
  /** Envoyer d'un geste plusieurs pièces, par la même porte ; tout part, ou rien. */
  transmettreLesPieces(pieceIds: string[]): Promise<{ transmises: number }>;
  /**
   * Inscrire la décision de garder la pièce dans l'espace privé.
   *
   * Elle ne change pas la visibilité : elle la CONFIRME. Sans cette
   * confirmation, « personnel » voulait dire à la fois « j'ai décidé » et
   * « je n'ai pas répondu », et l'écran reposait la question à chaque visite.
   *
   * Garder ne ferme rien : la pièce part au cabinet quand son dirigeant le
   * veut. C'est l'inverse qui demande un accord.
   */
  garderPiece(pieceId: string): Promise<{ changed: boolean }>;
  /**
   * Ce que la PME demande au cabinet sur une pièce déjà transmise.
   *
   * Une pièce partie ne revient pas d'elle-même : le cabinet travaille sur ce
   * qu'il a reçu, et une pièce qui disparaît de sa file sans un mot est pire
   * que l'état bloqué qu'on voulait défaire. Deux motifs, un mécanisme.
   *
   * `motif` : POURQUOI. Exigé pour une suppression, facultatif pour un rappel ;
   * la base le nettoie, le borne (`limiteDuMotif`) et le conserve avec la
   * demande, où le cabinet le lit (`EtatDeDemande.note`).
   */
  demanderSurPiece(
    pieceId: string,
    objet: DemandeSurPiece,
    motif?: string | null,
  ): Promise<{ dejaDemandee: boolean }>;
  /**
   * Le cabinet tranche, ou le propriétaire pour un siège. Un accord de rappel
   * remet la pièce dans la société ; l'accord du propriétaire sur une pièce
   * déjà chez le cabinet y transmet la demande.
   */
  repondreSurPiece(
    pieceId: string,
    objet: DemandeSurPiece,
    accorde: boolean,
    note?: string | null,
  ): Promise<void>;
  /**
   * La longueur maximale d'un motif de réponse, lue en base : l'écran ne laisse
   * pas saisir plus, et c'est la base qui tranche.
   */
  limiteDuMotif(): Promise<number>;
  /** Les faits d'une demande, du plus récent au plus ancien : son histoire. */
  demandesDUnePiece(pieceId: string): Promise<FaitDeDemande[]>;
  /** L'état des demandes, par objet et par étape : ce que l'écran décide. */
  etatDesDemandes(pieceId: string): Promise<EtatDeDemande[]>;
}

/** Une pièce de son Mon espace, d'une société qu'il a quittée : elle part avec son compte. */
export interface PieceDeMonEspace {
  id: string;
  tenantId: string;
  /** Le nom de la société quittée. */
  societe: string;
  createdAt: string;
  contentType: string | null;
  documentKind: string | null;
}

/** Ce que dit un envoi : chez qui la pièce est partie, et l'heure de la base. */
export interface EnvoiDUnePiece {
  chez: "proprietaire" | "cabinet";
  le: string;
  /** Elle y était déjà : rien de nouveau. */
  deja: boolean;
}

// ------------------------------------------------------------------ exports
/** Les formats qu'un cabinet peut produire. Le libellé humain est dans le dictionnaire. */
export type FormatExport = "fec" | "csv_ecritures" | "csv_plan";

/** Un exercice qu'on peut exporter, borné par la clôture inscrite sur la fiche. */
export interface ExerciceExportable {
  exercice: number;
  du: string;
  au: string;
  clos: boolean;
  /** Faux quand la fiche ne dit pas la clôture : l'année civile s'applique, et l'écran le dit. */
  clotureConnue: boolean;
  ecritures: number;
}

/** Le fichier produit — le navigateur en fait un téléchargement. */
export interface ExportGenere {
  id: string;
  /** Le texte du fichier ; pour un classeur Excel, ses octets en base 64 (`base64`). */
  contenu: string;
  base64?: true;
  nomDeFichier: string;
  typeMime: string;
  /** En octets, mesurés sur le contenu. */
  taille: number;
  lignes: number;
  /** SHA-256 du contenu, tel que le journal le garde. */
  empreinte: string;
}

/**
 * Le format d'un lot d'écritures : le fichier dix-huit colonnes, le CSV des écritures, ou le
 * format d'import que l'équipe a décrit pour son logiciel.
 */
export type FormatDeLot = "fec" | "csv_ecritures" | "format_d_import";

/** Une colonne d'un format d'import : son en-tête dans le fichier, et le champ qu'elle porte. */
export interface ColonneDImport {
  entete: string;
  champ: string;
}

/** Le format d'import du logiciel du cabinet, décrit d'après son propre modèle. */
export interface FormatDImport {
  id: string;
  libelle: string;
  logiciel: "sage" | "odoo" | "autre";
  separateur: ";" | "," | "|" | "tab";
  decimale: "." | ",";
  formatDate: "AAAAMMJJ" | "JJMMAAAA" | "JJ/MM/AAAA" | "AAAA-MM-JJ" | "JJ/MM/AA";
  entete: boolean;
  /** Les champs de l'écriture ne s'écrivent qu'à sa première ligne. */
  ecritureUneFois: boolean;
  colonnes: ColonneDImport[];
  /** Les colonnes du fichier des contacts ; `null` : le format n'en décrit pas. */
  colonnesDesContacts: ColonneDImport[] | null;
}

/** Un champ qu'une colonne peut porter, et son libellé dans la langue demandée. */
export interface ChampDImport {
  code: string;
  niveau: "ecriture" | "ligne" | "aucun";
  /** Le champ peut former une colonne du fichier des contacts. */
  contacts: boolean;
  libelle: string;
}

/** Une écriture comptabilisée qu'un lot peut emporter, avec son dernier lot s'il y en a un. */
export interface EcritureALExporter {
  id: string;
  journal: string;
  /** Son numéro définitif, complet : journal, exercice, rang (« ACH-2026-000147 »). */
  numero: string;
  date: string;
  libelle: string;
  pieceRef: string | null;
  /** Le total du débit, à la précision du pack. */
  montant: string;
  devise: string;
  /** Le numéro du dernier lot qui l'a emportée ; `null` : jamais exportée. */
  lot: number | null;
  /** L'issue de son dernier import : `null` tant qu'elle n'est pas constatée. */
  acceptee: boolean | null;
  motif: string | null;
}

/** Un lot d'écritures et l'issue de son import. */
export interface LotDEcritures {
  id: string;
  numero: number;
  format: FormatDeLot;
  /** Le libellé du format d'import, figé au moment du lot. */
  formatDImport: string | null;
  du: string;
  au: string;
  ecritures: number;
  /** Les écritures du lot, pour constater leur import. */
  ids: string[];
  lignes: number;
  empreinte: string;
  nomDeFichier: string | null;
  parNom: string | null;
  creeLe: string;
  statut: "exportee" | "confirmee" | "rejetee" | "partielle";
  acceptees: number | null;
  rejetees: number | null;
  /** Le logiciel et la version de son plan que le lot a suivis (codes traduits), sinon rien. */
  logiciel: string | null;
  versionDuPlan: number | null;
  /** Le lot a un fichier de contacts : décrit par son format, ou attendu par son logiciel. */
  contacts: boolean;
}

/** Un logiciel comptable vers lequel un lot sort ; `contacts` : il importe un fichier de contacts. */
export interface LogicielComptable {
  code: string;
  libelle: string;
  contacts: boolean;
}

/** Ce que l'équipe a choisi : un logiciel (ou, sans client, un plan par client), à partir d'un jour. */
export interface ChoixDeLogiciel {
  logiciel: string | null;
  effetLe: string;
  parNom: string | null;
  creeLe: string;
}

/** Une version du plan d'un logiciel, importée. */
export interface PlanImporte {
  id: string;
  version: number;
  logiciel: string;
  comptes: number;
  journaux: number;
  nomDeFichier: string | null;
  parNom: string | null;
  creeLe: string;
}

/** Un code du plan importé. */
export interface CodeDuLogiciel {
  code: string;
  libelle: string;
}

/**
 * Un code de Malica en face de sa traduction : `choisi` par l'équipe, le `meme` code dans le
 * logiciel, l'`unique` candidat ; sans traduction, l'équipe choisit parmi les candidats.
 */
export interface CodeTraduit {
  nature: "compte" | "journal";
  code: string;
  libelle: string;
  /** La nature d'un journal de Malica (achat, vente…), qui guide le choix ; rien pour un compte. */
  natureDeJournal: string | null;
  traduit: string | null;
  libelleTraduit: string | null;
  origine: "choisi" | "meme" | "unique" | null;
  candidats: CodeDuLogiciel[];
}

/**
 * Le plan du logiciel d'une portée (un dossier, ou tous les clients) : le mode choisi par le
 * Responsable, le logiciel, ses choix datés, la version courante du plan, et les codes.
 */
/** Le logiciel d'un dossier suivi : la pastille du client le montre. */
export interface LogicielDuDossier {
  client: string;
  logiciel: string | null;
}

/** Une ligne d'écriture telle que l'aperçu la montre, dans les codes du logiciel. */
export interface LigneDApercu {
  journal: string;
  date: string;
  reference: string;
  partenaire: string;
  compte: string;
  libelle: string;
  debit: string;
  credit: string;
}

/** L'aperçu d'un lot avant qu'il sorte : ses premières lignes, ses contacts, ses contrôles. */
export interface ApercuDeLot {
  /** Le numéro que le lot prendrait. */
  numero: number;
  logiciel: string | null;
  ecritures: number;
  lignes: number;
  apercu: LigneDApercu[];
  contacts: { entete: string[]; apercu: string[][]; total: number } | null;
  controles: {
    equilibre: boolean;
    debit: string;
    credit: string;
    codesManquants: number;
    planAbsent: boolean;
    autreLogiciel: boolean;
    uniques: boolean;
  };
  /** Les écritures que personne n'a encore revues : leur date de validation sort vide. */
  nonRevues: number;
}

/** Ce qu'un export doit dire de sa période : des nombres, jamais un contenu. */
export interface ConstatsDExport {
  /** Les écritures de la période que la société n'a pas transmises : la suite des numéros saute. */
  nonTransmises: number;
  /** Les écritures encore en place dont la date n'est pas arrivée, toutes périodes confondues. */
  aVenir: number;
  /** La plus lointaine de ces dates. */
  derniereDate: string | null;
  /** Faux : sans clôture sur la fiche fiscale, les numéros suivent l'année civile. */
  clotureSaisie: boolean;
}

export interface PlanDuLogiciel {
  /** `un` : un seul plan pour tous les clients ; `par_client` ; rien tant que personne n'a choisi. */
  mode: "un" | "par_client" | null;
  logicielDuPlan: string | null;
  logiciel: string | null;
  /** Le dossier dont le plan est réglé, ou rien pour le plan de tous les clients. */
  portee: string | null;
  choix: ChoixDeLogiciel[];
  referentiel: PlanImporte | null;
  codes: CodeTraduit[];
}

export interface ExportRecent {
  id: string;
  clientTenantId: string | null;
  clientNom: string | null;
  /**
   * Un export d'exercice, un export du journal du jour (`journal_csv`, `journal_xlsx`), ou un
   * lot sorti dans le format d'import du logiciel du cabinet.
   */
  format: FormatExport | `journal_${FormatDuJournal}` | "format_d_import";
  du: string;
  au: string;
  lignes: number;
  taille: number;
  empreinte: string;
  /** Le numéro d'un export du journal du jour dans sa journée ; nul pour un exercice. */
  numero: number | null;
  auteur: string | null;
  createdAt: string;
}

// ------------------------------------------------------------------ journal du jour
/**
 * Comment une écriture est entrée au journal du cabinet : proposée par le
 * Socle et prise en charge, modifiée ou saisie par le comptable, ou
 * contre-passation d'une autre.
 */
export type OrigineAuJournal = "validee" | "forcee" | "contre_passation";

export interface LigneAuJournal {
  ordinal: number;
  compte: string;
  compteLibelle: string;
  /** Chaînes décimales à la précision du pack : jamais un flottant. */
  debit: string;
  credit: string;
  /**
   * La ligne d'une pièce en devise, convertie (31 octobre 2026) : sa devise
   * et son montant d'origine, le taux pour une unité, la date et la source
   * du cours, son origine (import, saisie, dérogation : code et libellé
   * traduit) et le motif d'une dérogation. Nuls sinon.
   */
  origine: {
    devise: string;
    montant: string;
    taux: string;
    dateDuCours: string;
    source: string;
    origineDuCours: string;
    libelleOrigineDuCours: string;
    motifDuCours: string | null;
  } | null;
}

export interface EcritureAuJournal {
  id: string;
  clientTenantId: string;
  clientNom: string;
  pieceId: string | null;
  libelle: string;
  devise: string;
  origine: OrigineAuJournal;
  /** L'instant où elle est entrée au journal, et son heure dans le fuseau demandé. */
  inscriteLe: string;
  heure: string;
  /** Le membre du cabinet qui l'a inscrite ; nul s'il n'en est pas un. */
  par: string | null;
  /** L'écriture qu'elle annule, pour une contre-passation. */
  contrePasse: string | null;
  /** Quand elle a été contre-passée à son tour, si elle l'a été. */
  contrePasseeLe: string | null;
  debit: string;
  credit: string;
  lignes: LigneAuJournal[];
}

/** Le total d'une devise : le contrôle débit = crédit se lit devise par devise. */
export interface SoldeDuJournal {
  devise: string;
  debit: string;
  credit: string;
  equilibre: boolean;
}

export interface JournalAuJour {
  code: string;
  libelle: string;
  ecritures: EcritureAuJournal[];
  soldes: SoldeDuJournal[];
}

/** Ce qui a changé depuis l'export précédent du même jour. */
export interface EcartDepuisLExport {
  ajoutees: number;
  contrePassees: number;
  /** Une écriture sortie du journal depuis l'export : ne devrait pas arriver, et se dit si elle arrive. */
  retirees: number;
  /**
   * Le fuseau du cabinet a changé depuis l'export : le jour est recoupé, les
   * écritures ne se comparent pas (les trois comptes valent alors zéro).
   */
  fuseauChange: boolean;
}

/** Un export numéroté du jour, gardé : il se télécharge à nouveau. */
export interface ExportDuJour {
  id: string;
  numero: number;
  format: FormatDuJournal;
  createdAt: string;
  auteur: string | null;
  nomDeFichier: string;
}

export type FormatDuJournal = "csv" | "xlsx";

export interface DernierExportDuJournal {
  numero: number;
  format: FormatDuJournal;
  createdAt: string;
  auteur: string | null;
  /** Ce qui a changé depuis, sur le journal tel qu'il est maintenant. */
  ecart: EcartDepuisLExport;
}

export interface JournalDuJour {
  jour: string;
  /** Le jour du cabinet, dans son fuseau : on ne lit pas le journal de demain. */
  aujourdhui: string;
  fuseau: string;
  journaux: JournalAuJour[];
  totaux: {
    ecritures: number;
    validees: number;
    forcees: number;
    contrePassations: number;
    soldes: SoldeDuJournal[];
  };
  dernierExport: DernierExportDuJournal | null;
  /** Les exports numérotés de ce jour, du premier au dernier. */
  exports: ExportDuJour[];
}

/** L'export produit et gardé : ses octets se lisent par `fichier(id)`. */
export interface JournalExporte {
  id: string;
  numero: number;
  nomDeFichier: string;
  typeMime: string;
  taille: number;
  lignes: number;
  empreinte: string;
  /** Le numéro de l'export précédent du même jour, et ce qui a changé depuis. */
  precedent: number | null;
  ecart: EcartDepuisLExport;
}

export interface JournalDuJourRepository {
  /**
   * Le journal d'un jour : un dossier, ou tous les mandats (`null`). Le jour
   * se lit dans le fuseau du cabinet (ses réglages, au défaut de sa
   * juridiction) ; sans jour, c'est le sien aujourd'hui. Libellés dans la
   * langue demandée.
   */
  lire(
    cabinetTenantId: string,
    clientTenantId: string | null,
    jour: string | null,
    locale: string,
  ): Promise<JournalDuJour>;
  /** Produit le fichier, le numérote et le journalise (append-only + audit). */
  exporter(
    cabinetTenantId: string,
    clientTenantId: string | null,
    jour: string,
    locale: string,
    format: FormatDuJournal,
  ): Promise<JournalExporte>;
  /** Les octets d'un export gardé, sous les droits du cabinet. */
  fichier(exportId: string): Promise<Blob>;
}

export interface ExportsRepository {
  exercices(cabinetTenantId: string, clientTenantId: string | null): Promise<ExerciceExportable[]>;
  /** La taille réelle du fichier qui serait produit : calculée sur le contenu, pas estimée. */
  estimer(
    cabinetTenantId: string,
    clientTenantId: string | null,
    du: string,
    au: string,
    format: FormatExport,
  ): Promise<{ lignes: number; taille: number }>;
  /** Produit, journalise (append-only + audit), rend le contenu. */
  generer(
    cabinetTenantId: string,
    clientTenantId: string | null,
    du: string,
    au: string,
    format: FormatExport,
  ): Promise<ExportGenere>;
  historique(cabinetTenantId: string): Promise<ExportRecent[]>;
  /** Les écritures comptabilisées d'un client sur une période, avec leur dernier lot. */
  ecrituresALexporter(
    cabinetTenantId: string,
    clientTenantId: string,
    du: string,
    au: string,
  ): Promise<EcritureALExporter[]>;
  constats(
    cabinetTenantId: string,
    clientTenantId: string,
    du: string,
    au: string,
  ): Promise<ConstatsDExport>;
  /** Le fichier des écritures cochées, inscrit sous le numéro de lot suivant. */
  genererLot(
    cabinetTenantId: string,
    clientTenantId: string,
    du: string,
    au: string,
    format: FormatDeLot,
    ecritures: string[],
    formatDImportId?: string | null,
    /** Le même tableau en classeur Excel (.xlsx) plutôt qu'en texte. */
    classeur?: boolean,
  ): Promise<ExportGenere & { numero: number; lot: string }>;
  /** Ce que le lot sortirait, avec ses contrôles, sans rien inscrire. */
  apercuDuLot(
    cabinetTenantId: string,
    clientTenantId: string,
    du: string,
    au: string,
    format: FormatDeLot,
    ecritures: string[],
    formatDImportId?: string | null,
  ): Promise<ApercuDeLot>;
  /** Les formats d'import du cabinet, et les champs qu'une colonne peut porter. */
  formatsDImport(cabinetTenantId: string): Promise<FormatDImport[]>;
  champsDImport(locale: string): Promise<ChampDImport[]>;
  /** Crée (`id` nul) ou modifie un format d'import ; rend son identifiant. */
  enregistrerFormatDImport(
    cabinetTenantId: string,
    format: Omit<FormatDImport, "id"> & { id: string | null },
  ): Promise<string>;
  archiverFormatDImport(id: string): Promise<void>;
  /** Les lots d'un client, du plus récent au plus ancien. */
  lots(cabinetTenantId: string, clientTenantId: string): Promise<LotDEcritures[]>;
  /**
   * Le fichier d'un lot, reconstruit : aucun lot nouveau. `identique` dit s'il a la même
   * empreinte que le fichier d'origine ; `ancienneNumerotation`, s'il portait encore le rang de
   * chaque écriture dans sa période.
   */
  retelechargerLot(
    cabinetTenantId: string,
    lotId: string,
  ): Promise<ExportGenere & { identique: boolean; ancienneNumerotation: boolean }>;
  /** L'issue de l'import : tout accepté, sauf les écritures rejetées, avec leur motif. */
  confirmerImport(
    lotId: string,
    rejetees: string[],
    motif: string | null,
  ): Promise<{ deja: boolean }>;
  /**
   * Les contacts (tiers) d'un lot, dans le fichier que son logiciel importe : en classeur quand
   * le lot l'est.
   */
  contactsDuLot(cabinetTenantId: string, lotId: string): Promise<ExportGenere>;
  logicielsComptables(locale: string): Promise<LogicielComptable[]>;
  /** Les natures de journal et leur libellé dans la langue demandée. */
  naturesDeJournal(locale: string): Promise<Array<{ code: string; libelle: string }>>;
  /** Le logiciel de chaque dossier suivi, au jour dit. */
  logicielsDesDossiers(cabinetTenantId: string, jour: string): Promise<LogicielDuDossier[]>;
  /** Le plan du logiciel d'un dossier, ou de tous les clients (`null`), au jour dit. */
  planDuLogiciel(
    cabinetTenantId: string,
    clientTenantId: string | null,
    jour: string,
  ): Promise<PlanDuLogiciel>;
  /**
   * Sans client : le mode du plan (un logiciel pour tous, ou `null` pour un plan par client).
   * Avec un client : son logiciel, à partir de `effetLe`.
   */
  choisirLeLogiciel(
    cabinetTenantId: string,
    clientTenantId: string | null,
    logiciel: string | null,
    effetLe: string,
  ): Promise<void>;
  /**
   * Importe les comptes ou les journaux exportés du logiciel (classeur ou CSV, en base 64).
   * Sans nature, le fichier la dit : des codes tout en chiffres sont des comptes.
   */
  importerLePlan(
    cabinetTenantId: string,
    clientTenantId: string | null,
    nature: "compte" | "journal" | null,
    nomDeFichier: string,
    contenuBase64: string,
  ): Promise<PlanImporte>;
  /** Les codes d'une nature dans une version du plan importé. */
  codesDuLogiciel(referentielId: string, nature: "compte" | "journal"): Promise<CodeDuLogiciel[]>;
  choisirUnCode(
    referentielId: string,
    nature: "compte" | "journal",
    codeMalica: string,
    codeLogiciel: string,
  ): Promise<void>;
}

// ------------------------------------------------------------------ conseil
/** Un article sur lequel une réponse de conseil s'appuie, tel qu'il a été transmis. */
export interface SourceCitee {
  corpus: string;
  numero: string;
  validFrom: string | null;
  validTo: string | null;
  langue: string | null;
}

/**
 * en_attente : Malica a retenu sa réponse et la remet au cabinet ·
 * repondue : elle l'a envoyée seule, au-dessus du seuil, cabinet en copie ·
 * approuvee · corrigee · ecartee : ce que le cabinet en a décidé.
 */
export type StatutArbitrage = "en_attente" | "repondue" | "approuvee" | "corrigee" | "ecartee";
export type DecisionArbitrage = "approuvee" | "corrigee" | "ecartee";

/** Une question de conseil d'un client mandaté, et ce que Malica en a proposé. */
export interface Arbitrage {
  id: string;
  tenantId: string;
  client: string | null;
  cabinetTenantId: string;
  conversationId: string | null;
  messageId: string | null;
  /** L'adresse de la personne qui a demandé, figée à la création. */
  demandeur: string | null;
  question: string;
  reponseProposee: string;
  sources: SourceCitee[];
  /** La certitude déclarée par Malica, 0..1. */
  certitude: number;
  /** Pourquoi elle la remet — dans ses mots. */
  doute: string | null;
  canal: string;
  /** Le sujet en quelques mots, posé à la création : c'est ce qui compte les sujets qui reviennent. */
  theme: string | null;
  /** La langue du client : la réponse du cabinet lui parvient dans celle-là. */
  langue: string;
  statut: StatutArbitrage;
  reponseCabinet: string | null;
  articleCabinet: string | null;
  decideLe: string | null;
  createdAt: string;
}

export interface StatistiquesConseil {
  totaux: {
    enAttente: number;
    repondues: number;
    approuvees: number;
    corrigees: number;
    ecartees: number;
    plusAncienneEnAttente: string | null;
  };
  parClient: Array<{
    tenantId: string;
    client: string | null;
    questions: number;
    enAttente: number;
    repondues: number;
    approuvees: number;
    corrigees: number;
    ecartees: number;
    dernierSujet: string | null;
    derniereLe: string | null;
  }>;
  sujets: Array<{ theme: string; questions: number }>;
}

/** Une édition du corpus : les articles d'un corpus entrés en vigueur le même jour. */
export interface EditionDuCorpus {
  corpus: string;
  nom: string | null;
  famille: string | null;
  validFrom: string;
  articles: number;
  modifiePar: string | null;
  jort: string | null;
  langue: string | null;
}

/** Ce que Malica doit savoir d'un dossier avant de répondre à son client. */
export interface ContexteConseil {
  cabinetId: string | null;
  cabinetNom: string | null;
  seuil: number | null;
  appelantMembre: boolean;
  /** Les domaines que la comptabilité peut recevoir ; tout autre reste à la personne. */
  domainesPartages: string[];
}

/** Ce qu'un texte postérieur a changé à un article. */
export interface ChangementDUnTexte {
  corpus: string;
  numero: string;
  effetLe: string | null;
  /** L'effet est postérieur au jour demandé. */
  aVenir: boolean;
  phrase: string;
}

/** Un article du corpus ouvert dans la version qui vaut au jour dit, partie par partie. */
export interface TexteDuCorpus {
  passage: {
    texte: string;
    langue: string;
    validFrom: string | null;
    validTo: string | null;
    lecture?: { changements: ChangementDUnTexte[] } | null | undefined;
  };
  partie: number;
  parties: number;
}

export interface CorpusRepository {
  ouvrirLeTexte(q: {
    jurisdiction: string;
    corpus: string;
    numero: string;
    jour: string;
    partie?: number;
  }): Promise<TexteDuCorpus | null>;
}

/** Le solde des questions à Malica (`public.questions_etat`). Aucun prix : l'application la lit aussi. */
export type EtatDesQuestions =
  /** La plateforme : rien n'est décompté. */
  | { payeur: "plateforme" }
  | {
      payeur: "societe" | "comptabilite";
      restantes: number;
      /** Ce que le payeur a eu ce mois, ou en tout pendant l'essai ; 0 : les questions sont fermées. */
      sur: number;
      essai: boolean;
      parMois: number;
      /** Le jour où les questions du mois reviennent ; `null` : rien ne revient chaque mois. */
      reprise: string | null;
      /** Des lots sont en vente pour cette société. */
      lots: boolean;
      /** Les offres qui donnent des questions ; `null` pour une comptabilité. */
      offres: { libelle: string; questions: number }[] | null;
    };

export interface ConseilRepository {
  /** La file du cabinet : ce qui attend d'abord. `statut` la restreint. */
  file(cabinetTenantId: string, statut?: StatutArbitrage | null): Promise<Arbitrage[]>;
  lire(id: string): Promise<Arbitrage | null>;
  /**
   * Le geste du cabinet. `message` est ce que le client lira dans son fil,
   * composé dans SA langue ; absent, rien ne part.
   */
  decider(
    id: string,
    decision: DecisionArbitrage,
    reponse?: string | null,
    article?: string | null,
    message?: string | null,
  ): Promise<Arbitrage>;
  contexte(pmeTenantId: string): Promise<ContexteConseil>;
  /** Le solde des questions à Malica, pour qui paie celle qu'on poserait sur ce dossier. */
  questions(tenantId: string): Promise<EtatDesQuestions>;
  statistiques(cabinetTenantId: string): Promise<StatistiquesConseil>;
  /** Les éditions du corpus de cette juridiction, la plus récente en tête. */
  veille(jurisdiction: string, limite?: number): Promise<EditionDuCorpus[]>;
  /** Les noms des corpus, pour écrire « code de la TVA » et non son sigle. */
  nomsDesCorpus(codes: string[]): Promise<Record<string, string>>;
}

// ------------------------------------------------- charges par famille (PME)
export interface ChargeFamille {
  code: string;
  label: string;
  ordinal: number;
  isFallback: boolean;
}

export interface AnomalyThresholdRow {
  code: string;
  minPeriods: number;
  deviationRatio: string;
  minAmount: string;
}

export interface PieceArticle {
  pieceId: string;
  ordinal: number;
  designation: string;
  quantity: string | null;
  unitPriceHt: string | null;
  unitPriceTtc: string | null;
  totalHt: string | null;
  familleCode: string;
  familleSource: string;
  /** Les mots de la personne, quand aucune famille du pack ne convenait. */
  natureLibre?: string | null;
  period: string;
  documentDate: string | null;
  citationField: string | null;
  /** Une citation par champ : un montant sans citation n'est pas affiché (R2). */
  citationQuantity: string | null;
  citationUnitPriceHt: string | null;
  citationUnitPriceTtc: string | null;
  citationTotalHt: string | null;
  /**
   * D'où vient le montant : la lecture (cité, R2), ou l'écriture que le
   * cabinet a prise en charge — il décide, et son montant s'affiche sans
   * citation (1er novembre 2026).
   */
  source: "lecture" | "cabinet";
}

export interface ChargeQuestionRow {
  id: string;
  period: string;
  familleCode: string;
  observed: string;
  baseline: string;
  deviationRatio: string;
  thresholdCode: string;
  answer: "exceptionnel" | "a_verifier" | null;
  answeredAt: string | null;
  /**
   * Qui a répondu : le dossier lui-même, ou son cabinet.
   *
   * « Exceptionnel » dit par le dirigeant est une déclaration ; dit par
   * l'expert, c'est un avis professionnel. Sans ce mot, l'écran ne peut pas
   * faire la différence, et la réponse arrive anonyme.
   */
  answeredSide: "pme" | "cabinet" | null;
}

/**
 * Ce qui attend sa date, et n'entre donc dans aucun mois.
 *
 * ================================================================= POURQUOI
 *
 * Depuis le 5 octobre 2026, une pièce dont la date n'a pas été lue n'est plus
 * rangée au mois du scan : sa période reste vide (R4, aucun repli implicite).
 *
 * Corriger cela crée un devoir, sinon la correction est pire que le défaut :
 * ces pièces sortaient d'un faux total, elles ne doivent pas tomber dans un
 * silence. Un montant qu'on retire d'un écran doit apparaître ailleurs, nommé,
 * avec le geste qui le débloque — ici : saisir la date.
 */
export interface ChargesEnAttenteDeDate {
  /** Nombre d'articles dont la pièce n'a pas de date lue. */
  articles: number;
  /** Nombre de pièces distinctes concernées : c'est ce que la personne compte. */
  pieces: number;
  /**
   * Total HT en attente, dans la devise du dossier, pour que l'écart avec le
   * total du mois s'explique. Sans les pièces en devise sans cours.
   */
  totalHt: string | null;
  /** Les pièces qui attendent leur date ET leur cours : comptées, hors du total. */
  piecesSansCours: number;
}

/** La nature d'une ligne d'achat, et d'où elle vient (`public.natures_de_l_achat`). */
export interface NatureDUneLigne {
  /** L'ordinal de l'article ; 0 : la pièce entière, lue sans articles. */
  ordinal: number;
  designation: string | null;
  /** La famille retenue ; celle de repli quand personne ne sait. */
  famille: string;
  /** Une personne, une règle du pack, l'habitude de ce fournisseur, ou rien (`repli`). */
  source: "personne" | "regle" | "habitude" | "repli";
  /** Qui l'a choisie, quand c'est une personne. */
  origine: "societe" | "cabinet" | null;
  /** Les mots de la personne, quand aucune famille ne convenait : le compte reste à choisir. */
  libre: string | null;
  /** La comptabilité la retient pour les prochaines factures de ce fournisseur. */
  pourLeFournisseur: boolean;
  /** Pourquoi un bien au-dessus du seuil passe en charge, tel qu'une personne l'a écrit. */
  motif?: string | null;
  /** La ligne nomme un bien ; au-dessus du seuil, le passer en charge demande un motif. */
  bien?: {
    auDessus: boolean;
    /** Plusieurs biens, chacun sous le seuil, qui le dépassent ensemble. */
    lot?: boolean;
  } | null;
  /** Gardé à l'actif, le lot a une seule fiche ; sinon, une par bien. */
  enLot?: boolean;
  /**
   * Trois familles au plus, la plus probable d'abord ; les quatre natures possibles d'un bien.
   * Vide quand la nature est connue.
   */
  proposees: Array<{ famille: string; raison: "fournisseur" | "bien" | "mots" | "dossier" }>;
}

/** La nature d'un article vendu ; `designation` nulle : la pièce entière, lue sans articles. */
export interface NatureDUnArticleVendu {
  designation: string | null;
  /** Nulle : personne ne sait, son compte est à choisir. */
  nature: string | null;
  /** La comptabilité, un motif du référentiel, ou ce qu'elle a retenu pour cet article. */
  source: "personne" | "regle" | "habitude" | null;
  /** Elle se propose aux prochaines ventes du même article. */
  pourLArticle: boolean;
}

export interface NaturesDeLaVente {
  lignes: NatureDUnArticleVendu[];
  /** Les natures du pack et leur compte dans ce dossier, la plus utilisée d'abord. */
  natures: Array<{ code: string; libelle: string; compte: string; laPlusUtilisee: boolean }>;
}

export interface NaturesDeLAchat {
  /** Le nom de qui a émis la pièce, corrigé s'il l'a été. */
  fournisseur: string | null;
  lignes: NatureDUneLigne[];
  /** Les natures du pack en vigueur à la date de la pièce, avec leur compte. */
  natures: Array<{
    code: string;
    libelle: string;
    compte: string | null;
    /** La nature qui passe un bien en charge. */
    bienEnCharge?: boolean;
    /** La nature qui garde un bien à l'actif. */
    bienALActif?: boolean;
  }>;
}

/** Un bien d'un achat inscrit, et ses fiches d'immobilisation. */
export interface BienDeLAchat {
  ordinal: number;
  designation: string;
  /** La catégorie d'immobilisation, dans la langue de la personne. */
  categorie: string;
  nombre: number;
  /** Sa part de l'écriture ; nulle quand elle ne se partage pas : la fiche se crée à la main. */
  valeur: string | null;
  devise: string;
  enLot: boolean;
  /** Les fiches déjà créées. */
  fiches: number;
}

export interface ChargesRepository {
  /** Les familles de charges du pack, libelle traduit. */
  familles(packId: string, locale?: string): Promise<ChargeFamille[]>;
  anomalyThreshold(packId: string, code: string): Promise<AnomalyThresholdRow | null>;
  articles(tenantId: string, fromPeriod: string, toPeriod: string): Promise<PieceArticle[]>;
  /**
   * La nature choisie pour une ligne d'achat : une famille du pack, ou les mots de la personne
   * (`libre`) quand aucune ne convient. L'ordinal est celui de l'article ; 0 vaut pour toute la
   * pièce. La comptabilité du dossier peut la retenir pour les prochaines factures du même
   * fournisseur. La société l'indique tant que sa comptabilité ne l'a pas choisie.
   */
  classer(
    pieceId: string,
    ordinal: number,
    famille: string | null,
    options?: { libre?: string; pourLeFournisseur?: boolean; motif?: string; enLot?: boolean },
  ): Promise<{ id: string }>;
  /** Ce qui est retenu pour chaque ligne d'un achat, et ce que Malica propose quand rien ne l'est. */
  naturesDeLAchat(pieceId: string, locale?: string): Promise<NaturesDeLAchat>;
  /** Les biens d'un achat inscrit à l'actif ; vide tant que l'écriture n'est pas inscrite. */
  biensDeLAchat(pieceId: string, locale?: string): Promise<BienDeLAchat[]>;
  /** Crée les fiches d'un bien : une par bien, ou une pour le lot. Rend leur nombre. */
  immobiliserLAchat(pieceId: string, ordinal: number, miseEnService: string): Promise<number>;
  enAttenteDeDate(tenantId: string): Promise<ChargesEnAttenteDeDate>;
  /**
   * Les articles d'une pièce en devise sans cours de change (31 octobre
   * 2026) : hors de tout total, comptés ici, avec leurs devises.
   */
  enAttenteDeCours(
    tenantId: string,
  ): Promise<{ articles: number; pieces: number; devises: string[] }>;
  questions(tenantId: string): Promise<ChargeQuestionRow[]>;
  answer(input: {
    tenantId: string;
    period: string;
    familleCode: string;
    observed: string;
    baseline: string;
    deviationRatio: string;
    thresholdCode: string;
    packVersionId: string;
    answer: "exceptionnel" | "a_verifier";
  }): Promise<string>;
}

// ------------------------------------------------------------------ honoraires
/**
 * Un mandat d'honoraires ouvert : mode, fréquence, jour, barème, délai,
 * couverture. Un mandat ne se corrige pas — on le clôt et on en ouvre un
 * autre, daté.
 */
export interface MandatHonoraires {
  id: string;
  clientTenantId: string;
  clientName: string;
  /** forfait | temps | mixte */
  mode: string;
  /** mensuelle | trimestrielle | annuelle */
  frequence: string;
  jourFacturation: number;
  /** Chaîne décimale, ou rien quand le mode ne porte pas de forfait. */
  forfait: string | null;
  tauxHoraire: string | null;
  /** Jours après l'émission ; saisi par le cabinet, jamais supposé. */
  delaiPaiementJours: number;
  /** Les prestations couvertes, telles que le cabinet les nomme. */
  couverture: string[];
  validFrom: string;
  /** La prochaine date d'émission, dérivée en base ; rien si le mandat est clos. */
  prochaine: string | null;
}

/** Une ligne telle que l'expert la saisit : aucun total, la base le déduit. */
export interface LigneHonorairesSaisie {
  libelle: string;
  quantite: string;
  prixUnitaire: string;
}

export interface LigneHonoraires extends LigneHonorairesSaisie {
  id: string;
  ordre: number;
  /** Déduit en base : quantité × prix unitaire. */
  montantHt: string;
}

/**
 * Une facture d'honoraires. Brouillon, elle se réécrit ; émise, elle prend
 * son numéro et se fige — elle s'encaisse, ou s'annule par un avoir.
 */
export interface FactureHonoraires {
  id: string;
  tenantId: string;
  clientTenantId: string;
  clientName: string;
  mandatId: string | null;
  /** H-AAAA-NNNN, attribué à l'émission ; rien pour un brouillon. */
  numero: string | null;
  periodeDu: string;
  periodeAu: string;
  /** brouillon | emise | payee | annulee */
  statut: string;
  /** Le code du taux du pack, et le taux photographié à l'établissement. */
  tauxTvaCode: string;
  tauxTva: string;
  totalHt: string;
  totalTva: string;
  /** Les droits fixes du pack (timbre), et leur nom. */
  droitsFixes: string;
  droitsLibelle: string | null;
  totalTtc: string;
  /** La somme des encaissements, faite en base : de l'argent, jamais une retenue. */
  encaisse: string;
  /** Ce que le client a retenu à la source en réglant. */
  retenu: string;
  /** Le total moins l'argent reçu et les retenues. */
  reste: string;
  /** L'argent reçu d'une note annulée, moins ce qui a été rendu. */
  aRendre: string;
  /** Une retenue est inscrite, son certificat n'est pas encore là. */
  certificatAttendu: boolean;
  devise: string;
  emiseLe: string | null;
  /** Émission + délai du mandat, figée à l'émission. */
  echeanceLe: string | null;
  payeeLe: string | null;
  annuleeLe: string | null;
  /** La facture que cet avoir annule. */
  avoirDe: string | null;
  createdAt: string;
}

export interface EncaissementHonoraires {
  id: string;
  montant: string;
  encaisseLe: string;
  /** virement | cheque | especes | carte | autre */
  moyen: string;
  reference: string | null;
}

export interface EncaissementDuMois extends EncaissementHonoraires {
  factureId: string;
  numero: string | null;
  clientName: string;
}

/** Un encaissement dans le dossier d'une note : avec ce que le client a retenu. */
export interface EncaissementDeLaNote extends EncaissementHonoraires {
  /** famille : ir (impôt) | tva */
  retenues: Array<{ famille: string; taux: string; assiette: string; montant: string }>;
  certificat: { reference: string; le: string } | null;
}

/** Le règlement d'une note avant de l'inscrire, calculé en base. */
export interface ReglementHonoraires {
  regle: string;
  argent: string;
  retenues: Array<{
    code: string;
    famille: string;
    taux: string;
    assiette: string;
    montant: string;
  }>;
  /** Les retenues que ce client peut opérer au jour du paiement ; vide s'il n'en opère pas. */
  possibles: Array<{
    code: string;
    famille: string;
    taux: string;
    libelle: string;
    parDefaut: boolean;
  }>;
}

/** Une mention que le pack exige sur une facture — lue, jamais écrite dans le code. */
export interface MentionDuPack {
  code: string;
  label: string;
  mandatory: boolean;
  legalReference: string | null;
}

export interface FactureHonorairesDossier extends FactureHonoraires {
  /** Les deux parties : les fiches du jour pour un brouillon, celles que la note a figées ensuite. */
  cabinet: { name: string; legalId: string | null; adresse: string | null };
  /** statut : professionnel | public | particulier | non_etabli */
  client: { name: string; legalId: string | null; adresse: string | null; statut: string };
  /** La note que cet avoir annule. */
  origine: { numero: string; emiseLe: string } | null;
  /** Ce qui manque au brouillon : une clé du dictionnaire, et si l'émission s'y refuse. */
  manques: Array<{ cle: string; bloque: boolean }>;
  mandat: {
    mode: string;
    frequence: string;
    delaiPaiementJours: number;
    couverture: string[];
    forfait: string | null;
    tauxHoraire: string | null;
  } | null;
  lignes: LigneHonoraires[];
  encaissements: EncaissementDeLaNote[];
  /** L'argent rendu au client après un avoir. */
  remboursements: Array<{
    id: string;
    montant: string;
    renduLe: string;
    moyen: string;
    reference: string | null;
  }>;
  mentions: MentionDuPack[];
}

/** La synthèse d'un mois, entièrement sommée en base. */
export interface SyntheseHonoraires {
  mois: string;
  devise: string;
  factureHt: string;
  factureTtc: string;
  /** Les notes émises, sans les avoirs. */
  nbFactures: number;
  nbAvoirs: number;
  encaisse: string;
  nbEncaissements: number;
  /** Ce que les clients ont retenu à la source dans le mois. */
  retenu: string;
  /** L'argent de notes annulées, pas encore rendu, et leur nombre. */
  aRendre: string;
  nbARendre: number;
  resteDu: string;
  nbOuvertes: number;
  enRetard: string;
  nbRetard: number;
  /** Reçu dans le mois pour les notes du mois, sur leur total ; rien sans note en vigueur. */
  tauxEncaissement: string | null;
  nbBrouillons: number;
}

export interface HonorairesRepository {
  /**
   * Les notes d'honoraires sont-elles allumées à la tour ? Éteintes, l'écran
   * ne montre ni facture ni trésorerie d'honoraires, et le serveur refuse de
   * créer, d'émettre ou d'encaisser (`refus.honoraires.notes_eteintes`). Le
   * mandat et son forfait ne s'éteignent pas.
   */
  notesOuvertes(): Promise<boolean>;
  mandats(cabinetTenantId: string): Promise<MandatHonoraires[]>;
  /** Clôt le mandat ouvert du client, s'il existe, et en ouvre un autre. */
  definirMandat(input: {
    cabinetTenantId: string;
    clientTenantId: string;
    mode: string;
    frequence: string;
    jourFacturation: number;
    forfait: string | null;
    tauxHoraire: string | null;
    delaiPaiementJours: number;
    couverture: string[];
  }): Promise<{ id: string }>;
  /**
   * Le mandat type, pour les seuls clients sans mandat en cours ni à venir. La base rend ceux
   * qu'elle a dotés, et ceux qu'elle a laissés tels quels avec sa raison : `mandat_existant`,
   * ou une clé de refus.
   */
  appliquerMandatType(input: {
    cabinetTenantId: string;
    clientTenantIds: string[];
    forfait: string;
  }): Promise<{ faits: string[]; passes: Array<{ client: string; raison: string }> }>;
  cloreMandat(id: string): Promise<{ id: string }>;
  factures(
    cabinetTenantId: string,
    filtres?: { mois?: string | null; statut?: string | null; clientTenantId?: string | null },
  ): Promise<FactureHonoraires[]>;
  encaissements(cabinetTenantId: string, mois: string): Promise<EncaissementDuMois[]>;
  facture(id: string): Promise<FactureHonorairesDossier | null>;
  creerBrouillon(input: {
    cabinetTenantId: string;
    clientTenantId: string;
    periodeDu: string;
    periodeAu: string;
    tauxTvaCode: string;
    lignes: LigneHonorairesSaisie[];
  }): Promise<{ id: string }>;
  modifierBrouillon(input: {
    id: string;
    periodeDu: string;
    periodeAu: string;
    tauxTvaCode: string;
    lignes: LigneHonorairesSaisie[];
  }): Promise<{ id: string }>;
  supprimerBrouillon(id: string): Promise<boolean>;
  /** Numérote, fige, journalise. */
  emettre(id: string): Promise<{ id: string; numero: string }>;
  encaisser(input: {
    factureId: string;
    montant: string;
    encaisseLe: string;
    moyen: string;
    reference: string | null;
    retenues?: Array<{ code: string; assiette: string }>;
    certificat?: { reference: string; le: string } | null;
  }): Promise<{ id: string; encaisse: string; soldee: boolean }>;
  /** Ce que le client peut retenir au jour du paiement, et l'argent qui reste à recevoir. */
  calculerReglement(input: {
    factureId: string;
    encaisseLe: string;
    regle: string | null;
    retenues: Array<{ code: string; assiette: string | null }>;
    locale: string;
  }): Promise<ReglementHonoraires>;
  /** Le certificat d'une retenue, arrivé après l'encaissement. */
  recevoirCertificat(input: {
    encaissementId: string;
    reference: string;
    le: string;
  }): Promise<{ id: string }>;
  /** L'argent rendu au client d'une note réglée puis annulée. */
  rendre(input: {
    factureId: string;
    montant: string;
    renduLe: string;
    moyen: string;
    reference: string | null;
  }): Promise<{ id: string; aRendre: string }>;
  /** Entreprise, organisme public, particulier ou client étranger : daté, en ajout seul. */
  qualifierLeClient(input: {
    cabinetTenantId: string;
    clientTenantId: string;
    statut: string;
  }): Promise<{ id: string }>;
  /** Crée l'avoir négatif et annule la facture. */
  avoir(id: string): Promise<{ id: string; numero: string }>;
  synthese(cabinetTenantId: string, mois: string): Promise<SyntheseHonoraires>;
}

/* ============================================================================
 * Les signalements — ce que la personne envoie volontairement quand quelque
 * chose n'a pas marché. Un geste, avec où, sur quel appareil, quelle version ;
 * jamais une image, un montant, un texte de pièce.
 * ========================================================================= */

export interface SignalementSaisie {
  tenantId?: string | null;
  /** « coque-android/0.3.1 », « web/0.3.1 » — ce que la coque dit d'elle. */
  versionClient: string;
  /** Le navigateur ou l'appareil, tel qu'il se présente. */
  appareil?: string | null;
  /** L'écran d'où le signalement part. */
  ou?: string | null;
  message: string;
  pile?: string | null;
  pieceId?: string | null;
}

export interface SignalementsRepository {
  deposer(saisie: SignalementSaisie): Promise<{ id: string; creeLe: string }>;
}

/**
 * Le journal des pannes survenues sur l'appareil de quelqu'un.
 *
 * Il existe parce qu'une panne qu'on ne peut pas relire n'existe pas : le
 * 13 octobre 2026, « Generer le recu » ne faisait rien, et la raison etait
 * perdue deux fois — un message affiche hors ecran, et un journal qui ne
 * tourne qu'en developpement.
 *
 * On n'y verse QUE des pannes : l'endroit du code, le message, la pile, la
 * version et la plateforme. Aucune charge utile, aucune valeur de piece.
 */
export interface JournalRepository {
  /** Inscrire une panne. Rend l'identifiant de la trace. */
  consigner(input: {
    tenantId: string;
    ou: string;
    message: string;
    pile?: string | null;
    version?: string | null;
    plateforme?: string | null;
  }): Promise<string>;
  /**
   * Inscrire une panne vue hors de tout dossier (invitation, cabinet, tour) :
   * où, le code, un détail expurgé et court. Bornée par la base ; `inscrite`
   * vaut faux au-delà de la borne, sans lever.
   */
  consignerHorsDossier(input: {
    ou: string;
    code: string;
    detail?: string | null;
    version?: string | null;
    plateforme?: string | null;
  }): Promise<{ inscrite: boolean }>;
  /**
   * Les étapes que l'appareil a vécues hors de toute requête (capture, file
   * hors ligne, synchronisation, affichage), par lots de cinquante au plus.
   * Elles vont au journal d'observabilité, pas à celui des pannes.
   */
  etapes(lot: readonly EtapeDeLAppareil[]): Promise<{ acceptees: number; ecartees: number }>;
}

/** Une étape de l'appareil : des identifiants et des scalaires courts, ni photo ni texte. */
export interface EtapeDeLAppareil {
  trace: string;
  /** `perte` : ce que l'appareil a dû laisser tomber, compté (`nombre`, `raison`). */
  etape: "capture" | "file_hors_ligne" | "synchronisation" | "affiche" | "perte";
  issue: "ok" | "refus" | "erreur" | "ignore";
  /** Ce qui fait « la même étape » : un renvoi de la même clé est une répétition. */
  cle: string;
  /** ISO 8601. */
  debut: string;
  dureeMs?: number | null;
  piece?: string | null;
  detail?: Readonly<Record<string, string | number | boolean | null>>;
}

/** Un règlement à inscrire depuis une ligne du relevé, avec ce que la comptabilité en a qualifié. */
export interface ReglementAInscrire extends PartDeLaLigne {
  /** La retenue à la source ; absente, rien n'est déclaré. */
  qualification?: QualificationDeRetenue;
}

/** Les factures qu'une ligne du relevé règle. */
export interface ReglementsDUneLigne {
  ligneId: string;
  /** L'opération bancaire de la ligne : elle dit le moyen du règlement. */
  operation: string | null;
  /** La ligne portait une écriture : elle est contre-passée d'abord. */
  corrige: boolean;
  reglements: ReglementAInscrire[];
}

/** Une ligne de l'ecriture d'un reglement, telle que le Socle la rend. */
export interface LigneDeReglementLue {
  account_code: string;
  libelle: string;
  debit: string;
  credit: string;
  /**
   * Ce que la ligne fait bouger : l'argent, la dette au fournisseur ou la créance sur le
   * client. Null pour une retenue, un effet, ou un compte que le Socle ne reconnaît pas.
   */
  role: "tresorerie" | "fournisseur" | "client" | null;
}

/**
 * Ce que le Socle propose pour un reglement, ou la raison de son refus.
 *
 * Le refus est une PHRASE, pas un silence : un reglement annule, un « pas
 * encore paye », une piece dont le sens n'est pas tranche. L'ecran la rend
 * telle quelle.
 */
export type PropositionDeReglement =
  | {
      ok: true;
      /** L'écriture vivante qui inscrit déjà ce règlement, s'il y en a une. */
      inscrite: { ecritureId: string } | null;
      ecriture: {
        journal: string;
        dateEcriture: string;
        devise: string;
        libelle: string;
        lignes: LigneDeReglementLue[];
      };
      /**
       * Ce que le règlement dit de la retenue à la source (19 octobre 2026) :
       * opérée (à quel taux, combien), due mais non opérée, ou sans objet.
       */
      tauxDisponibles: TauxDeRetenue[];
      /** Les taux de TVA, pour un fournisseur non établi (CTVA art. 19). Vide ailleurs. */
      tauxDeTva: TauxDeTva[];
      /** La facture porte une TVA : la retenir en plus la déduirait deux fois. */
      factureAvecTva: boolean;
      /** Le total de la facture et l'argent versé, dans la devise du règlement. */
      ttc: string | null;
      paye: string;
      /**
       * La retenue que la facture imprime, reconnue à un taux du référentiel :
       * l'écran du comptable la pré-remplit, il la qualifie toujours.
       */
      retenueLue: { code: string; assiette: string; montant: string } | null;
      retenue:
        | { cas: "a_confirmer" }
        | {
            cas: "operee";
            code: string;
            taux: string;
            libelle: string;
            montant: string;
            ttc: string;
            /** Une ou deux : un payeur public retient l'impôt ET une part de la TVA. */
            retenues: Array<{
              code: string;
              taux: string;
              libelle: string;
              famille: "ir" | "tva";
              /** Dans la devise du règlement ; `auJournal`, dans celle des livres. */
              montant: string;
              auJournal?: string;
              /** La TVA due à l'État pour un fournisseur non établi : le net versé n'en change pas. */
              tvaDue?: { deductible: boolean; auCout?: string };
            }>;
          }
        | { cas: "sans_objet" };
      /** La retenue que la facture imprime et que ce règlement n'a pas gardée ; null sinon. */
      retenueNonGardee: string | null;
      /** Un règlement en devise : les deux cours. Null dans la devise du dossier. */
      change: ChangeDUnReglement | null;
    }
  /** `coursASaisir` : il ne manque que le cours du jour du règlement ; celui de la facture se lit à côté. */
  | {
      ok: false;
      /** La clé du refus, et ses valeurs : l'écran la dit dans la langue de la personne. */
      raison: string;
      coursASaisir?: CoursASaisir;
      coursDeLaFacture?: ChangeDUnReglement["coursDeLaFacture"];
    };

/** Les deux cours d'un règlement en devise : celui de la facture inscrite, celui du jour payé. */
export interface ChangeDUnReglement {
  devise: string;
  versDevise: string;
  /** Le cours de l'écriture de la facture, pour une unité ; sa date si l'écriture la porte. */
  coursDeLaFacture: { taux: string; date: string | null };
  cours: { taux: string; unite: number; date: string; source: string };
  /** La dette de la facture, dans la devise des livres : celle des seuils de retenue. */
  detteTotale: string;
  /** Dans la devise des livres : positif, une perte ; négatif, un gain. */
  ecart: string;
  /**
   * Un exercice s'est clos entre la facture et le règlement, et la dette n'y a pas été réévaluée
   * (NC 15). L'écran le dit, la comptabilité tranche.
   */
  exerciceClosDepuis: boolean;
  /** La dette éteinte est celle de la dernière clôture, réévaluée. */
  reevaluee: boolean;
}

/** La réévaluation d'une facture en devise à la dernière clôture : à inscrire, ou inscrite. */
export interface ReevaluationDeCloture {
  dossier: string;
  cloture: string;
  sens: "facture_achat" | "facture_vente";
  devise: string;
  versDevise: string;
  /** Ce qui restait dû ce jour-là, dans la devise de la facture. */
  montantOrigine: string;
  /** Sa valeur dans les livres, avant et après ; `valeurApres` est nulle sans cours. */
  valeurAvant: string;
  valeurApres: string | null;
  cours: { taux: string; unite: number; date: string; source: string } | null;
  ecart: {
    montant: string;
    cas: "perte" | "gain";
    compteAuDebit: string;
    compteAuCredit: string;
  } | null;
  /** L'écriture vivante, si elle est inscrite. */
  ecritureId: string | null;
  /** Ce qui empêche de l'inscrire, ou de l'annuler si elle l'est : une clé du dictionnaire. */
  raison: string | null;
  coursASaisir: CoursASaisir | null;
}

/** Une facture en devise encore ouverte à la dernière clôture. */
export interface PieceAReevaluer {
  pieceId: string;
  /** Nulle quand la fiche fiscale ne dit pas la date de clôture : rien ne se réévalue sans elle. */
  cloture: string | null;
  devise: string;
  montant: string;
  tiers: string | null;
  reference: string | null;
}

// ------------------------------------------------------------------ abonnement
/**
 * Le forfait de l'appelant, tel que `public.mon_forfait()` le rend.
 *
 * ==================================================== LES NOMS SONT CEUX DE LA BASE
 *
 * `snake_case`, et aucun renommage : le dépôt d'API relaie la fonction telle
 * quelle (R3), et renommer ici obligerait à traduire deux fois — une fois
 * dans un sens, une fois dans l'autre, avec un écart possible entre les deux.
 *
 * Les `numeric` de PostgreSQL arrivent en CHAÎNES : `prix_mensuel_ht` n'est
 * donc pas un nombre, et ne doit jamais en devenir un ici. Les entiers, eux,
 * peuvent arriver en chaînes selon le pilote — d'où `number | string | null`.
 *
 * `null` partout sauf les lectures : c'est ce que la base rend à un
 * collaborateur, qui ne détient pas la licence. Ce n'est pas une panne, et
 * l'écran doit le dire autrement qu'un zéro.
 */
/** Le prix d'une place et d'une société au-delà de l'offre en cours, et ce qu'elle comprend. */
export interface PrixEnPlus {
  prix_siege_sup: string;
  prix_organisation_sup: string;
  sieges_inclus: number;
  organisations_incluses: number;
}

/** Ce que dit « Ajouter une société » avant le geste : la licence qui l'accueillerait. */
export interface SocieteEnPlusDevis {
  offre: string;
  organisations: number;
  organisations_incluses: number;
  prix_organisation_sup: string;
}

/**
 * La réponse de la base avant le geste : la licence d'accueil, ou le refus que la porte
 * opposerait — un titulaire dont aucune offre n'accueille une société de plus (20261228110000).
 */
export type SocieteEnPlusAccueil = SocieteEnPlusDevis | { offre_multisociete_requise: true };

export interface MonForfait {
  /** `basic` · `solo` · `team` · `premium` — un CODE, jamais traduit. */
  offre: string | null;
  statut: string | null;
  lectures_droit: number | string | null;
  lectures_consommees: number | string | null;
  lectures_restantes: number | string | null;
  /**
   * Vrai quand le reste est au plus la part d'alerte que la tour a réglée
   * (`plateforme.reglages_abonnement.alerte_lectures_part`). La base tranche ; l'écran lit.
   */
  lectures_basses?: boolean | null;
  organisations: number | string | null;
  sieges_occupes: number | string | null;
  sieges_inclus: number | string | null;
  sieges_max: number | string | null;
  /**
   * Ce que la société paie elle-même. Quand sa comptabilité a choisi
   * l'abonnement, c'est le seul complément d'une offre plus haute — `null`
   * s'il n'y en a pas : la société ne voit jamais ce que paie la comptabilité.
   */
  prix_mensuel_ht: string | null;
  /** Vrai pour le propriétaire principal, qu'un prix soit montré ou non. */
  titulaire: boolean | null;
  /** Le nom de la comptabilité qui a choisi l'abonnement ; `null` si la société paie seule. */
  pris_en_charge_par: string | null;
  /** Ce que Malica Office offre en ce moment, ou bientôt ; `null` sinon, et à qui n'est pas propriétaire. */
  offert?: OffertAuClient | null;
  /**
   * L'offre qui sert aujourd'hui : celle que Malica Office donne en entier, sinon `offre`, celle du
   * contrat. Les écrans nomment celle-ci ; ce qui se paie suit `offre`.
   */
  offre_servie?: string | null;
}

/** Un don de la plateforme : l'offre donnée (`null` : la sienne) et ses dates, comprises. */
export interface OffertAuClient {
  offre: string | null;
  nature: "duree" | "package" | "essai";
  du: string;
  au: string;
  commence: boolean;
}

/** Un siège occupé — une personne, sur une organisation de la licence. */
export interface SiegeDeLaLicence {
  user_id: string;
  nom: string | null;
  role: string;
  tenant_id: string;
  organisation: string;
  /** L'adresse du membre ; c'est elle qui le désigne quand il n'a pas de nom. */
  email: string | null;
  /**
   * Le propriétaire principal : le titulaire de la licence de la société lue
   * (`licence_sieges_de`). Absent de la lecture sans société (`licence_sieges_v`).
   */
  titulaire?: boolean;
}

/**
 * La place « Comptable interne » de la société (7.2) : comprise dans chaque
 * offre, hors des places payantes. Jamais un prix. `invitations` n'est rendu
 * qu'au propriétaire.
 */
export interface PlaceComptable {
  incluses: number;
  engagees: number;
  comptables: Array<{ userId: string; nom: string | null }>;
  invitations: Array<{ id: string; email: string; envoyeeLe: string; expiresAt: string }>;
}

/** Une organisation de la licence, et ce qu'elle a consommé ce mois-ci. */
/** Ce que la liste des sociétés montre de chacune (planche 4). */
export interface FicheDeSociete {
  tenantId: string;
  /** Le code de l'offre, `null` sans licence lisible. */
  offre: string | null;
  /** Le cabinet au mandat actif, `null` s'il n'y en a pas. */
  cabinet: string | null;
  /** Son identifiant : le dossier « Votre comptabilité » (planche 6) le regroupe. */
  cabinetId: string | null;
}

export interface OrganisationDeLaLicence {
  tenant_id: string;
  nom: string;
  lectures_consommees: number | string | null;
  /** L'appelant est-il titulaire de la licence ? Rendu quand la société ouverte est donnée. */
  titulaire?: boolean;
}

/**
 * L'abonnement — lu, jamais calculé.
 *
 * Ce port existait côté API depuis le 18 octobre et nulle part côté
 * navigateur : trois écrans redéclaraient chacun son interface et son propre
 * `creerDepotHttp("facturation")`, hors du point de composition unique — donc
 * hors du garde-fou qui confronte les ports au contrat.
 *
 * Aucun plafond ne se décide ici (R3) : `inviterSiege` délègue à la base, qui
 * refuse la place de trop, et le motif revient en CODE.
 */
export interface FacturationRepository {
  /**
   * Le forfait de l'organisation ouverte. `null` quand l'appelant n'est
   * rattaché à aucune licence. Sans organisation, la base ne répond que s'il
   * n'y a qu'une licence possible.
   */
  monForfait(tenantId?: string): Promise<MonForfait | null>;
  /** Le prix d'une place et d'une société en plus ; `null` à qui n'est pas titulaire. */
  mesPrixEnPlus(tenantId: string): Promise<PrixEnPlus | null>;
  /**
   * La licence qui accueillerait une société de plus ; `{ offre_multisociete_requise }` : la porte
   * refuserait (titulaire d'une offre à une société) ; `null` : elle aura sa propre licence.
   */
  societeEnPlusDevis(): Promise<SocieteEnPlusAccueil | null>;
  /** Les sièges vus depuis la société ouverte (`tenantId`) ; sans elle, ceux de mes licences. */
  sieges(tenantId?: string): Promise<SiegeDeLaLicence[]>;
  /** Les sociétés de la licence qui couvre la société ouverte, elle en tête. */
  organisations(tenantId?: string): Promise<OrganisationDeLaLicence[]>;
  /**
   * Les sociétés des licences qui couvrent plusieurs sociétés de l'appelant,
   * en un aller-retour : une licence n'est lue qu'une fois. Sans doublon.
   */
  organisationsDesSocietes(tenantIds: readonly string[]): Promise<OrganisationDeLaLicence[]>;
  /** Les sièges vus depuis plusieurs sociétés, en un aller-retour. Sans doublon. */
  siegesDesSocietes(tenantIds: readonly string[]): Promise<SiegeDeLaLicence[]>;
  /** L'offre et le cabinet de chaque société, en un appel (planche 4). Ni prix ni paiement. */
  fichesDesSocietes(tenantIds: readonly string[]): Promise<FicheDeSociete[]>;
  inviterSiege(email: string, tenantId: string): Promise<InvitationEnvoyee>;
  /**
   * Le propriétaire invite le comptable interne de sa société, sur la place
   * « comptable » comprise dans l'offre (7.2). La base refuse la place de trop.
   */
  inviterComptableInterne(email: string, tenantId: string): Promise<InvitationEnvoyee>;
  /** La place « comptable » de la société, et qui l'occupe ou l'attend. */
  placeComptable(tenantId: string): Promise<PlaceComptable>;
  /** `{ libere: false, motif }` tant qu'il reste des pièces à trancher. */
  libererPlace(
    tenantId: string,
    membre: string,
  ): Promise<{ libere: boolean; motif?: string; pieces: number }>;

  /**
   * Le nom de chaque offre en vigueur et ce qu'elle ouvre — SANS AUCUN PRIX.
   * C'est ce qu'un écran lit pour nommer une offre (« Team ») au lieu de
   * l'écrire en dur ; lisible partout, y compris dans la coque.
   */
  catalogueDesOffres(): Promise<OffreAuCatalogue[]>;
  /** La grille en vigueur, et ce qui empêcherait d'y passer (un CODE). */
  mesOffres(tenantId?: string): Promise<OffreDeLaGrille[]>;
  /** Le devis d'une montée : null pour une descente, pendant l'année, ou hors propriétaire principal. */
  monteeDevis(offre: string, tenantId?: string): Promise<DevisDeMontee | null>;
  /** Le TTC d'un HT, par la fiscalité de la facture ; `null` sans émetteur. */
  prixTtc(ht: string): Promise<PrixTtc | null>;
  /** Les lectures du mois dernier reportées sur celui-ci (déjà dans le droit). */
  monReport(tenantId?: string): Promise<{ report: number; actif: boolean } | null>;
  /** L'essai gratuit de la société, ou `null` si sa licence n'en a pas eu. */
  monEssai(tenantId: string): Promise<MonEssai | null>;
  /** Ce que la société doit et n'a pas encore payé, ou `null` (D7, D12). */
  monEcheance(tenantId: string): Promise<MonEcheance | null>;
  /**
   * Ce qui est en pause : la société au-delà de l'offre ou la place de l'appelant, au terme d'un
   * package offert par la tour, ou parce qu'elle attend d'être payée (`*_a_payer`) ; `null` sinon.
   * Tout reste gardé et reprend quand l'offre le comprend, ou au paiement.
   */
  maPause(
    tenantId: string,
  ): Promise<"societe" | "place" | "societe_a_payer" | "place_a_payer" | null>;
  /**
   * Le solde créditeur de l'appelant : de l'argent reçu en trop (un second paiement), gardé pour la
   * période suivante ou rendu par la tour ; `null` quand il n'y en a pas.
   */
  monSolde(): Promise<MonSolde | null>;
  /** L'année : en cours, ou proposée avec ce qui la ferme ; `null` hors propriétaire principal. */
  monAnnuel(tenantId?: string): Promise<MonAnnuel | null>;
  /**
   * Passer à l'année ; un refus revient en `refus.annuel.ferme?motif=<code>`. Rien ne se paie
   * à la souscription : l'année se paie à son début (`du`), avec le renouvellement (D7).
   */
  souscrireAnnuel(tenantId?: string): Promise<{ engagement: string; du: string }>;
  /** La fin de l'année en cours et le choix qu'elle ouvre ; `null` quand il n'y a rien à choisir. */
  monTermeAnnuel(tenantId?: string): Promise<MonTermeAnnuel | null>;
  /** Repartir pour un an au terme de l'année, ou revenir sur ce choix. Rien n'est débité. */
  repartirPourUnAn(oui: boolean, tenantId?: string): Promise<{ choisi: boolean; le: string }>;
  /**
   * Propriétaire principal seul ; un refus revient en `refus.forfait.empeche?motif=<code>&…`.
   * Une descente pendant une période payée d'avance ne change rien aujourd'hui : elle se
   * programme pour l'échéance (`descente`), ou s'annule quand on revient à l'offre en cours.
   */
  changerForfait(
    offre: string,
    tenantId?: string,
  ): Promise<{
    change: boolean;
    paiement: PaiementEnLigne | null;
    descente: DescenteProgrammee | { annulee: true; offre: string } | null;
  }>;
  /** La descente qui attend l'échéance payée, ou `null`. */
  maDescente(tenantId?: string): Promise<DescenteProgrammee | null>;
  /** Le titulaire revient sur sa descente : son offre reste. */
  annulerDescente(tenantId?: string): Promise<boolean>;
  /**
   * Résilier : le propriétaire principal seul ; effet à la fin de la période payée (CGV, art. 8),
   * le jour même sans période payée. Ni avoir ni remboursement : le client garde ce qu'il a payé.
   */
  resilierAbonnement(
    tenantId?: string,
  ): Promise<{ resiliee: boolean; immediate: boolean; effet_le: string }>;
  /**
   * La résiliation programmée (sa date d'effet, `appliquee` faux), ou celle d'une licence déjà
   * résiliée (`appliquee` vrai), pour le propriétaire principal ; sinon `null`.
   */
  maResiliation(tenantId?: string): Promise<{ effet_le: string; appliquee: boolean } | null>;
  /** Le titulaire revient sur une résiliation programmée : l'abonnement continue. */
  annulerResiliation(tenantId?: string): Promise<{ annulee: boolean; effet_le: string }>;
  /**
   * Réactiver une licence résiliée : une ancre neuve au jour de la réactivation, aucun jour d'arrêt
   * facturé ; `demande` est ce que la base rend à payer, ou `null`.
   */
  reactiverAbonnement(
    tenantId?: string,
  ): Promise<{ reactivee: boolean; le: string; demande: unknown }>;
  /** À qui la facture de ce paiement s'adressera, et si ses coordonnées sont complètes. */
  payeurDuPaiement(paiementId: string): Promise<PayeurDuPaiement>;

  paliersDeRecharge(): Promise<PalierDeRecharge[]>;
  mesRecharges(tenantId: string): Promise<RechargeDeLaLicence[]>;
  acheterRecharge(
    code: string,
    tenantId?: string,
  ): Promise<RechargeDeLaLicence & { paiement: PaiementEnLigne | null }>;

  /**
   * Retirer une recharge réservée et jamais payée. `retiree: false` : elle venait d'être payée, elle
   * reste et ses lectures sont là.
   */
  retirerRecharge(rechargeId: string): Promise<{ retiree: boolean }>;
  /** Les lots de questions à Malica en vente pour cette société, et les siens. */
  lotsDeQuestions(tenantId: string): Promise<LotsDeQuestions>;
  acheterLotDeQuestions(
    questions: number,
    tenantId: string,
  ): Promise<{ paiement: PaiementEnLigne | null }>;
  /** Les paiements en ligne de la licence (montées, recharges), et leur état. */
  mesPaiements(): Promise<PaiementEnLigne[]>;
  /** À l'ouverture de la page de paiement : le même paiement, ou celui qui porte le prix du jour. */
  paiementAJour(paiementId: string): Promise<{ paiement_id: string }>;
  /**
   * Tout ce que la licence a d'ouvert, payé d'un geste : le paiement à régler (le seul ouvert, ou le
   * règlement qui les porte tous — une facture, un timbre). Le propriétaire principal seul.
   */
  payerLaLicence(licenceId: string): Promise<PaiementEnLigne>;
  /** Par licence du propriétaire principal : ce qui est ouvert, et le total que le bouton paiera. */
  reglementsAPayer(): Promise<ReglementAPayer[]>;
  /** Les factures que l'appelant paie lui-même, et ce qu'il en reste à payer. */
  mesFactures(): Promise<FactureDuTitulaire[]>;
  /**
   * Une facture de la plateforme, de quoi l'imprimer : ses lignes et ses totaux sous la RLS de
   * l'appelant (le titulaire, le payeur, l'opérateur), l'en-tête (émetteur, banque, conditions,
   * noms de la devise) par `facturation.entete_de_facture`. Refus `refus.introuvable.facture`.
   */
  factureDetail(factureId: string): Promise<FactureDetaillee>;
  /** Préparer le paiement en ligne du reste dû d'une facture (en entier). */
  payerFacture(factureId: string): Promise<PaiementEnLigne>;
  /**
   * `ouvert: false` : aucun prestataire dans cet environnement — rien n'est réglé, et l'offre ne
   * change pas tant que l'argent n'est pas reçu.
   * `cgvId` : la version des CGV que le client a acceptée en cochant la case (CGV, art. 2) ;
   * la base refuse une version périmée, et toute page de paiement sans elle.
   */
  payerEnLigne(
    paiementId: string,
    moyen: string,
    cgvId: string,
  ): Promise<{ ouvert: boolean; lien: string | null; paiement: PaiementEnLigne }>;
  /** La page de choix : les moyens, leur logo, et s'ils sont payables ici. */
  moyensDePaiementEnLigne(locale: string): Promise<MoyensDePaiement>;
  /** Le prestataire est interrogé ; ce que dit le navigateur ne compte pas. */
  verifierPaiement(paiementId: string): Promise<PaiementEnLigne>;
  /** Le simulateur du staging seulement ; refusé partout ailleurs. */
  simulerPaiement(paiementId: string, decision: "paye" | "refuse"): Promise<PaiementEnLigne>;
  maRechargeAutomatique(tenantId: string): Promise<RechargeAutomatique>;
  reglerRechargeAutomatique(
    active: boolean,
    code: string | null,
    plafondMoisHt: string | null,
    tenantId?: string,
  ): Promise<{ active: boolean; palier: string | null; plafond_mois_ht: string | null } | null>;

  /** Un propriétaire : un dirigeant de plus, sur une place payée. */
  inviterProprietaire(email: string, tenantId: string): Promise<InvitationEnvoyee>;
  /** Le rôle de propriétaire principal passe à un propriétaire de la société. */
  transmettreLicence(tenantId: string, nouveau: string): Promise<{ licence: string | null }>;

  /** La comptabilité revendeur (20 octobre 2026). */
  offresDuCabinet(): Promise<OffreDuCabinet[]>;
  proposerAbonnement(cabinetId: string, clientId: string, offre: string): Promise<{ id: string }>;
  repondreAbonnement(
    accesId: string,
    accepte: boolean,
  ): Promise<{ acces_id: string; statut: string }>;
  abonnementsDuCabinet(cabinetId: string): Promise<AbonnementAttribue[]>;
  abonnementsPourMoi(tenantId: string): Promise<AbonnementPropose[]>;
  facturesDuCabinet(cabinetId: string): Promise<FactureDuCabinet[]>;
  /** Les relevés de la comptabilité : à régler d'abord, puis l'historique. */
  relevesDuCabinet(cabinetId: string): Promise<RelevesDuCabinet>;
  /** Montée sur-le-champ, descente à l'accord du dirigeant, proposition changée avant son arrivée. */
  changerOffreAbonnement(
    accesId: string,
    offre: string,
  ): Promise<{
    acces_id: string;
    effet: "immediat" | "accord_attendu" | "proposition" | "inchange";
    descente_id?: string;
  }>;
  /** La comptabilité arrête de payer : l'abonnement revient au dirigeant, prévenu. */
  arreterAbonnement(accesId: string): Promise<{ acces_id: string; effet: string }>;
  /** La descente demandée par la comptabilité, à trancher ; `null` s'il n'y en a pas. */
  descentePourMoi(tenantId: string): Promise<DescenteDemandee | null>;
  repondreDescente(
    descenteId: string,
    accepte: boolean,
  ): Promise<{ descente_id: string; statut: string }>;
  lignesDeFacture(factureId: string): Promise<LigneDeFacture[]>;
}

/** Une offre qu'un cabinet peut attribuer, au prix public du jour. */
export interface OffreDuCabinet {
  code: string;
  libelle: string;
  rang: number;
  prix_mensuel_ht: string;
  lectures_par_organisation: number;
  sieges_inclus: number;
}

/** Un abonnement qu'un cabinet propose ou couvre, vu de sa console. */
export interface AbonnementAttribue {
  acces_id: string;
  client_tenant_id: string;
  client_nom: string;
  client_legal_id: string | null;
  offre_code: string;
  /** propose | actif | suspendu | termine */
  statut: string;
  reference: string | null;
  propose_le: string;
  effet_du: string | null;
  effet_au: string | null;
  motif_fin: string | null;
}

/** Ce qu'un cabinet propose ou couvre pour une société, vu de la PME. */
export interface AbonnementPropose {
  acces_id: string;
  cabinet_tenant_id: string;
  cabinet_nom: string;
  offre_code: string;
  statut: string;
  propose_le: string;
  effet_du: string | null;
  effet_au: string | null;
}

/** Une facture mensuelle adressée au cabinet. */
export interface FactureDuCabinet {
  id: string;
  numero: string;
  periode: string;
  emise_le: string;
  echeance_le: string;
  montant_ht: string;
  montant_tva: string;
  timbre: string;
  montant_ttc: string;
  devise: string;
  organisations: number;
  /** Le reste dû et l'état, déduits des encaissements (`facturation.encours_v`). */
  reste_du: string;
  /** `null` pour un avoir. */
  etat: EtatDeFacture | null;
  /** Le numéro de la facture qu'un avoir corrige ; `null` pour une facture. */
  origine_numero: string | null;
  /** Les avoirs qui corrigent cette facture. */
  avoirs: string[];
}

export interface LigneDeFacture {
  ordinal: number;
  libelle: string;
  quantite: string;
  prix_unitaire: string;
  montant_ht: string;
}

/** Une offre de la grille, telle que `public.mes_offres()` la rend. */
/** Une offre en vigueur, sans prix : son nom, son rang et ce qu'elle ouvre. */
export interface OffreAuCatalogue {
  code: string;
  libelle: string;
  rang: number;
  sieges_inclus: number;
  organisations_incluses: number;
  /** `null` : sans plafond. */
  organisations_max: number | null;
  recharges_permises: boolean;
}

/** Une descente demandée pendant une période payée : elle prend effet le `le` (CGV, art. 8). */
export interface DescenteProgrammee {
  offre: string;
  le: string;
}

export interface DevisDeMontee {
  offre: string;
  /**
   * Vrai quand la période payée couvre déjà l'offre demandée : elle s'ouvre sans rien faire
   * payer (`au` dit jusqu'à quand la période payée court).
   */
  rien_a_regler?: boolean;
  /** L'offre est donnée en ce moment : le premier jour qu'elle se paiera si le client la garde. */
  continue_le?: string;
  /** Les jours que le montant couvre (périmètre « PME » ouvert), AAAA-MM-JJ, `au` inclus. */
  du?: string | null;
  au?: string | null;
  /** `null` quand rien ne se chiffre (périmètre « PME » ouvert, sans facture d'avance qui couvre le jour). */
  ecart_mensuel_ht: number | null;
  /** Les montants à régler sont `null` quand ils ne se devinent pas (périmètre « PME » ouvert, sans émetteur). */
  jours_restants: number | null;
  jours_du_mois: number | null;
  a_regler_ht: number | null;
  /** `null` tant qu'aucun émetteur n'est désigné : on ne suppose aucune TVA. */
  a_regler_tva: number | null;
  /** Le timbre seulement si la montée se règle par la facture du jour ; 0 pour un acompte. */
  timbre: number | null;
  a_regler_ttc: number | null;
  devise: string | null;
  prix_plein_ttc: number | null;
}

export interface OffreDeLaGrille {
  code: string;
  libelle: string;
  rang: number;
  /**
   * Ce que la société paierait par mois. Quand sa comptabilité a choisi
   * l'abonnement : le complément au-dessus de l'offre choisie, et `null` pour
   * l'offre choisie et celles d'en dessous — jamais le prix que paie la comptabilité.
   */
  prix_mensuel_ht: string | null;
  lectures_par_organisation: number;
  /** Les lectures que l'offre garantit, sociétés incluses comprises. */
  lectures_incluses: number;
  sieges_inclus: number;
  /** `null` : sans plafond. */
  sieges_max: number | null;
  organisations_incluses: number;
  /** `null` : sans plafond. */
  organisations_max: number | null;
  courant: boolean;
  /** `null` quand rien n'empêche d'y passer ; sinon un CODE. */
  empechement: string | null;
  chiffres: Record<string, unknown> | null;
  /** HT + TVA + timbre, calculé par la base ; `null` sans émetteur désigné. */
  prix_ttc: string | null;
}

/** Une retenue à la source d'un mois, telle que `public.retenues_du_mois()` la rend. */
export interface RetenueDuMois {
  ecritureId: string;
  dateEcriture: string;
  /** Le libellé de l'écriture : fournisseur ou client, facture, moyen. */
  ecriture: string;
  /** Le libellé de la ligne : le taux et sa base légale. */
  ligne: string;
  compte: string;
  /** `operee` : retenue sur un tiers, à reverser ; `subie` : retenue par un client. */
  sens: "operee" | "subie";
  montant: string;
  statut: string;
}

/** Ce que la tour règle de l'abonnement, tel que `public.abonnement_reglage()` le rend. */
export interface ReglageAbonnement {
  report_mois: number;
  annuel_ouvert: boolean;
  annuel_mois_offerts: number;
  /** Les jours d'essai gratuit offerts aux nouvelles entrées ; 0 = pas d'essai. */
  essai_jours: number;
  /** Les jours après lesquels un dossier dont le dû n'est pas payé ferme (D12). */
  renouvellement_delai_jours: number;
  /** Les jours après lesquels un relevé impayé ferme les attributions d'une comptabilité (D11). */
  releve_blocage_jours: number;
  /** Les jours après lesquels il suspend les abonnements qu'elle paie (D11). */
  releve_suspension_jours: number;
  motif: string | null;
  decide_le: string | null;
}

/** Une ligne d'un relevé de comptabilité : figée, telle que la facture la portera. */
export interface LigneDeReleve {
  libelle: string;
  montant_ht: string;
}

/**
 * Le relevé du mois écoulé d'une comptabilité (D8) : non fiscal, à payer en ligne ou par
 * virement du montant exact ; sa facture naît au paiement.
 */
export interface ReleveDuCabinet {
  releve_id: string;
  periode: string;
  etabli_le: string;
  abonnements: number;
  montant_ht: string;
  montant_tva: string;
  timbre: string;
  montant_ttc: string;
  devise: string;
  /** Réglé : sa facture ; sinon `null`. */
  facture_id: string | null;
  numero: string | null;
  /** À régler : son paiement en ligne ; `null` une fois réglé. */
  paiement_id: string | null;
  /** Impayé : le jour où les attributions ferment, et celui où les clients sont suspendus. */
  bloque_le: string | null;
  suspendu_le: string | null;
  lignes: LigneDeReleve[];
}

/** Les relevés d'une comptabilité, et où virer. */
export interface RelevesDuCabinet {
  banque: CoordonneesDeVirement | null;
  releves: ReleveDuCabinet[];
}

/** Un relevé qui attend son paiement, vu de la tour. */
export interface ReleveAEncaisser {
  releve_id: string;
  cabinet_id: string;
  cabinet: string;
  periode: string;
  etabli_le: string;
  montant_ttc: string;
  devise: string;
  bloque_le: string | null;
  suspendu_le: string | null;
}

/** L'essai gratuit, tel que `public.mon_essai()` le rend (25 novembre 2026). */
export interface MonEssai {
  etat: "en_cours" | "termine" | "converti";
  debut: string;
  dernier_jour: string;
  jours: number;
  jours_restants: number;
  /** L'essai court et le préavis de l'avis « fin proche » est commencé (le seuil vit en base). */
  preavis: boolean;
  /** L'appelant est le propriétaire principal : lui seul passe à l'abonnement. */
  titulaire: boolean;
  /** L'essai est fini : ce que payer aujourd'hui ouvre. */
  retour?: RetourDuDossier | null;
}

/** Ce qui est dû, tel que `public.mon_echeance()` le rend (25 novembre 2026). */
export interface MonEcheance {
  etat: "a_payer" | "ferme";
  due_depuis: string;
  dernier_jour: string;
  jours_restants: number;
  paiement_id: string;
  /** Ce qui reste à payer : le TTC dû moins le solde créditeur déduit. */
  montant_ttc: string;
  /** Le solde créditeur déjà déduit (argent reçu, pas encore imputé) ; « 0 » s'il n'y en a pas. */
  credit_deduit: string;
  devise: string;
  /** L'appelant est le propriétaire principal : lui seul paie. */
  titulaire: boolean;
  /** Le dossier est fermé : ce que payer aujourd'hui ouvre. */
  retour?: RetourDuDossier | null;
  /**
   * Aucune facture du titulaire n'est encore née : c'est son PREMIER paiement, pas un
   * renouvellement (27 novembre 2026, ONB-01).
   */
  premiere: boolean;
}

/** Le solde créditeur du titulaire, tel que `public.mon_solde()` le rend. */
export interface MonSolde {
  solde: string;
  devise: string | null;
  /** Le jour où le plus ancien paiement de ce solde est entré. */
  depuis: string | null;
  /** Les numéros des avoirs qui l'alimentent. */
  avoirs: string[];
}

/** L'année, telle que `public.mon_annuel()` la rend. */
export interface MonAnnuel {
  en_cours: {
    du: string;
    au: string;
    offre: string;
    montant_ht: string;
    mois_offerts: number;
    /** HT + TVA + timbre, par `public.prix_ttc` : ce que l'acompte de l'année règle. */
    ttc: string | null;
  } | null;
  /** Ce qui ferme l'année (un CODE), ou `null` quand elle est ouverte. */
  ferme?: string | null;
  proposition?: {
    offre: string;
    du: string;
    au: string;
    prix_mensuel_ht: string;
    mois_offerts: number;
    montant_ht: string;
    ttc: string | null;
  } | null;
}

/** La fin de l'année en cours, telle que `public.mon_terme_annuel()` la rend. */
export interface MonTermeAnnuel {
  /** Le dernier jour de l'année payée. */
  fin: string;
  offre: string;
  /** « Repartir pour un an » est choisi : la demande du terme portera sur l'année. */
  choisi: boolean;
  /** La tour propose l'année : sans cela, le mois suit, sans choix. */
  ouvert: boolean;
  /** Le préavis réglé en base est atteint. */
  annoncer: boolean;
  /** Ce que le terme demandera, TTC, timbre compris. */
  mensuel: string;
  annuel: string;
  devise: string;
}

/** Ce que payer un dossier fermé ouvre : la période, et les jours servis sans être payés. */
export interface RetourDuDossier {
  du: string;
  au: string;
  offerts: { nombre: number; du: string; au: string } | null;
}

/** Le TTC d'un montant HT, tel que `public.prix_ttc()` le rend. */
export interface PrixTtc {
  ht: string;
  taux: string;
  tva: string;
  timbre: string;
  ttc: string;
  devise: string;
}

export interface PalierDeRecharge {
  code: string;
  libelle: string;
  prix_ht: string;
  lectures: number;
  /** `null` : le palier n'a pas d'échéance (depuis le 20 octobre 2026). */
  validite_mois: number | null;
  rang: number;
}

export interface RechargeDeLaLicence {
  recharge_id: string;
  recharge_code: string;
  lectures: number;
  prix_ht: string;
  achetee_le: string;
  /** `null` : la recharge n'expire pas (la base garde « infinity », l'API rend nul). */
  expire_le: string | null;
  origine: "achat" | "automatique" | "plateforme";
  restantes: number;
  utilisable: boolean;
  gelee: boolean;
  expiree: boolean;
  /** Payée (ou offerte) : la PME paie d'avance, une recharge ne sert qu'une fois payée. */
  payee: boolean;
}

/** Les lots de questions à Malica (`public.questions_lots`) ; aucun en vente : la liste est vide. */
export interface LotsDeQuestions {
  lots: LotDeQuestions[];
  /** Ceux que la société a achetés et qu'elle n'a pas finis. */
  miens: { recharge_id: string; questions: number; restantes: number; payee: boolean }[];
}

export interface LotDeQuestions {
  questions: number;
  prix_ht: string;
}

/** Une facture que son titulaire paie lui-même (`public.mes_factures()`). */
export interface FactureDuTitulaire {
  facture_id: string;
  numero: string;
  periode: string;
  emise_le: string;
  echeance_le: string;
  montant_ttc: string;
  reste_du: string;
  devise: string;
  /** L'état déduit des encaissements (`facturation.encours_v`) ; `null` pour un avoir. */
  etat: EtatDeFacture | null;
  /**
   * La société facturée, où la facture entre à la lecture comme une charge ; `null` si
   * l'appelant n'en est pas membre (il ne pourrait pas y déposer).
   */
  societe_id: string | null;
  /** La clé d'idempotence de la pièce que la facture devient : une facture, une pièce. */
  cle_de_lecture: string;
  /** La pièce déjà née de cette facture dans la société facturée (« Envoyée »), ou `null`. */
  piece_id: string | null;
  /** L'offre facturée (son libellé vient du catalogue), ou `null`. */
  offre_code: string | null;
  /** La première ligne figée de la facture : le titre quand l'offre manque. */
  objet: string | null;
  /** Un avoir (montant négatif) : la facture qu'il corrige, et pourquoi. `null` pour une facture. */
  avoir_de: string | null;
  origine_numero: string | null;
  origine_le: string | null;
  motif: string | null;
  /** Une facture : les numéros des avoirs qui la corrigent. */
  avoirs: string[];
}

/** Les formes d'un nom compté, pour écrire un montant en lettres (`ref.devises_ecrites`). */
export interface FormesDuNomDeDevise {
  singulier: string;
  pluriel: string;
  duel: string | null;
  accusatif: string | null;
}

/** Ce que la facture imprime au-delà de ses lignes (`facturation.entete_de_facture`). */
export interface EnteteDeFacture {
  /** Un avoir dit la facture qu'il corrige, pourquoi, et le timbre que l'émetteur paie pour lui. */
  avoir?: {
    origine_numero: string;
    origine_le: string;
    raison: string;
    intitule: string;
    mention: string;
    timbre_declare: string;
  } | null;
  /** L'émetteur en vigueur au jour de l'émission ; `null` si aucun ne l'était. */
  emetteur: {
    nom: string;
    matricule: string | null;
    adresse: string | null;
    rne: string | null;
    site_web: string | null;
  } | null;
  conditions_paiement: string | null;
  /** Les coordonnées bancaires réglées à la tour ; `null` tant qu'aucune ne l'est. */
  banque: CoordonneesDeVirement | null;
  /** Les décimales de la devise de la facture (`ref.devises.exposant`). */
  exposant: number | null;
  /** Les noms de la devise, par langue ; une langue absente n'écrit pas de lettres. */
  lettres: Partial<
    Record<"fr" | "en" | "ar", { majeure: FormesDuNomDeDevise; mineure: FormesDuNomDeDevise }>
  > | null;
}

/** Une ligne de facture de la plateforme (`facturation.facture_lignes`). */
export interface LigneDeFactureDetaillee {
  ordinal: number;
  libelle: string;
  quantite: string;
  prix_unitaire: string;
  montant_ht: string;
}

/** Une facture de la plateforme, de quoi l'imprimer (`factureDetail`). */
export interface FactureDetaillee {
  facture_id: string;
  numero: string;
  emise_le: string;
  echeance_le: string;
  /** La période couverte ; nulle sur la facture du mois d'une comptabilité (une par ligne). */
  couvre_du: string | null;
  couvre_au: string | null;
  /** Le mois de la facture (le premier du mois). */
  periode: string;
  payeur_type: "titulaire" | "cabinet";
  offre_code: string | null;
  /** Le nom de l'offre à la date d'émission (`ref.offre_a`). */
  offre_libelle: string | null;
  reference_abonne: string | null;
  montant_ht: string;
  /** Le taux tel que la facture le porte (0.190000). */
  taux_tva: string;
  montant_tva: string;
  timbre: string;
  montant_ttc: string;
  devise: string;
  etat: EtatDeFacture | null;
  reste_du: string | null;
  /** La société facturée (celle de la licence, ou le cabinet payeur) et la personne nommée. */
  client: {
    nom: string;
    destinataire: string;
    matricule: string | null;
    adresse: string | null;
  };
  lignes: LigneDeFactureDetaillee[];
  /** Les encaissements vivants de la facture, dans l'ordre (moyen : `carte`, `virement`…). */
  reglements: ReglementDeFacture[];
  entete: EnteteDeFacture;
}

/**
 * Le payeur d'un paiement, tel que sa facture le portera : la société de la licence, ou la
 * comptabilité qui paie. `complet` : matricule fiscal et adresse saisis (la base l'exige avant
 * d'accepter les CGV).
 */
export interface PayeurDuPaiement {
  tenant_id: string;
  nom: string;
  matricule: string | null;
  adresse: string | null;
  juridiction: string;
  complet: boolean;
}

/** Un encaissement d'une facture, tel que la facture imprimée le dit. */
export interface ReglementDeFacture {
  moyen: string;
  reference: string | null;
  le: string;
  montant: string;
}

/** Ce que la tour règle des factures (`plateforme.reglages_factures`). */
export interface SaisieDesFactures {
  serie: string;
  chiffres: number;
  adresse: string | null;
  rne: string | null;
  site_web: string | null;
  conditions_paiement: string | null;
  banque_titulaire: string | null;
  banque_nom: string | null;
  banque_agence: string | null;
  banque_rib: string | null;
  banque_iban: string | null;
  banque_bic: string | null;
  banque_devise: string | null;
}

/** Une version du réglage des factures : datée, motivée ; `livre` : le défaut d'une migration. */
export interface ReglageDesFactures extends SaisieDesFactures {
  valide_des: string;
  motif: string;
  decide_le: string;
  livre: boolean;
}

/** Une facture émise, vue de la tour. */
export interface FactureDeLaTour {
  facture_id: string;
  numero: string;
  emise_le: string;
  payeur_type: "titulaire" | "cabinet";
  destinataire: string;
  montant_ttc: string;
  devise: string;
  etat: EtatDeFacture | null;
  /** La facture d'origine, si cette ligne est un avoir (ses montants sont négatifs). */
  avoir_de: string | null;
  /** Les décimales de sa devise. */
  decimales: number;
  /** Le hors-taxe qu'un avoir peut encore créditer ; `null` pour un avoir. */
  reste_a_crediter: string | null;
  /** La période de cette facture court encore : les jours où elle peut s'arrêter ; `null` sinon. */
  en_cours_du: string | null;
  en_cours_au: string | null;
}

/** Les réponses que la tour donne en émettant un avoir. */
export interface ChoixDeLAvoir {
  /** L'erreur est la nôtre : le timbre de la facture annulée revient au client. */
  erreur_de_notre_part: boolean;
  /** Ce que devient l'abonnement quand la période court encore ; `null` quand elle est finie. */
  suite: "geste" | "arret" | "remplacee" | null;
  /** Le premier jour non servi, si l'abonnement s'arrête. */
  arret_le: string | null;
  /** `remplacee` : ce que la facture neuve dit autrement ; un champ absent garde la valeur d'avant. */
  correction?: CorrectionDeFacture | null;
}

/** Ce qu'une facture mal établie doit compter à la place. L'identité, elle, se relit du dossier. */
export interface CorrectionDeFacture {
  offre?: string;
  places?: number;
  societes?: number;
}

/** L'identité qu'une facture imprime. */
export interface IdentiteFacturee {
  nom: string | null;
  matricule: string | null;
  adresse: string | null;
  a_l_attention: string | null;
}

/** La facture neuve telle qu'elle serait, avant d'émettre ; rien n'est écrit. */
export interface RemplacementLu {
  offre: string;
  places: number;
  societes: number;
  avant: IdentiteFacturee;
  apres: IdentiteFacturee;
  /** Faux : la facture neuve serait identique, il n'y a rien à corriger. */
  change: boolean;
  montant_ttc: string;
  /** Ce que le client doit encore régler ; la facture neuve ne naît qu'après. */
  reste: string;
  /** Ce qui lui resterait en crédit. */
  credit: string;
  devise: string;
  offres: { code: string; libelle: string }[];
}

/**
 * Ce que la base rend d'un avoir émis ou demandé. Les montants sont NÉGATIFS (décision D11).
 * `en_attente` : la double validation est ouverte, la demande attend une seconde personne.
 */
export interface AvoirEmis {
  avoir_id: string | null;
  numero?: string;
  origine_id: string;
  montant_ht?: number;
  montant_tva?: number;
  montant_ttc?: number;
  devise?: string;
  mois_tva?: string;
  en_attente: boolean;
  demande_id?: string;
  /** Ce que la période arrêtée devait à la facture d'avant : à créditer sur celle-là. */
  a_crediter_aussi?: { numero: string; montant_ht: string } | null;
  /** `remplacee` : la facture corrigée, née avec l'avoir. */
  nouvelle?: { facture_id: string; numero: string; montant_ttc: string };
  /** `remplacee` : ce que le client doit régler d'abord ; ni l'avoir ni la facture neuve n'existent encore. */
  a_regler?: string;
}

/** L'annonce d'un changement de prix : ce qui reste à dire aux utilisateurs avant la date d'effet. */
export interface AnnonceDePrix {
  grille_id: string;
  effective_from: string;
  a_annoncer_avant: string;
  annoncee_le: string | null;
  destinataires: number;
  erreurs: number;
  /** Les personnes qui n'ont pas encore reçu l'alerte. */
  restants: number;
  /** Pas encore annoncée, et le dernier jour pour le faire est passé. */
  en_retard: boolean;
}

/** L'état d'une facture, déduit de ses encaissements (`facturation.encours_v`). */
export type EtatDeFacture =
  "a_echoir" | "en_retard" | "partielle" | "payee" | "annulee" | "irrecouvrable";

/** Un paiement en ligne — une montée, une recharge, l'année, une facture — tel que la base le rend. */
/**
 * Les faits d'un paiement (`facturation.detail_du_paiement`), que l'écran dit dans la langue de
 * la personne ; le libellé, lui, reste celui de la facture, en français (recette H-02).
 */
export type DetailDuPaiement =
  | {
      nature: "abonnement" | "annuel";
      offre: string;
      du: string;
      au: string;
      mois_offerts: number | null;
    }
  | {
      nature: "recharge";
      /** Le nombre de ce que la recharge ajoute, dit par `unite`. */
      lectures: number;
      unite: "lectures" | "questions";
      automatique: boolean;
      le: string;
    }
  | { nature: "releve"; periode: string }
  /** Un règlement : les paiements qu'il paie d'un geste, une ligne chacun sur sa facture. */
  | { nature: "reglement"; membres: MembreDUnReglement[] };

/** Un paiement que règle un règlement (`facturation.reglement_membres`). */
export interface MembreDUnReglement {
  paiement_id: string;
  objet: PaiementEnLigne["objet"];
  libelle: string;
  montant_ht: string;
  detail: DetailDuPaiement | null;
}

export interface PaiementEnLigne {
  paiement_id: string;
  /** `reglement` : plusieurs paiements d'une licence, payés d'un geste, sur une seule facture. */
  objet: "montee" | "recharge" | "annuel" | "facture" | "montee_demandee" | "releve" | "reglement";
  libelle: string;
  montant_ht: string;
  montant_tva: string;
  /** Le droit de timbre du paiement : HT + TVA + timbre = TTC. */
  timbre: string;
  /** Tout compris : HT, TVA et timbre. */
  montant_ttc: string;
  devise: string;
  /** `remplace` : un acompte de montée que le forfait suivant a remplacé ; il ne se paie plus. */
  etat: "a_payer" | "lien_cree" | "paye" | "refuse" | "remplace" | "non_abouti";
  prestataire: string | null;
  reference: string | null;
  lien: string | null;
  impute: boolean;
  cree_le: string;
  /** Le cabinet qui paie (une facture de cabinet) ; `null` pour une société. */
  payeur_tenant_id: string | null;
  /** Les faits du paiement, quand la base sait les dire ; sinon l'écran garde `libelle`. */
  detail?: DetailDuPaiement | null;
  /**
   * Un virement le règle : la tour sait l'inscrire à réception (`facturation.se_regle_par_virement`).
   * Absent ou faux : l'écran ne propose pas de virement.
   */
  par_virement?: boolean;
}

/**
 * Ce qu'une licence a d'ouvert, et ce que son bouton fera payer (`public.reglements_a_payer`) :
 * le montant est chiffré par la base — un seul paiement, le sien ; plusieurs, un règlement, une
 * facture et un timbre. L'écran n'additionne rien.
 */
export interface ReglementAPayer {
  licence_id: string;
  /** Les sociétés de la licence, par leur nom ; `null` si aucune n'est lisible. */
  societes: string[] | null;
  /** Les paiements ouverts que le bouton règle, dans l'ordre de leur création. */
  membres: string[];
  montant_ttc: string;
  timbre: string;
  devise: string;
}

/** Un moyen de paiement en ligne (`facturation.moyens_paiement_v`), nommé dans la langue demandée. */
export interface MoyenDePaiement {
  code: string;
  libelle: string;
  /** Chemin d'une image servie par le site (`/paiement/…`). */
  logo: string;
  rang: number;
  actif: boolean;
  /** Accepté par le prestataire en service : payable ici s'il est aussi actif. */
  accepte: boolean;
}

export interface MoyensDePaiement {
  /** `null` : le paiement en ligne est fermé dans cet environnement. */
  prestataire: { code: string; libelle: string; logo: string | null } | null;
  moyens: MoyenDePaiement[];
  /** Les CGV en vigueur, à accepter avant de payer ; `null` si aucune n'est publiée. */
  cgv: { id: string; version: string; url: string } | null;
  /** Où virer (`plateforme.banque_en_vigueur`) ; `null` tant que la tour n'a réglé ni RIB ni IBAN. */
  virement: CoordonneesDeVirement | null;
}

/**
 * Les coordonnées bancaires de l'émetteur, réglées à la tour (`plateforme.reglages_factures`) :
 * celles que la facture imprime, et où virer. Jamais écrites dans le code.
 */
export interface CoordonneesDeVirement {
  titulaire: string | null;
  banque: string | null;
  agence: string | null;
  rib: string | null;
  iban: string | null;
  bic: string | null;
  devise: string | null;
}

/** Un prestataire parmi lesquels la tour choisit (`facturation.prestataires_paiement`). */
export interface PrestataireDePaiement {
  code: string;
  libelle: string;
  ouvre_le_paiement: boolean;
  exige_url_api: boolean;
}

/* ============================================================================
 * La tour — ce qu'un opérateur d'ALGORIA règle sans passer par le serveur.
 * Chaque méthode est refusée par la base à qui n'est pas opérateur.
 * ========================================================================== */

/** Une ligne de grille proposée ou en vigueur : les colonnes de `ref.offres`. */
export type LigneDOffre = Record<string, string | number | boolean | null> & {
  code: string;
  rang: number;
};
/** Un palier de recharge proposé ou en vigueur : les colonnes de `ref.recharges`. */
export type LigneDeRecharge = Record<string, string | number | boolean | null> & {
  code: string;
  rang: number;
};

export interface GrilleProposee {
  effective_from: string;
  offres: LigneDOffre[];
  recharges: LigneDeRecharge[];
}

/**
 * Une ligne datée du référentiel fiscal du pack : un taux de TVA (`tva`) ou un paramètre de facture
 * (`parametre`, dont le droit de timbre). `valeur` est la chaîne décimale de la base, jamais un nombre.
 * `sans_source` : aucune référence légale écrite, à confirmer par l'expert-comptable.
 */
export interface LigneFiscaleDeLaTour {
  nature: "tva" | "parametre";
  code: string;
  label: string;
  valeur: string;
  valide_du: string;
  valide_au: string | null;
  reference: string | null;
  sans_source: boolean;
  pack: string;
}

/** Ce qui est en vigueur au jour de la plateforme, lu comme la facture le lira ; `refus` : un trou, dit. */
export interface FiscaliteEnVigueurDeLaTour {
  taux?: string;
  timbre?: string;
  devise?: string;
  code_tva?: string;
  refus: string | null;
}

/** Un geste de la tour sur la fiscalité, tel que le journal l'a gardé : qui, quoi, d'après quelle source, pourquoi. */
export interface GesteFiscalDeLaTour {
  le: string;
  par: string;
  geste: "publiee" | "comblee" | "controlee";
  motif: string | null;
  source: string | null;
  payload: Record<string, unknown>;
}

export interface FiscaliteDeLaTour {
  jour: string;
  juridiction: string;
  pack: string;
  en_vigueur: FiscaliteEnVigueurDeLaTour;
  lignes: LigneFiscaleDeLaTour[];
  prochaine_echeance: string | null;
  journal: GesteFiscalDeLaTour[];
}

/** Des jours consécutifs sans taux, sans timbre ou en double : une plage, sa cause (clé de refus) et son détail. */
export interface PlageFiscaleEnDefaut {
  du: string;
  au: string;
  jours: number;
  refus: string;
  detail: string | null;
}

export interface ControleFiscalDeLaTour {
  du: string;
  au: string;
  plages: PlageFiscaleEnDefaut[];
  echeance: { jour: string; ok: boolean; refus: string | null; detail: string | null } | null;
}

export interface ReglagePaiementDeLaTour {
  prestataire: string;
  url_api: string | null;
  url_retour: string | null;
  decide_le: string | null;
  /**
   * Les secrets du compte marchand de ce prestataire sont-ils posés sur le
   * serveur ? Jamais leur valeur. `null` : ce prestataire n'en demande pas.
   */
  secrets_poses: boolean | null;
}

export interface OrganisationEmettrice {
  organisation_id: string;
  nom: string;
  matricule: string | null;
  juridiction: string;
  devise: string;
  valide_des?: string;
}

export interface LicenceVueDeLaTour {
  licence_id: string;
  titulaire: string;
  titulaire_nom: string | null;
  titulaire_email: string | null;
  offre_code: string;
  statut: string;
  /** `sans_societe_vivante` : suspendue d'elle-même, sa dernière société vivante archivée. */
  motif_suspension: string | null;
  /** Instant ISO 8601 de la naissance de la licence. */
  nee_le: string;
  /** Ce que ses sociétés lui laissent servir : au moins une active, aucune, ou toutes archivées. */
  etat_societes: "servie" | "sans_societe" | "toutes_archivees";
  societes: SocieteDUneLicence[];
  demandes: DemandeImpayee[];
  /** Les compteurs de `licences_v` ; `null` quand la licence n'a pas de forfait courant lisible. */
  lectures_droit: number | null;
  lectures_consommees: number | null;
  sieges_occupes: number | null;
  recharges_disponibles: number | null;
  /** Le jour où l'essai encore ouvert prend fin (AAAA-MM-JJ) ; `null` sans essai ouvert. */
  essai_fin: string | null;
}

/** Une société d'une licence, vue de la tour ; `archivee_le` : instant ISO, ou `null` si active. */
export interface SocieteDUneLicence {
  id: string;
  nom: string;
  archivee_le: string | null;
}

/** Une demande à payer encore ouverte et non payée (`facturation.demandes_impayees`). */
export interface DemandeImpayee {
  demande_id: string;
  paiement_id: string;
  montant_ttc: string;
  devise: string;
  du: string;
  au: string | null;
  cree_le: string;
  etat: string;
}

/**
 * L'état d'un ensemble de factures, le pire d'abord (`facturation.encours_v`) ;
 * `null` : aucune facture.
 */
export type EtatDesFactures =
  "en_retard" | "irrecouvrable" | "partielle" | "a_echoir" | "payee" | null;

/** Un cabinet, vu de la tour : son identité et l'état de ses factures consolidées. */
export interface CabinetDeLaTour {
  id: string;
  nom: string;
  matricule: string | null;
  juridiction: string;
  devise: string;
  etat: EtatDesFactures;
  /**
   * Le reste dû, en texte décimal de la base, dans `devise_du` ; `null` quand
   * les factures dues sont en plusieurs devises (elles ne s'additionnent pas).
   */
  reste_du: string | null;
  /** La devise des factures dues (celle de l'émetteur) ; `null` sans dette. */
  devise_du: string | null;
  /** La première échéance non réglée, « AAAA-MM-JJ ». */
  echeance_le: string | null;
}

/** L'origine d'un abonnement : la même pour la tour et pour la fiche du cabinet (AFF-34). */
export type OrigineDAbonnement = "direct" | "inscrite_seule" | "invitee" | "reprise" | "attribue";

/**
 * Une PME, vue de la tour, avec ou sans cabinet : son abonnement, sa
 * consommation, ses factures, et sa bibliothèque EN NOMBRES — jamais un papier.
 */
export interface PmeDeLaTour {
  id: string;
  nom: string;
  matricule: string | null;
  devise: string;
  /** Le cabinet sous mandat actif, ou celui qui la dote ; `null` : en direct. */
  cabinet_id: string | null;
  cabinet_nom: string | null;
  /** Vrai quand le cabinet paie son abonnement (accès actif du canal cabinet). */
  paye_par_cabinet: boolean;
  /**
   * D'où vient l'abonnement, comme la fiche du cabinet le dit (`plateforme.origine_d_abonnement`) :
   * en direct, inscrite seule (l'abonnement est le sien), invitée par sa comptabilité, reprise par sa
   * comptabilité actuelle (invitée par une autre, 3 décembre 2026), ou attribué par elle.
   */
  origine_abonnement: OrigineDAbonnement | null;
  licence_id: string | null;
  offre_code: string | null;
  offre_libelle: string | null;
  /** `active`, `suspendue` ou `resiliee` ; `null` sans licence. */
  statut: string | null;
  lectures_consommees: number | null;
  lectures_droit: number | null;
  documents: number;
  transmis_mois: number;
  dernier_depot_le: string | null;
  etat: EtatDesFactures;
  /** La dette PROPRE de la PME (ses factures directes) ; la consolidée reste au cabinet. */
  reste_du: string | null;
  devise_du: string | null;
  echeance_le: string | null;
  /** Le dernier jour payé, offert ou d'essai, « AAAA-MM-JJ » ; `null` : rien n'est couvert. */
  couvert_au: string | null;
  /** Ce que la tour offre, en cours ou à venir (`facturation.periodes_offertes_v`), ou `null`. */
  offert: OffertParLaTour | null;
}

/** Ce que la tour offre à un abonnement. */
export interface OffertParLaTour {
  /** Faux pendant un essai : un essai prolongé ne se raccourcit pas. */
  arretable: boolean;
  /** L'offre servie aujourd'hui, la plus haute de celles qui courent ; `null` : rien ne court encore. */
  servie: string | null;
  /** De la première à la dernière ; au moins une. */
  periodes: PeriodeOfferte[];
}

/** Une durée offerte : son offre, son premier et son dernier jour, en « AAAA-MM-JJ ». */
export interface PeriodeOfferte {
  du: string;
  au: string;
  offre: string;
  /** Vrai quand aujourd'hui, au jour de la plateforme, est offert. */
  en_cours: boolean;
}

/**
 * Ce que la tour donne : une durée sans paiement, un package complet du… au…, l'essai d'une offre,
 * un délai de paiement, ou des lectures en plus un mois.
 */
export type AvantageDeLaTour =
  | {
      geste: "offrir";
      /** Une seule des trois formes : des jours, des mois, ou le dernier jour offert. */
      duree: { jours: number } | { mois: number } | { jusqu_au: string };
      /** L'offre dont les lectures sont offertes ; `null` : celle du client. */
      offre: string | null;
      /** Le premier jour, au plus tôt après ce qui est déjà couvert. */
      du?: string;
    }
  /** Lectures, places et sociétés d'une offre, à ses dates exactes ; au terme, l'excédent est en pause. */
  | { geste: "package"; offre: string; du: string; jusqu_au: string }
  | { geste: "essai"; offre: string; du: string; jours: number }
  | { geste: "delai"; jusqu_au: string }
  | { geste: "lectures"; nombre: number; mois: string };

/** Ce qu'un avantage change à une licence, dit par la base. */
export type EffetDUnAvantage =
  | {
      du: string;
      au: string;
      nature: "duree" | "package" | "essai";
      /** L'offre du client, qui redevient payante au terme. */
      offre: string;
      /** L'offre donnée ; `null` : celle du client. */
      offerte: string | null;
      /** Le droit du mois pendant ce temps, quand l'offre donnée est plus haute. */
      lectures: number | null;
      /** Le dernier jour déjà couvert avant ce geste, et comment ; `null` : rien ne l'était. */
      couvert_au: string | null;
      couvert_par: "paye" | "essai" | "offert" | null;
      /** Le premier jour à payer après ce qui est donné. */
      a_payer_le: string;
      /** La comptabilité dont le relevé est diminué de ces jours. */
      comptabilite: string | null;
      /** La demande de paiement qui se retire. */
      retiree: { ttc: string; devise: string } | null;
    }
  | { avant: string; apres: string }
  | { avant: number; apres: number };

/** Le sort d'une licence dans un lot : son effet, ou la clé du refus. */
export type ResultatDUnAvantage =
  | { licence: string; ok: true; effet: EffetDUnAvantage }
  | { licence: string; ok: false; refus: string };

/**
 * Une société archivée, vue de la tour : l'archivage la sort de la liste des PME et de leur fiche,
 * c'est ici qu'on la retrouve pour la réactiver.
 */
export interface SocieteArchiveeDeLaTour {
  id: string;
  nom: string;
  matricule: string | null;
  juridiction: string;
  /** L'instant de l'archivage, en ISO 8601. */
  archivee_le: string;
  motif: string | null;
}

/** Un geste de la tour sur une licence (`plateforme.interventions`). */
export interface InterventionDeLaTour {
  id: string;
  acte: string;
  motif: string;
  valeur: string | null;
  effet_du: string | null;
  effet_au: string | null;
  le: string;
}

/** Quand rappeler une adresse à prouver, et combien de comptes naissent d'une provenance par jour. */
export interface ReglageDeLAdresse {
  rappels_jours: number[];
  comptes_par_jour: number;
  decide_le: string;
}

/** Le réglage de la passe de nuit en vigueur (`plateforme.reglages_relecture_nuit`). */
export interface ReglageRelectureNuit {
  actif: boolean;
  /** « HH:MM:SS », à l'heure locale de chaque dossier. */
  fenetre_debut: string;
  fenetre_fin: string;
  plafond_usd_24h_plateforme: number;
  plafond_usd_24h_dossier: number;
  relectures_max_24h_dossier: number;
  part_max_plafond_mensuel: number;
  alerte_retard_nuits: number;
  motif: string;
  decide_le: string;
}

/**
 * Les deux périmètres de l'émission automatique (4 novembre 2026) : la facture
 * mensuelle des cabinets, à terme échu ; les échéances anniversaire et les
 * compléments des PME, d'avance. Chacun s'ouvre et se coupe seul.
 */
export type PerimetreDeFacturation = "cabinets" | "pme";

/**
 * Un périmètre, tel que `plateforme.facturation_auto_etat()` le rend : la
 * décision en vigueur, qui l'a prise (`null` pour la décision livrée), et le
 * dernier passage du robot sous ce périmètre.
 */
export interface EtatDuPerimetreDeFacturation {
  reglage: {
    actif: boolean;
    rattrapage_mois: number;
    motif: string;
    decide_le: string;
    decide_par_email: string | null;
    decide_par_nom: string | null;
  } | null;
  dernier: {
    jour: string;
    passee_le: string;
    emises: number;
    deja_emises: number;
    /** Demandes à payer ouvertes (périmètre PME : D7, aucune facture avant le paiement). */
    demandes: number;
    rien_a_facturer: number;
    erreurs: number;
    detail_erreurs: Array<{
      licence?: string;
      cabinet?: string;
      periode: string;
      cle: string;
      etat: string;
    }>;
  } | null;
}

/** L'émission automatique : ses deux périmètres, indépendants. */
/**
 * Un compte qui a l'accès total : il agit dans toute organisation comme son
 * rôle le plus haut, sans y occuper de place (décision du 5 novembre 2026).
 * `operateur` faux : l'accès est accordé mais ne s'exerce plus, la personne
 * n'étant plus opératrice.
 */
export interface AccesTotalEnVigueur {
  user_id: string;
  email: string;
  nom: string | null;
  depuis: string;
  motif: string;
  par_email: string | null;
  operateur: boolean;
}

/** La dernière ligne lue d'une liste de la tour, d'où la page suivante reprend : son instant et son identifiant. */
export interface RepereDeLaTour {
  le: string;
  id: string;
}

/**
 * Une ligne du journal d'audit de la tour (TOU-10) : les gestes de la plateforme (`tour`), les gestes sur une
 * licence (`licence`) et les actes sans tenant (`plateforme`), lus ensemble, du plus récent. En lecture seule.
 */
export interface LigneDuJournalDeLaTour {
  /** L'instant, ISO 8601, à la microseconde : la page suivante reprend exactement là. */
  le: string;
  id: string;
  source: "tour" | "licence" | "plateforme";
  action: string;
  par_email: string | null;
  par_nom: string | null;
  objet: string | null;
  motif: string | null;
  detail: Record<string, unknown>;
}

/** Le texte de courriel en vigueur pour une clé et une langue (TOU-11), et le nombre de ses versions. */
export interface GabaritDeLaTour {
  cle: string;
  locale: "fr" | "en" | "ar";
  texte: string;
  /** La date d'effet de la version en vigueur, AAAA-MM-JJ. */
  depuis: string;
  versions: number;
}

/** Un opérateur de la plateforme (TOU-12). Il n'existe pas de rôle intermédiaire : l'opérateur l'est pour toute la tour. */
export interface OperateurDeLaTour {
  user_id: string;
  email: string;
  nom: string | null;
  depuis: string;
  par_email: string | null;
  note: string | null;
  acces_total: boolean;
}

/** Ce que dit la base d'une référence : « a_confirmer » et « non_trouve » ne se déguisent pas. */
export type ConfianceDeReference = "confirme" | "a_confirmer" | "non_trouve";

/** Une ligne du catalogue des références (TOU-14) : valeur, source, date d'effet, confiance. */
export interface ReferenceDuCatalogue {
  domaine: "parametre" | "tva";
  juridiction: string;
  code: string;
  libelle: string;
  valeur: string;
  source: string;
  autorite: string;
  confiance: ConfianceDeReference;
  depuis: string;
  jusqu_au: string | null;
  note: string | null;
  en_vigueur: boolean;
}

/** Un pack de juridiction : sa version, et s'il a été ratifié par un humain (jamais par l'IA ni par le code). */
export interface PackDuCatalogue {
  juridiction: string;
  version: string;
  depuis: string;
  jusqu_au: string | null;
  source: string | null;
  devise: string;
  ratifie: boolean;
  ratifie_le: string | null;
}

export interface CatalogueDeLaTour {
  jour: string;
  /** Le nombre de lignes qui répondent au filtre, toutes pages confondues. */
  total: number;
  par_confiance: Partial<Record<ConfianceDeReference, number>>;
  packs: PackDuCatalogue[];
  lignes: ReferenceDuCatalogue[];
}

export interface FiltreDuCatalogue {
  juridiction?: string;
  confiance?: ConfianceDeReference;
  recherche?: string;
  limite?: number;
  decalage?: number;
}

/**
 * Un client vu par le support (TOU-13) : l'identité de la société, son offre, ses effectifs et sa bibliothèque
 * en nombres. Jamais un papier, un nom de membre ni un montant de pièce.
 */
export interface ClientVuParLeSupport {
  organisation: {
    id: string;
    nom: string;
    kind: string;
    matricule: string | null;
    juridiction: string;
    devise: string;
    archivee: boolean;
  };
  licence: { offre_code: string; statut: string } | null;
  /** Le nombre de membres par rôle. */
  membres: Record<string, number>;
  bibliotheque: {
    documents: number;
    transmis_mois: number;
    dernier_depot_le: string | null;
  } | null;
}

/** Un groupe de lectures en attente : un dossier, un état, une cause, au-delà du seuil d'alerte. */
export interface LectureEnAttente {
  tenant_id: string;
  dossier: string;
  /** L'état du travail (`fabrique.etat_des_travaux_v`). */
  etat: string;
  motif: string | null;
  pieces: number;
  plus_ancienne_min: number;
  seuil_min: number;
  alerte: boolean;
}

/** Une étape de la lecture d'une pièce : jamais un montant, au plus un code. */
export interface EtapeDuParcours {
  le: string;
  etape: string;
  issue: "ok" | "refus" | "erreur" | "ignore";
  duree_ms: number | null;
  repetitions: number;
  code: string | null;
}

/** Le chemin d'une pièce dans la lecture, vu de la tour. */
export interface ParcoursDUnePiece {
  piece: {
    id: string;
    societe: string;
    type: string | null;
    deposee_le: string;
    etat: string;
    pages: number | null;
  };
  etapes: EtapeDuParcours[];
  controle: ControleDansLeParcours | null;
}

/** Ce que les règles de sa grille disent de la dernière lecture d'une pièce. Signale sans bloquer. */
export interface ControleDansLeParcours {
  le: string;
  grille: string;
  /** Une personne a corrigé la pièce depuis : sa valeur l'emporte. */
  corrigee: boolean;
  comptes: {
    regles: Partial<Record<"respectee" | "contredite" | "sans_objet" | "non_evaluable", number>>;
    champs: Partial<
      Record<
        "lu" | "illisible" | "manquant" | "non_cherche" | "sans_objet" | "non_evaluable",
        number
      >
    >;
  };
  /** Les règles contredites, dans les mots de la grille. */
  regles: { code: string; texte: string }[];
  champs: { code: string; libelle: string; issue: "manquant" | "illisible" }[];
}

/** Ce qu'une recette doit atteindre avant de lire seule : le seuil général, et celui de l'organisation. */
export interface SeuilDeLecture {
  code: string;
  mesure: string;
  sens: "min" | "max";
  general: number;
  propre: number | null;
  modifiable: boolean;
  motif: string | null;
  arrete_le: string | null;
}

/** La dépense des modèles sur le mois civil, toutes organisations, en USD. */
export interface DepenseIaDuMois {
  total: number;
  /** La somme des plafonds mensuels des fournisseurs ; `null` quand l'un d'eux se compte par jour. */
  plafond: number | null;
  modeles: Array<{
    modele: string;
    appels: number;
    echecs: number;
    latence_ms: number | null;
    cout: number;
  }>;
}

/** Une organisation dont le plafond de dépense est plus bas que le général. */
export interface PlafondPropre {
  organisation_id: string;
  nom: string;
  plafond: number;
  depuis: string;
}

/** Ce qu'un dossier laisse partir vers une IA hébergée à l'étranger. */
export type NiveauDEnvoi = "aucun" | "texte" | "texte_et_image";

/** Un dossier dont l'envoi à l'étranger est réglé à part. */
export interface EnvoiPropre {
  organisation_id: string;
  nom: string;
  niveau: NiveauDEnvoi;
  depuis: string;
}

/** Le réglage commun de l'envoi à l'étranger, et les dossiers réglés à part. */
export interface EnvoisALEtranger {
  defaut: { niveau: NiveauDEnvoi; depuis: string };
  propres: EnvoiPropre[];
}

/** Trente jours de réponses de l'assistant, en nombres seulement. */
export interface QualiteDeLAssistant {
  justes: number;
  fausses: number;
  controles: Partial<Record<"retirer" | "completer" | "signaler", number>>;
}

export type AutoriteRequerante =
  "recette_des_finances" | "controle_fiscal" | "justice" | "cnil_inpdp" | "client_lui_meme";
export type PorteeDeRequisition = "metadonnees" | "archive" | "pieces";

/** Une réquisition : deux signatures de deux opérateurs avant toute remise. */
export interface RequisitionDeLaTour {
  id: string;
  societe: string;
  autorite: AutoriteRequerante;
  reference: string;
  portee: PorteeDeRequisition;
  motif: string;
  ouverte_le: string;
  close_le: string;
  depose_par: string;
  /** L'opérateur qui regarde est celui qui l'a déposée : il ne peut pas la signer aussi. */
  depose_par_moi: boolean;
  approuve_par: string | null;
  approuve_le: string | null;
  expiree: boolean;
  servie_le: string | null;
}

/** Ce que rend la remise d'une réquisition : l'inventaire, vérifiable par empreinte. */
export interface RequisitionServie {
  requisition: string;
  servie_le: string;
  pieces: number;
  inventaire: Array<Record<string, unknown>>;
}

/** Un établissement d'une société, vu de la tour. */
export interface EtablissementDeLaTour {
  id: string;
  nom: string;
  principal: boolean;
  ferme_le: string | null;
  motif: string | null;
  pieces_en_cours: number;
}

export type EtatFacturationAuto = Record<PerimetreDeFacturation, EtatDuPerimetreDeFacturation> & {
  /**
   * Les licences que la grille ne sait pas chiffrer (offre datée d'avant la grille du 17 octobre
   * 2026) : jamais facturées, jamais demandées (T18). Le CEO tranche le tarif ; la tour les compte.
   */
  licences_sans_tarif?: { nombre: number; plus_ancienne_depuis: string | null };
};

/** Une fonction du produit que la tour allume ou éteint (`plateforme.reglages_fonctions`). */
export type FonctionDuProduit = "notes_honoraires" | "micro_malica";

/** La décision en vigueur d'une fonction : allumée ou éteinte, pourquoi, depuis quand, par qui. */
export interface EtatDUneFonction {
  actif: boolean;
  motif: string;
  decide_le: string;
  decide_par_email: string | null;
  decide_par_nom: string | null;
}

export type EtatDesFonctions = Partial<Record<FonctionDuProduit, EtatDUneFonction>>;

/** Un compte de service (le relecteur de nuit) : son état en vigueur et son nom. */
export interface CompteDeService {
  code: string;
  libelle: string;
  actif: boolean;
  motif: string;
  decide_le: string;
}

/** Ce que la passe de nuit a fait pour un dossier, un jour LOCAL du dossier. */
export interface RelecturesDeNuitDuJour {
  /** « YYYY-MM-DD » ; nul pour un dossier sans fuseau. */
  jour: string | null;
  tenant_id: string;
  dossier: string;
  retenues: number;
  ecartees: number;
  /** Par motif `relecture.abstention.*`. */
  abstentions: Record<string, number>;
  pannes: number;
  epuisees: number;
  en_attente: number;
  plus_ancienne_nuits: number | null;
  en_retard: boolean;
  cout_usd: string;
  sans_cout: number;
}

/** Un passage de la passe de nuit, et comment il s'est arrêté. */
export interface PassageDeNuit {
  id: string;
  ouvert_le: string;
  raison: "termine" | "cede" | "coupe" | "fenetre_close" | "plafond" | "en_cours" | "interrompu";
  ferme_le: string | null;
  compteurs: {
    retenues?: number;
    ecartees?: number;
    abstentions?: number;
    pannes?: number;
    ecarts?: Record<string, number>;
  };
}

/** Le réglage de « Parler à Malica », tel que la tour le saisit. */
export interface ReglageDeLAssistant {
  modeleCourant: string;
  modeleDifficile: string;
  longueurDifficile: number;
  motsDifficiles: string[];
  effortCourant: "low" | "medium" | "high";
  effortDifficile: "low" | "medium" | "high";
  reflexionCourant: "disabled" | "between_tools" | "adaptive";
  reflexionDifficile: "disabled" | "between_tools" | "adaptive";
  iterationsMax: number;
  sortieMaxJetons: number;
  toursTransmis: number;
  /** Consultations du droit au plus dans une réponse. */
  conseilsMax: number;
}

/** Ce que la tour voit de « Parler à Malica ». */
export interface RelectureDeLAssistant {
  mode: "annoncer" | "retenir";
  sans_texte: "marquer" | "retirer";
  /** La recherche sur internet : offerte au modèle, ou non. */
  web: "active" | "coupee";
  motif: string;
  decide_le: string;
}

export interface EtatDeLAssistant {
  /** Les dernières versions de chaque partie, dans l'ordre où Malica lit les parties. */
  consignes: Array<{
    id: string;
    partie: string;
    texte: string;
    motif: string;
    decide_le: string;
  }>;
  reglage: {
    modele_courant: string;
    modele_difficile: string;
    longueur_difficile: number;
    mots_difficiles: string[];
    effort_courant: "low" | "medium" | "high";
    effort_difficile: "low" | "medium" | "high";
    reflexion_courant: "disabled" | "between_tools" | "adaptive";
    reflexion_difficile: "disabled" | "between_tools" | "adaptive";
    iterations_max: number;
    sortie_max_jetons: number;
    tours_transmis: number;
    conseils_max: number;
    motif: string;
    decide_le: string;
  } | null;
  modeles: string[];
  mois: { appels: number; cout: number };
  /**
   * Le plafond propre de l'assistant (défaut livré : 150 $ par mois), ce qu'il
   * en a dépensé sur Claude dans sa période, et s'il est atteint.
   */
  plafond: {
    plafond: number;
    periode: "jour" | "mois";
    depense: number;
    epuise: boolean;
    motif: string;
    decide_le: string;
  } | null;
}

/** Google (Document AI), qui relit la photo : il se compte en pages. */
interface GoogleDeSecours {
  lecteur: "google";
  modele: string;
  en_marche: boolean;
  /** Au-delà, aucune page ne part. */
  pages_par_mois: number;
  /** Les pages prises ce mois-ci. */
  pages: number;
  epuise: boolean;
  /** Ce que Google ne facture pas, par mois. */
  pages_gratuites: number;
  prix_mille_usd: number;
}

/** Un modèle, qui comprend le texte lu : il se compte en dollars. */
interface ModeleDeSecours {
  lecteur: "modele";
  fournisseur: string;
  modele: string;
  role: string;
  en_marche: boolean;
  /** Dollars par mois. */
  plafond: number;
  depense: number;
  epuise: boolean;
}

/** Une IA de secours, telle que la tour la voit. */
export type IaDeSecours = GoogleDeSecours | ModeleDeSecours;

/** Les IA de secours dans l'ordre où elles essaient, et les modèles qu'on peut choisir. */
export interface EtatDesSecours {
  ordre: IaDeSecours[];
  modeles: Array<{ fournisseur: string; modele: string; role: string }>;
}

/** Ce que la tour règle d'une IA ; sa place dans le tableau est son rang. */
export type ReglageDUneIaDeSecours =
  | Pick<GoogleDeSecours, "lecteur" | "en_marche" | "pages_par_mois">
  | (Pick<ModeleDeSecours, "lecteur" | "modele" | "role" | "en_marche"> & { plafond: string });

/** Un fournisseur d'IA branché par la tour : comment l'appeler, jamais sa clé. */
export interface FournisseurIa {
  fournisseur: string;
  protocole: "anthropic" | "openai" | "gemini";
  url: string;
  acces: "cle" | "gcp";
  /** Le NOM de la variable d'environnement du serveur qui porte la clé ; `null` pour `gcp`. */
  cle_env: string | null;
  delai_ms: number;
  motif: string;
  decide_le: string;
}

/** Un maillon de la chaîne des zones (rang 1 le principal, rang 2 le repli). */
export interface MaillonDesZones {
  rang: 1 | 2;
  fournisseur: string;
  modele: string;
  periode: "jour" | "mois";
  plafond: number;
  depense: number;
  epuise: boolean;
  motif: string;
  decide_le: string;
  protocole: FournisseurIa["protocole"];
  url: string;
  acces: FournisseurIa["acces"];
}

/** La chaîne des zones, les fournisseurs branchés, les modèles possibles, les dernières pannes. */
export interface EtatDesZones {
  maillons: MaillonDesZones[];
  fournisseurs: FournisseurIa[];
  modeles: Array<{ fournisseur: string; modele: string; prix_entree: number; prix_sortie: number }>;
  pannes: Array<{ le: string; modele: string; erreur: string }>;
}

/**
 * Un verdict Play Integrity de l'application Android, tel que le journal le garde
 * (`apps/api/src/integrite-play.ts`) : jamais un jeton, jamais l'acteur.
 */
export interface VerdictDIntegriteDeLaTour {
  id: number;
  le: string;
  issue: "ok" | "refus" | "erreur";
  societe: string | null;
  version: string | null;
  /** Une clé absente n'a pas été consignée : un verdict ancien n'en porte que six. */
  detail: {
    concorde?: boolean;
    motif?: string;
    appareil?: string;
    application?: string;
    licence?: string;
    activite?: string;
    android?: number;
    play_protect?: string;
    risque_d_acces?: string;
    erreur?: string;
  };
}

/** L'intégrité de l'application vue de la tour, sur les jours que le journal conserve. */
export interface IntegriteDeLaTour {
  jours: number;
  compte: { ok: number; refus: number; erreur: number };
  derniers: VerdictDIntegriteDeLaTour[];
}

export interface ReglageDesQuestions {
  /** Le nombre de questions par mois, sous le code de chaque offre. */
  parOffre: Record<string, number>;
  /** En tout, pendant l'essai. */
  essai: number;
  /** Par mois et par comptabilité. */
  comptabilite: number;
  lots: LotDeQuestions[];
}

/** La page « Questions à Malica » de la tour (`plateforme.questions_de_la_tour`). */
export interface QuestionsDeLaTour {
  reglage: {
    essai: number;
    comptabilite: number;
    lots: LotDeQuestions[];
    offres: { code: string; libelle: string; questions: number }[];
  };
  /** En dollars : la moyenne mesurée, ou le repère tant qu'elle porte sur trop peu de réponses. */
  cout_par_question: string;
  dons: {
    id: string;
    nom: string;
    nombre: number;
    chaque_mois: boolean;
    motif: string;
    donne_le: string;
    utilisees: number;
  }[];
  mois: {
    origine: "offre" | "recharge" | "don" | "comptabilite" | "plateforme";
    questions: number;
    cout: string;
  }[];
}

/** Le réglage du conseil cité, tel que la tour le saisit. */
export interface ReglageDuConseilCite {
  modeleCourant: string;
  modeleDifficile: string;
  longueurDifficile: number;
  motsDifficiles: string[];
  corpusDistinctsDifficile: number;
  passagesMax: number;
  distanceMax: string;
  distanceMaxMots: string;
  sortieMaxJetons: number;
}

/** Ce que la tour voit du conseil cité. */
export interface EtatDuConseilCite {
  consignes: Array<{ id: string; texte: string; motif: string; decide_le: string }>;
  reglage: {
    modele_courant: string;
    modele_difficile: string;
    longueur_difficile: number;
    mots_difficiles: string[];
    corpus_distincts_difficile: number;
    passages_max: number;
    distance_max: number;
    distance_max_mots: number;
    sortie_max_jetons: number;
    motif: string;
    decide_le: string;
  } | null;
  modeles: string[];
  mois: { appels: number; cout: number };
}

/**
 * Une panne vue par la tour (le dirigeant, 23 novembre 2026) : d'un dossier (`dossier`),
 * ou hors dossier — une panne d'écran, un plantage, un signalement d'une personne.
 */
export interface PanneDeLaTour {
  source: "dossier" | "panne" | "plantage" | "personne";
  id: string;
  tenant_id: string | null;
  /** La société ou la comptabilité du dossier ; null hors dossier. */
  societe: string | null;
  /** L'endroit du code qui a signalé, tel que l'application le nomme. */
  ou: string;
  message: string;
  version: string | null;
  /** La plateforme ou l'appareil. */
  plateforme: string | null;
  /** L'instant, ISO 8601, à la microseconde : la page suivante reprend exactement là. */
  at: string;
}

export interface TourRepository {
  suisJePlateforme(): Promise<boolean>;
  /** Le journal des pannes de tous les utilisateurs, du plus récent : `avant`, la dernière ligne lue. */
  pannes(avant?: RepereDeLaTour | null, limite?: number): Promise<PanneDeLaTour[]>;
  /** Clore un signalement ou une panne hors dossier : une marque datée, rien n'est effacé. */
  cloreLeSignalement(id: string): Promise<{ le: string }>;
  /** « Tout est réglé » sur le journal d'un dossier : une marque datée, rien n'est effacé. */
  reglerLesPannes(tenantId: string): Promise<{ le: string }>;
  /** Tous les cabinets et toutes les PME, avec ou sans cabinet : des compteurs et des états. */
  clients(): Promise<{ cabinets: CabinetDeLaTour[]; pme: PmeDeLaTour[] }>;
  /** Les derniers gestes de la tour sur une licence. */
  interventions(licenceId: string): Promise<InterventionDeLaTour[]>;
  /** Suspendre une licence, motivé (`plateforme.suspendre`). */
  suspendre(licenceId: string, motif: string): Promise<unknown>;
  /** Reprendre une licence suspendue, motivé (`plateforme.reprendre`). */
  reprendre(licenceId: string, motif: string): Promise<unknown>;
  /** Ce qu'un avantage changerait, licence par licence : joué puis annulé, rien n'est écrit. */
  avantagesApercu(
    licences: string[],
    avantage: AvantageDeLaTour,
    envoi: string,
  ): Promise<ResultatDUnAvantage[]>;
  /** Accorder un avantage à une licence ou à plusieurs, motivé ; un refus n'arrête pas les autres. Le même `envoi` rejoué n'accorde rien de plus. */
  avantagesAccorder(
    licences: string[],
    avantage: AvantageDeLaTour,
    motif: string,
    envoi: string,
  ): Promise<ResultatDUnAvantage[]>;
  /** Arrêter aujourd'hui une durée offerte, motivé (`plateforme.offert_arreter`). */
  offertArreter(licenceId: string, motif: string): Promise<unknown>;
  /** Les rappels d'une adresse à prouver, et les comptes qui naissent d'une même provenance. */
  reglageDeLAdresse(): Promise<ReglageDeLAdresse>;
  /** `rappelsJours` : les jours après la déclaration de l'adresse, croissants, cinq au plus. */
  reglerLAdresse(
    rappelsJours: number[],
    comptesParJour: number,
    motif: string,
  ): Promise<ReglageDeLAdresse>;
  /** La passe de nuit : son réglage et l'état du relecteur, libellé dans la langue demandée. */
  reglageRelectureNuit(
    locale: string,
  ): Promise<{ reglage: ReglageRelectureNuit | null; compte: CompteDeService | null }>;
  reglerRelectureNuit(
    reglage: {
      actif: boolean;
      fenetreDebut: string;
      fenetreFin: string;
      plafondUsd24hPlateforme: string;
      plafondUsd24hDossier: string;
      relecturesMax24hDossier: number;
      partMaxPlafondMensuel: string;
      alerteRetardNuits: number;
    },
    motif: string,
  ): Promise<unknown>;
  /** Activer ou révoquer un compte de service, sans déploiement. */
  reglerCompteDeService(code: string, actif: boolean, motif: string): Promise<unknown>;
  relecturesDeNuit(): Promise<{ lignes: RelecturesDeNuitDuJour[]; passages: PassageDeNuit[] }>;
  grilleEnVigueur(): Promise<GrilleProposee | null>;
  trousDeLaGrille(
    effectiveFrom: string,
    offres: LigneDOffre[],
    recharges: LigneDeRecharge[],
  ): Promise<Array<{ code: string; detail: string }>>;
  publierGrille(
    effectiveFrom: string,
    offres: LigneDOffre[],
    recharges: LigneDeRecharge[],
    motif: string,
  ): Promise<unknown>;
  /** La fiscalité en vigueur, son historique daté, la prochaine échéance et le journal des gestes. */
  fiscaliteLire(): Promise<FiscaliteDeLaTour>;
  /** Contrôle une plage de jours : les trous et les chevauchements, et la couverture de la prochaine échéance. */
  fiscaliteControler(du: string, au: string): Promise<ControleFiscalDeLaTour>;
  /**
   * Publier une nouvelle période fiscale (taux en fraction décimale, timbre en dinars ; `null` = inchangé),
   * à une date FUTURE ; la référence légale et le motif sont obligatoires (refus nommés).
   */
  fiscalitePublier(
    aPartirDu: string,
    taux: string | null,
    timbre: string | null,
    code: string | null,
    reference: string,
    motif: string,
  ): Promise<Record<string, unknown>>;
  /** Combler un trou PASSÉ (jamais une ligne existante modifiée) ; mêmes obligations, tout ou rien. */
  fiscaliteCombler(
    du: string,
    au: string,
    taux: string | null,
    timbre: string | null,
    code: string | null,
    reference: string,
    motif: string,
  ): Promise<Record<string, unknown>>;
  licences(): Promise<LicenceVueDeLaTour[]>;
  reglagePaiement(): Promise<ReglagePaiementDeLaTour>;
  prestatairesDePaiement(locale: string): Promise<PrestataireDePaiement[]>;
  reglerPaiement(
    prestataire: string,
    urlApi: string | null,
    urlRetour: string | null,
    motif: string,
  ): Promise<unknown>;
  /** Les CGV en vigueur (version, adresse publique, depuis quand), ou `null`. */
  cgvEnVigueur(): Promise<{ version: string; url: string; valide_des: string } | null>;
  /** Publier une version des CGV : datée, motivée ; refus `refus.cgv.mal_formees`. */
  reglerCgv(version: string, url: string, valideDes: string, motif: string): Promise<unknown>;
  emetteur(): Promise<OrganisationEmettrice | null>;
  chercherOrganisations(texte: string): Promise<OrganisationEmettrice[]>;
  /** Les membres d'une organisation et le titulaire de sa licence (plateforme, lecture). */
  membresDeLOrganisation(organisationId: string): Promise<
    Array<{
      user_id: string;
      email: string | null;
      nom: string | null;
      role: string | null;
      depuis: string | null;
      titulaire_licence: boolean;
    }>
  >;
  /** Confier une société sans membre à son premier dirigeant (un compte existant). */
  confierOrganisation(
    organisationId: string,
    email: string,
  ): Promise<{ organisation_id: string; dirigeant: string; licence: string | null }>;
  /** Archiver une organisation, motif à l'appui ; rien ne s'efface. */
  archiverOrganisation(
    organisationId: string,
    motif: string,
  ): Promise<{ organisation_id: string; archivee_le: string }>;
  /** Rétablir une société archivée, motif à l'appui : elle recompte. Idempotent. */
  reactiverOrganisation(
    organisationId: string,
    motif: string,
  ): Promise<{ organisation_id: string; reactivee_le: string | null; deja_active: boolean }>;
  /** Les sociétés archivées, de la plus récemment archivée : la liste des PME ne les montre plus. */
  societesArchivees(): Promise<SocieteArchiveeDeLaTour[]>;
  designerEmetteur(organisationId: string, valideDes: string, motif: string): Promise<unknown>;
  /** Les comptes qui ont l'accès total à toutes les organisations (plateforme, lecture). */
  accesTotal(): Promise<AccesTotalEnVigueur[]>;
  /** Le journal d'audit de la tour, du plus récent : `avant`, la dernière ligne lue ; `prefixe` pour filtrer. */
  journal(
    avant: RepereDeLaTour | null,
    limite: number,
    prefixe: string | null,
  ): Promise<LigneDuJournalDeLaTour[]>;
  /** Les textes de courriel en vigueur, par clé et par langue. */
  gabarits(): Promise<GabaritDeLaTour[]>;
  /** Les opérateurs de la plateforme. */
  operateurs(): Promise<OperateurDeLaTour[]>;
  /** Le catalogue des références réglementaires : valeur, source, date, confiance. */
  catalogue(filtre: FiltreDuCatalogue): Promise<CatalogueDeLaTour>;
  /** Voir un client sans le devenir : en nombres, motif obligatoire, consultation journalisée. */
  consulterUnClient(organisationId: string, motif: string): Promise<ClientVuParLeSupport>;
  /** Les lectures qui attendent au-delà du seuil d'alerte, par dossier, état et cause. */
  lecturesEnAttente(): Promise<LectureEnAttente[]>;
  /** Le chemin d'une pièce, sans montant : motif obligatoire, consultation journalisée. */
  parcoursDUnePiece(reference: string, motif: string): Promise<ParcoursDUnePiece>;
  seuilsDeLecture(organisationId: string): Promise<SeuilDeLecture[]>;
  /** Poser le seuil propre d'une organisation, plus exigeant que le général ; `null` le retire. */
  reglerSeuilDeLecture(
    organisationId: string,
    code: string,
    valeur: string | null,
    motif: string,
  ): Promise<SeuilDeLecture[]>;
  depenseIaDuMois(): Promise<DepenseIaDuMois>;
  envois(): Promise<EnvoisALEtranger>;
  /** `organisationId` nul règle le défaut ; `niveau` nul rend un dossier à ce défaut. */
  reglerEnvoiDeLaLecture(
    organisationId: string | null,
    niveau: NiveauDEnvoi | null,
    motif: string,
  ): Promise<NiveauDEnvoi>;
  /** `cabinetId` nul règle le défaut ; des plafonds nuls rendent un cabinet à ce défaut. */
  reglerVerifications(
    cabinetId: string | null,
    parJour: number | null,
    decouvertes: number | null,
    motif: string,
  ): Promise<PlafondsDeVerification>;
  plafondsPropres(): Promise<PlafondPropre[]>;
  /** Baisser le plafond de dépense d'une organisation, jamais au-dessus du général. */
  reglerPlafondPropre(
    organisationId: string,
    plafondUsd: string,
    motif: string,
  ): Promise<PlafondPropre[]>;
  retirerPlafondPropre(organisationId: string, motif: string): Promise<PlafondPropre[]>;
  qualiteDeLAssistant(): Promise<QualiteDeLAssistant>;
  requisitions(): Promise<RequisitionDeLaTour[]>;
  /** Déposer une réquisition : la première signature. */
  deposerRequisition(demande: {
    organisationId: string;
    autorite: AutoriteRequerante;
    reference: string;
    portee: PorteeDeRequisition;
    motif: string;
    closeLe: string;
  }): Promise<RequisitionDeLaTour[]>;
  /** La seconde signature, par un autre opérateur. */
  signerRequisition(id: string): Promise<RequisitionDeLaTour[]>;
  /** Remettre l'inventaire : la remise s'inscrit au journal du client. */
  servirRequisition(id: string): Promise<RequisitionServie>;
  etablissements(organisationId: string): Promise<EtablissementDeLaTour[]>;
  /** Fermer un établissement : `archive` est faux tant que des pièces y sont en cours. */
  fermerEtablissement(id: string, motif: string): Promise<{ archive: boolean; pieces: number }>;
  /** Accorder l'accès total à un opérateur, soi compris, motif à l'appui. */
  accorderAccesTotal(
    email: string,
    motif: string,
  ): Promise<{ decision: string; personne: string; actif: true }>;
  /** Retirer l'accès total, motif à l'appui. */
  retirerAccesTotal(
    personne: string,
    motif: string,
  ): Promise<{ decision: string; personne: string; actif: false }>;
  /** Le réglage de l'abonnement en vigueur : le report d'un mois, l'année et ses mois offerts. */
  reglageAbonnement(): Promise<ReglageAbonnement>;
  reglerAbonnement(
    reportMois: 0 | 1,
    annuelOuvert: boolean,
    annuelMoisOfferts: number,
    essaiJours: number,
    renouvellementDelaiJours: number,
    releveBlocageJours: number,
    releveSuspensionJours: number,
    motif: string,
  ): Promise<unknown>;
  /** Les relevés des comptabilités qui attendent leur paiement. */
  relevesAEncaisser(): Promise<ReleveAEncaisser[]>;
  /**
   * Inscrire le virement d'un relevé, au montant exact (D10) : sa facture naît, réglée. Un
   * refus revient en `refus.virement.*` ou `refus.releve.deja_regle`.
   */
  encaisserVirement(
    releveId: string,
    montant: string,
    le: string,
    reference: string,
  ): Promise<{ facture_id: string; numero: string }>;
  /** Le plafond de dépense IA par organisation et par mois (dollars), en vigueur ; `null` sans réglage. */
  reglageIa(): Promise<{
    plafond_usd_par_org_mois: string;
    motif: string;
    decide_le: string;
    /** Les organisations qui l'ont atteint ce mois-ci : leurs images ne partent plus. */
    atteints: string[];
  } | null>;
  /** La tour règle le plafond IA : daté et motivé ; rien ne se réécrit (ANO-029). */
  reglerIa(plafondUsd: string, motif: string): Promise<unknown>;
  /** « Parler à Malica » : consigne, ses versions, réglage, modèles, coût du mois. */
  assistantEtat(): Promise<EtatDeLAssistant | null>;
  /** Publier une version nouvelle de la consigne de l'assistant : datée, motivée, en ajout seul. */
  publierConsigneDeLAssistant(partie: string, texte: string, motif: string): Promise<unknown>;
  /** Régler l'assistant : modèles, règle de difficulté, effort, réflexion, bornes. */
  reglerAssistant(reglage: ReglageDeLAssistant, motif: string): Promise<unknown>;
  /**
   * Régler le plafond PROPRE de l'assistant (défaut livré : 150 $ par mois) :
   * au-delà, il passe au repli DeepSeek ; la lecture des pièces n'en est pas
   * touchée. Daté, motivé, en ajout seul.
   */
  reglerPlafondDeLAssistant(
    plafondUsd: string,
    periode: "jour" | "mois",
    motif: string,
  ): Promise<unknown>;
  /**
   * Ce que Malica fait d'une réponse que le cabinet doit relire (`annoncer` :
   * affichée, marquée, envoyée ; `retenir` : seul le message de relecture) et
   * d'un corpus qui ne répond pas (`marquer` : elle répond, ses chiffres de
   * mémoire marqués « non vérifié » ; `retirer` : la règle stricte).
   */
  relectureDeLAssistant(): Promise<RelectureDeLAssistant | null>;
  /** Inscrire une décision nouvelle : datée, motivée, en ajout seul. */
  reglerRelectureDeLAssistant(
    mode: RelectureDeLAssistant["mode"],
    sansTexte: RelectureDeLAssistant["sans_texte"],
    web: RelectureDeLAssistant["web"],
    motif: string,
  ): Promise<unknown>;
  /** Les IA de secours, dans leur ordre : marche, budget et ce qui en est pris ce mois-ci. */
  secours(): Promise<EtatDesSecours>;
  /** Les régler ensemble : l'ordre du tableau est leur rang. Daté, motivé, tout ou rien. */
  reglerSecours(ordre: readonly ReglageDUneIaDeSecours[], motif: string): Promise<EtatDesSecours>;
  /**
   * La lecture des zones que le moteur n'a pas lues (10 décembre 2026) : sa chaîne, à part de la
   * désignation, et les fournisseurs d'IA branchés — « plug and play », sans code.
   */
  zones(): Promise<EtatDesZones>;
  /**
   * Les contrôles Play Integrity de l'application Android : le compte par issue et les derniers
   * verdicts, en observation — rien n'est jamais refusé à l'appareil.
   */
  integrite(): Promise<IntegriteDeLaTour>;
  /** La tour règle un rang de la chaîne des zones : fournisseur, modèle, période, plafond. */
  reglerZones(
    rang: 1 | 2,
    fournisseur: string,
    modele: string,
    periode: "jour" | "mois",
    plafondUsd: string,
    motif: string,
  ): Promise<unknown>;
  /** La tour branche ou règle un fournisseur : protocole, URL, accès, délai. Daté, motivé. */
  reglerFournisseurIa(
    fournisseur: string,
    protocole: FournisseurIa["protocole"],
    url: string,
    acces: FournisseurIa["acces"],
    cleEnv: string | null,
    delaiMs: number,
    motif: string,
  ): Promise<unknown>;
  /** Le conseil cité (Claude sur le corpus) : consigne, ses versions, réglage, modèles, coût du mois. */
  conseilCiteEtat(): Promise<EtatDuConseilCite | null>;
  /** Publier une version nouvelle de la consigne du conseil cité : datée, motivée, en ajout seul. */
  publierConsigneDuConseil(texte: string, motif: string): Promise<unknown>;
  /** Régler le conseil cité : modèles, règle de difficulté, seuils de recherche. */
  reglerConseilCite(reglage: ReglageDuConseilCite, motif: string): Promise<unknown>;
  /** Les factures : le réglage en vigueur (série, impression, banque) et ceux qui viennent. */
  reglageFactures(): Promise<{
    en_vigueur: ReglageDesFactures | null;
    a_venir: ReglageDesFactures[];
  }>;
  /** La tour règle les factures : daté (aujourd'hui ou plus tard), motivé, en ajout seul. */
  reglerFactures(reglage: SaisieDesFactures, valideDes: string, motif: string): Promise<unknown>;
  /** Les dernières factures émises, toutes sociétés et tous cabinets. */
  facturesEmises(): Promise<FactureDeLaTour[]>;
  /** L'argent reçu et pas encore imputé, licence par licence : il s'applique de lui-même. */
  soldesCrediteurs(): Promise<SoldeCrediteur[]>;
  /** Le droit de timbre à déclarer, mois par mois, le plus récent d'abord. */
  timbreADeclarer(): Promise<TimbreDUnMois[]>;
  /**
   * Inscrire le remboursement d'un solde, fait à la banque ou chez le prestataire : il cesse
   * de compter. La licence ou la comptabilité, la référence du remboursement, son motif.
   */
  rembourserSolde(
    licenceId: string | null,
    cabinetId: string | null,
    reference: string,
    motif: string,
  ): Promise<{ montant: string; devise: string }>;
  /** Tout ce qui attend une personne : une ligne par objet bloqué, sa cause, sa porte. */
  aTraiter(): Promise<LigneATraiter[]>;
  /** Le compteur de la tour : le total, le plus ancien, par famille. */
  aTraiterResume(): Promise<ResumeATraiter>;
  /** Reprendre l'effet d'un paiement reçu dont l'effet avait échoué (une fois, motif à l'appui). */
  paiementReprendre(paiementId: string, motif: string): Promise<unknown>;
  /** Rembourser ce qui reste d'un paiement dont l'effet ne peut plus se produire. */
  paiementRembourser(paiementId: string, reference: string, motif: string): Promise<unknown>;
  /** Trancher une anomalie du prestataire : `mettre_en_solde` ou `rembourser`. */
  paiementTrancherAnomalie(
    paiementId: string,
    decision: "mettre_en_solde" | "rembourser",
    motif: string,
    reference: string | null,
    unites: string | null,
  ): Promise<unknown>;
  /** Constater un argent reçu chez le prestataire que rien n'avait dit, au montant signé par la tour. */
  paiementConstater(
    paiementId: string,
    reference: string,
    unites: string,
    motif: string,
  ): Promise<unknown>;
  /** Reposer la demande d'une licence dont la demande n'avait pas pu se poser. */
  demandeReposer(licenceId: string, motif: string): Promise<unknown>;
  /** Clore, par une décision signée, un blocage nommé qui n'a pas d'autre sortie (avis sans destinataire). */
  blocageClore(famille: string, objetId: string, motif: string): Promise<unknown>;
  /** Reposter le courriel d'une notification dont le canal a échoué. */
  notificationReposter(envoiId: string, motif: string): Promise<unknown>;
  /** Reprogrammer, aujourd'hui, la descente d'offre qu'une cause avait refusée. */
  descenteReprogrammer(licenceId: string, motif: string): Promise<unknown>;
  /** Clore, par une décision signée, la descente d'offre refusée. */
  descenteClore(licenceId: string, motif: string): Promise<unknown>;
  /** Rejouer une licence ou une comptabilité que le passage du jour a laissée en erreur. */
  facturationRejouer(
    perimetre: "pme" | "cabinets",
    objetId: string,
    motif: string,
  ): Promise<unknown>;
  /** Accorder un délai exceptionnel à une demande due (dernier jour ouvert). */
  demandeProlonger(demandeId: string, jusquAu: string, motif: string): Promise<unknown>;
  /** Constater un virement reçu pour un relevé, quel qu'en soit le montant. */
  virementConstater(
    releveId: string,
    montant: string,
    le: string,
    reference: string,
    motif: string,
  ): Promise<unknown>;
  /** Retirer une demande impayée, motivé : son paiement devient « remplacé » (`plateforme.demande_retirer`). */
  demandeRetirer(demandeId: string, motif: string): Promise<unknown>;
  /** Résilier une licence qu'aucune société ne sert, motivé (`plateforme.licence_resilier`). */
  licenceResilier(licenceId: string, motif: string): Promise<unknown>;
  /** Prolonger l'essai ouvert d'une licence jusqu'au jour donné, motivé (`plateforme.essai_prolonger`). */
  essaiProlonger(licenceId: string, jusquAu: string, motif: string): Promise<unknown>;
  /** Désigner la société d'une licence sans société. */
  licenceRattacher(licenceId: string, societeId: string, motif: string): Promise<unknown>;
  /** Ouvrir la licence d'une société qui n'en porte aucune. */
  licenceOuvrir(societeId: string, motif: string): Promise<unknown>;
  /** Désigner un autre titulaire quand l'actuel ne peut être nommé sur aucune facture. */
  licenceDesignerTitulaire(licenceId: string, titulaireId: string, motif: string): Promise<unknown>;
  /** Demander le relevé d'un mois que la fenêtre de rattrapage avait laissé passer. */
  echeanceDemander(cabinetId: string, periode: string, motif: string): Promise<unknown>;
  /** Passer en pertes une échéance de cabinet hors fenêtre, par un acte signé. */
  echeancePasserEnPertes(cabinetId: string, periode: string, motif: string): Promise<unknown>;
  /** Repasser ce qu'une coupure du périmètre a laissé. */
  facturationRattraper(perimetre: "pme" | "cabinets", motif: string): Promise<unknown>;
  /** Envoyer une fois un courriel de facture que la préférence de la personne avait arrêté. */
  courrielTransmettre(envoiId: string, motif: string): Promise<unknown>;
  /** Décider si la catégorie du courriel d'un envoi abandonné passe outre les préférences (décision du CEO). */
  reglerTransactionnel(envoiId: string, passerOutre: boolean, motif: string): Promise<unknown>;
  /** Clore une notification de paiement inconnue : `constatee` ou `sans_argent`. */
  notificationInconnueClasser(
    notificationId: string,
    decision: "constatee" | "sans_argent",
    motif: string,
  ): Promise<unknown>;
  /**
   * Renvoyer le courriel d'une facture de société déjà émise. `deja` : un courriel de cette
   * facture est déjà décidé dans la fenêtre du moteur, rien n'est reposé.
   */
  renvoyerFacture(
    factureId: string,
    motif: string,
  ): Promise<{ numero: string; deja: boolean; poste?: boolean; abandon?: string | null }>;
  /**
   * Émettre un avoir MANUEL sur une facture émise : la raison est obligatoire, le montant HT par
   * défaut est tout ce qui reste à créditer. La base refuse l'avoir sans raison, au-delà du
   * reste, ou un second pour le même motif. Le client est prévenu une fois ; rien ne part à TTN.
   */
  emettreAvoir(
    factureId: string,
    raison: string,
    montantHt: string | number | null,
    choix: ChoixDeLAvoir,
  ): Promise<AvoirEmis>;
  /** La facture corrigée telle qu'elle serait : identité, montant, reste à régler. */
  remplacementLire(
    factureId: string,
    erreurDeNotrePart: boolean,
    correction: CorrectionDeFacture | null,
  ): Promise<RemplacementLu>;
  /** Le hors-taxe des jours non servis si la période de cette facture s'arrête ce jour-là. */
  creditALArret(factureId: string, arretLe: string): Promise<string>;
  /** Dire si l'abonnement continue ou s'arrête, pour un avoir émis sans ce choix sur une période en cours. */
  avoirSuiteDire(
    avoirId: string,
    suite: "geste" | "arret",
    arretLe: string | null,
    motif: string,
  ): Promise<unknown>;
  /** Valider la demande d'avoir d'une autre personne (double validation, si elle est ouverte). */
  validerAvoir(demandeId: string, motif: string): Promise<AvoirEmis>;
  /** Refuser la demande d'avoir d'un autre, ou retirer la sienne. */
  refuserAvoir(demandeId: string, motif: string): Promise<{ demande_id: string }>;
  avoirsAValider(): Promise<AvoirAValider[]>;
  secondePersonne(): Promise<SecondePersonne>;
  reglerSecondePersonne(des: string | null, motif: string): Promise<SecondePersonne>;
  /** Les annonces de changement de prix : celles faites, celles qui restent à faire. */
  annoncesDePrix(): Promise<AnnonceDePrix[]>;
  /**
   * Annoncer (ou reprendre l'annonce de) un changement de prix : une alerte par personne, une
   * seule fois ; une personne qui échoue reste à reprendre. Rien n'est envoyé hors de l'application.
   */
  reprendreAnnonceDePrix(grilleId: string): Promise<{
    grille_id: string;
    emis: number;
    erreurs: number;
    annoncee: boolean;
    en_retard: boolean;
  }>;
  /** L'émission automatique : pour chaque périmètre, la décision en vigueur et le dernier passage. */
  reglageFacturationAuto(): Promise<EtatFacturationAuto>;
  /** La tour ouvre ou coupe un périmètre de l'émission : daté, motivé, en ajout seul. */
  reglerFacturationAuto(
    perimetre: PerimetreDeFacturation,
    actif: boolean,
    rattrapageMois: number,
    motif: string,
  ): Promise<unknown>;
  /** Les fonctions du produit que la tour tient : pour chacune, la décision en vigueur. */
  fonctions(): Promise<EtatDesFonctions>;
  /** La tour allume ou éteint une fonction : daté, motivé, en ajout seul. */
  reglerFonction(
    fonction: FonctionDuProduit,
    actif: boolean,
    motif: string,
  ): Promise<EtatDUneFonction>;
  /** Les questions à Malica : le réglage en vigueur, ce qui est donné, l'usage et le coût du mois. */
  questions(): Promise<QuestionsDeLaTour>;
  /** Les nombres par offre, l'essai, les comptabilités et les lots : effet immédiat. */
  reglerQuestions(reglage: ReglageDesQuestions, motif: string): Promise<void>;
  donnerQuestions(
    tenantId: string,
    nombre: number,
    chaqueMois: boolean,
    motif: string,
  ): Promise<void>;
  arreterDonDeQuestions(donId: string, motif: string): Promise<void>;
  /** Le calendrier d'une juridiction : règle de report, jours fériés, reports publiés. */
  calendrier(juridiction: string): Promise<CalendrierDeLaJuridiction>;
  poserJourFerie(input: {
    juridiction: string;
    mois: number | null;
    jour: number | null;
    le: string | null;
    libelle: string;
    source: string;
  }): Promise<{ id: string }>;
  retirerJourFerie(id: string, motif: string): Promise<{ id: string }>;
  publierReport(input: {
    juridiction: string;
    code: string;
    periode: string;
    nouvelleDate: string;
    motif: string;
    source: string;
  }): Promise<{ id: string }>;
  retirerReportPublie(id: string, motif: string): Promise<{ id: string }>;
}

export interface RechargeAutomatique {
  active: boolean;
  recharge_code: string | null;
  plafond_mois_ht: string | null;
  decide_le: string | null;
  /**
   * Un débit automatique est ouvert chez un prestataire (D4). Sans lui, la recharge
   * automatique ne peut pas se payer d'avance : elle ne s'active pas.
   */
  disponible: boolean;
  /**
   * La cause, nommée (une clé de refus), d'une recharge automatique « active » qui ne peut pas s'acheter ;
   * `null` quand elle est opérante ou arrêtée. Jamais un « active » qui ne dit pas qu'il ne fait rien.
   */
  inoperante: string | null;
}

/** Une demande d'avoir ouverte, telle qu'un second opérateur la lit avant de trancher. */
export interface AvoirAValider {
  demande_id: string;
  facture: string;
  societe: string | null;
  raison: string;
  suite: "arret" | "geste" | "remplacee" | null;
  arret_le: string | null;
  demandee_par: string | null;
  demandee_par_moi: boolean;
}

/** À partir de quel montant hors taxe un avoir attend un second opérateur ; `null` : jamais. */
export interface SecondePersonne {
  des: string | null;
  operateurs: number;
}

/** Une ligne de « à traiter » : un objet qui attend une personne, et la porte qui le sort. */
export interface LigneATraiter {
  famille: string;
  objet_id: string;
  societe: string | null;
  montant: string | null;
  devise: string | null;
  depuis: string | null;
  cle_du_refus: string | null;
  porte: string | null;
}

/** Le compteur de « à traiter » : le total, le plus ancien, le nombre par famille. */
export interface ResumeATraiter {
  n: number;
  plus_ancien: string | null;
  par_famille: Record<string, number>;
}

/** Le droit de timbre des factures et des avoirs émis dans un mois, à déclarer ensemble. */
export interface TimbreDUnMois {
  /** Le premier jour du mois d'émission. */
  mois: string;
  devise: string;
  factures: number;
  timbre_des_factures: string;
  avoirs: number;
  timbre_des_avoirs: string;
  /** Les avoirs émis sans timbre avant la règle, à régulariser avec ce mois. */
  a_regulariser: string[];
  timbre_a_regulariser: string;
  total: string;
}

/** Un solde créditeur que la tour voit : de l'argent reçu, pas encore imputé à une facture. */
export interface SoldeCrediteur {
  /** Le solde d'une licence (PME), ou d'une comptabilité : l'un des deux. */
  licence_id: string | null;
  cabinet_id: string | null;
  societe: string | null;
  titulaire: string;
  solde: string;
  devise: string | null;
  /** Combien de liens payés deux fois l'alimentent (8.3). */
  doubles: number;
  depuis: string | null;
  /** Les numéros des avoirs qui l'alimentent. */
  avoirs: string[];
}

/* ============================================================================
 * La fabrique de lecteurs — ce que les écrans lisent d'elle, et rien de plus.
 *
 * ============================================================== POURQUOI
 *
 * La fabrique tourne de bout en bout côté serveur depuis le 20 octobre 2026,
 * et aucun écran ne la montrait. Ce port est la frontière de ce que les
 * écrans en voient, et il se limite STRICTEMENT aux méthodes que
 * `contrat/rpc.json` sert sous le dépôt « fabrique » : une méthode de plus
 * ici, et `verticals/malica-office/__tests__/contrat.test.ts` échoue avant
 * l'usage.
 *
 * ======================================================= CE QU'IL N'EXPOSE PAS
 *
 * Aucun réglage de signature, aucune borne, aucun seuil de promotion. Un écran
 * qui les afficherait ferait croire qu'il les arrête — or c'est le référentiel
 * qui les arrête (R4, R10).
 *
 * Et pas `contexteDeDesignation` : cette méthode-là est sur le chemin de la
 * désignation, elle ne rend que les deux états qui tournent, et un écran bâti
 * dessus perd une recette au moment précis où elle vient d'être suspendue.
 * `recettes` est la lecture du REGARD, et les deux ne se confondent pas.
 * ========================================================================= */

/** Les états du cycle de vie d'une recette. Ce sont ceux de `fabrique.etat_t`. */
export type EtatDUneRecette =
  "candidate" | "evaluee" | "observation" | "active" | "suspendue" | "retiree";

/**
 * Une version de recette, dans l'état où elle est.
 *
 * ========================================== POURQUOI PAS `contexteDeDesignation`
 *
 * Celle-là est sur le chemin de la DÉSIGNATION et ne rend que `observation` et
 * `active` — c'est ce qui fait qu'une suspension suffit à renvoyer la pièce
 * suivante vers le modèle. Un écran qui s'en servirait pour montrer la
 * fabrique PERDRAIT la recette au moment où elle vient d'être suspendue :
 * l'expert voit le verdict une fois, puis la carte s'en va.
 *
 * `etat` peut être `null` : une version sans décision inscrite n'a pas d'état,
 * et cela ne se lit pas « candidate ». Une recette en observation s'exécute,
 * on compare, ON NE LA CROIT PAS — l'écran ne la montre donc pas comme une
 * recette en service.
 */
export interface RecetteDeLaFabrique {
  versionId: string;
  recetteId: string;
  /** Le numéro de version. Corriger une recette, c'est en inscrire une autre. */
  rang: number;
  libelle: string;
  /** La signature structurelle du format que cette recette lit. */
  signatureCle: string;
  portee: "organisation" | "mutualisee";
  etat: EtatDUneRecette | null;
  /** Le motif de la dernière décision, tel que celui qui l'a prise l'a écrit. */
  motif: string | null;
  decideLe: string | null;
  /** Combien d'exemples d'apprentissage cette version porte. */
  exemples: number;
  /** Combien de champs elle désigne. `null` si la définition n'en déclare pas. */
  champs: number | null;
  /** L'appelant peut-il activer, reprendre, suspendre, retirer ? La base le dit, pas l'écran. */
  peutDecider: boolean;
}

/** Une décision inscrite sur une version. Elles se lisent toutes, jamais la seule dernière. */
export interface DecisionInscrite {
  etat: EtatDUneRecette;
  motif: string;
  evaluationId: string | null;
  decideLe: string;
}

/** Une dérive constatée. Elle SURVIT à la suspension qu'elle a provoquée. */
export interface DeriveConstatee {
  versionId: string;
  libelle: string;
  rang: number;
  pieceId: string | null;
  nature:
    | "abstention_en_hausse"
    | "desaccord_avec_le_modele"
    | "correction_humaine"
    | "signature_changee";
  mesure: unknown;
  constateeLe: string;
}

/** Un exemple qualifié, tel qu'il se lit un par un. Il ne porte AUCUNE valeur (R2). */
export interface ExempleQualifieLu {
  exempleId: string;
  pieceId: string;
  provenance: "validation_humaine" | "correction_humaine" | "import_expert" | "observation";
  qualification:
    | "reconnaissance_ocr"
    | "designation_champ"
    | "normalisation"
    | "document_incomplet"
    | "decision_comptable";
  usage: "apprentissage" | "evaluation";
  /** Calculée en base : une décision comptable ne nourrit aucune recette. */
  nourritUneRecette: boolean;
  /** Combien de champs cet exemple désigne — des `page`/`ordinal`, jamais un montant. */
  champs: number | null;
  note: string | null;
  qualifieLe: string;
}

/**
 * Un format connu du dossier, et ce qui lui manque.
 *
 * `manque` vient du SERVEUR, et c'est voulu : le minimum d'exemples est une
 * borne de forme — à un seul exemple l'ossature commune n'existe pas — et la
 * recopier à l'écran en ferait une seconde vérité. L'écran restitue un compte,
 * il ne le calcule pas.
 */
export interface FormatConnuDuDossier {
  signatureCle: string;
  recetteId: string | null;
  libelle: string | null;
  portee: "organisation" | "mutualisee" | null;
  apprentissage: number;
  evaluation: number;
  manque: number;
  exemples: ExempleQualifieLu[];
}

/** Une pièce qu'une RECETTE a lue — donc sans score, et sans pourcentage à lire. */
export interface PieceLueParRecette {
  pieceId: string;
  versionId: string;
  libelle: string;
  rang: number;
  executeeLe: string;
}

/**
 * Ce qu'une évaluation a mesuré.
 *
 * `mesures` ne porte QUE ce qui a pu être calculé ; `absentes` nomme une par
 * une celles dont le dénominateur était nul, avec la raison en clair. Les
 * deux ensembles sont disjoints, et c'est la seule façon de ne pas confondre
 * « zéro montant faux » avec « aucun montant observé ».
 */
export interface EvaluationDUneVersion {
  evaluationId: string;
  mesures: Record<string, number>;
  absentes: string[];
  exemplesComptes: number;
  ecarts: Array<{ pieceId: string; champ: string; quoi: string; detail: string }>;
  /** Pourquoi cette évaluation ne suffit pas à activer — ou `null`. */
  reserve: string | null;
}

/** Ce qu'une surveillance a constaté depuis la dernière décision. */
export interface SurveillanceDUneVersion {
  etatAvant: EtatDUneRecette | null;
  executions: number;
  abstentions: number;
  /** `null` quand rien ne s'est exécuté : un taux sur zéro n'est pas un taux. */
  tauxAbstention: number | null;
  tolere: number | null;
  derive: "abstention_en_hausse" | "signature_changee" | "desaccord_avec_le_modele" | null;
  suspendue: boolean;
}

/** Une décision à inscrire. La base tient la transition, le seuil et le droit. */
export interface DecisionAInscrire {
  tenantId: string;
  recetteVersionId: string;
  etat: EtatDUneRecette;
  evaluationId?: string;
  motif: string;
}

/** Les états que la file durable DÉRIVE du dernier fait inscrit sur un travail. */
export type EtatDUnTravail =
  "a_faire" | "en_cours" | "abandonne" | "en_panne" | "epuise" | "termine" | "refuse" | "en_erreur";

/**
 * Où en est la lecture d'une pièce — DANS LA BASE, pas dans la mémoire d'un
 * processus.
 *
 * C'est ce qui sépare « le serveur ne lit plus cette pièce » de « cette pièce
 * est lue ». Les deux se ressemblent quand on interroge la mémoire d'un
 * processus qui a redémarré, et l'écran de capture cochait la seconde en
 * ayant constaté la première.
 */
export interface TravailDeLecture {
  travailId: string;
  pieceId: string;
  nature: string;
  etat: EtatDUnTravail;
  tentatives: number;
  dernierFait: string | null;
  dernierMotif: string | null;
  dernierLe: string | null;
  prenable: boolean;
  prenableA: string | null;
}

export interface FabriqueRepository {
  /** TOUTES les recettes du dossier, dans tous leurs états — une suspendue reste visible. */
  recettes(tenantId: string): Promise<RecetteDeLaFabrique[]>;
  /** Toutes les décisions prises sur une version, la dernière en tête. */
  decisions(recetteVersionId: string): Promise<DecisionInscrite[]>;
  /** Les dérives constatées sur le dossier, la plus récente en tête. */
  derives(tenantId: string): Promise<DeriveConstatee[]>;
  /** Les formats du dossier, leurs exemples un par un, et ce qui leur manque. */
  signatures(
    tenantId: string,
  ): Promise<{ minimumPourUneOssature: number; formats: FormatConnuDuDossier[] }>;
  /** Parmi ces pièces, celles qu'une recette a lues. Les autres ont été lues par le modèle. */
  piecesLuesParRecette(pieceIds: string[]): Promise<PieceLueParRecette[]>;
  /** `null` quand le travail n'existe pas, ou que la RLS ne le montre pas. */
  etatDeLaLecture(travailId: string): Promise<TravailDeLecture | null>;
  evaluerUneVersion(tenantId: string, recetteVersionId: string): Promise<EvaluationDUneVersion>;
  /** Le droit de décider est tenu par la base : l'écran propose, elle refuse. */
  promouvoir(decision: DecisionAInscrire): Promise<void>;
  surveillerUneVersion(
    tenantId: string,
    recetteVersionId: string,
  ): Promise<SurveillanceDUneVersion>;
}

// ---------------------------------------------------------------- état de rapprochement

/** Une opération qui explique l'écart ; `effet` va du solde de la banque vers le solde comptable. */
export interface OperationDeRapprochement {
  /** Au journal et pas à la banque, à la banque et pas au journal, ou l'écart d'une paire. */
  sorte: "journal" | "banque" | "ecart";
  at: string;
  libelle: string;
  effet: string;
  ecritureId: string | null;
  ligneId: string | null;
  pieceId: string | null;
  ignoree: boolean;
}

export interface EtatDeRapprochement {
  compte: string;
  /** Le premier jour suivi à la banque, et son solde ; `null` : la banque ne l'a pas dit. */
  depart: string;
  soldeDepart: string | null;
  departAuJournal: string;
  soldeBanque: string;
  soldeComptable: string;
  ecartDepart: string;
  /** Ce que rien n'explique : l'état ne s'arrête qu'à zéro. */
  nonExplique: string;
  operations: OperationDeRapprochement[];
}

export interface DateDeRapprochement {
  au: string;
  solde: string;
  arrete: boolean;
}

export interface EtatArrete {
  id: string;
  arreteLe: string;
  par: string | null;
  justification: string | null;
  /** Les livres ou le relevé ont changé depuis. */
  change: boolean;
}

export interface RapprochementALire {
  tenantId: string;
  compteId: string;
  /** `null` : la fin du dernier relevé lu, ou le dernier état arrêté. */
  au: string | null;
  /** Les soldes saisis, quand aucun relevé lu ne les donne. */
  saisi: { depart: string; soldeDepart: string; soldeBanque: string } | null;
}

export interface RapprochementDuCompte {
  dates: DateDeRapprochement[];
  au: string | null;
  source: "releve" | "arrete" | "saisi" | null;
  pieceId: string | null;
  /** `null` : aucun solde de banque connu à cette date, il se saisit. */
  etat: EtatDeRapprochement | null;
  arrete: EtatArrete | null;
  /** Le plus ancien solde de départ connu de ce compte. */
  depart: { le: string; solde: string } | null;
}

export interface RapprochementRepository {
  lire(input: RapprochementALire): Promise<RapprochementDuCompte>;
  arreter(input: RapprochementALire & { justification: string | null }): Promise<string>;
  exporter(
    input: RapprochementALire,
  ): Promise<{ contenu: string; nomDeFichier: string; typeMime: string }>;
}
