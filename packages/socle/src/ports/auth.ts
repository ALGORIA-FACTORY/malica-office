/**
 * Le port d'authentification.
 *
 * Les écrans appelaient le fournisseur d'authentification directement — cinq
 * appels dans trois
 * fichiers. C'était la seule couture par laquelle un changement de fournisseur
 * atteignait l'interface : les données, elles, étaient déjà derrière des ports.
 *
 * Ce contrat referme cette couture. Ce qui suit ne nomme aucun fournisseur.
 */

export interface Compte {
  id: string;
  /** `null` : quelqu'un d'autre a prouvé l'adresse que ce compte avait déclarée. */
  email: string | null;
}

/** Où en est l'adresse d'un compte. */
export interface EtatDeLAdresse {
  confirmee: boolean;
  adresse: string | null;
  /** L'adresse que ce compte avait déclarée, quand quelqu'un d'autre l'a prouvée. */
  rendue: string | null;
  /** Ce qui touche les autres (inviter, mandater, ouvrir une clé) attend encore la preuve. */
  attendue: boolean;
  /** Les rappels par courriel sont finis : l'application le dit elle-même. */
  bandeau: boolean;
  /** Changer d'adresse redemande le mot de passe : ce compte en a un. */
  mot_de_passe: boolean;
}

/**
 * Une adresse prouvée, qu'un compte en attente avait déjà déclarée. `jeton` : cette preuve, le temps
 * de choisir. `google` : prouvée par Google ; sinon par le lien d'un courriel.
 */
export interface Reprise {
  jeton: string;
  adresse: string;
  google: boolean;
}

/** Un compte ouvert. `nouveau` : il vient de naître. */
export interface Entree {
  compte: Compte;
  nouveau: boolean;
}

export interface AuthPort {
  /** Le compte connecté, ou `null`. Appelé à chaque navigation : doit rester bon marché. */
  session(): Promise<Compte | null>;

  /**
   * Crée un compte et ouvre la session, sans attendre : l'adresse se prouve ensuite. L'adresse d'un
   * compte existant ouvre ce compte si le mot de passe est le sien, sinon rejette `adresse_prise`.
   * `langue` : celle de l'écran, gardée par le compte pour ses courriels (A-04).
   */
  inscription(email: string, motDePasse: string, nom?: string, langue?: string): Promise<Entree>;

  connexion(email: string, motDePasse: string): Promise<Compte>;

  deconnexion(): Promise<void>;

  /** Demande un lien de nouveau mot de passe par courriel. Ne dit jamais si l'adresse existe. */
  motDePasseOublie(email: string): Promise<void>;

  /**
   * Pose un nouveau mot de passe contre le secret du lien, et ouvre la session. Rejette
   * `AdresseAReprendre` quand personne n'avait prouvé l'adresse de ce compte.
   */
  reinitialiser(secret: string, motDePasse: string): Promise<Compte>;

  /**
   * Le choix de la personne qui vient de prouver une adresse déjà déclarée. `neuf` : un compte vide,
   * à elle. `mien` : le compte en attente est le sien, son mot de passe le montre (Google seulement).
   */
  reprendre(
    jeton: string,
    choix: "neuf" | "mien",
    options?: { motDePasse?: string; langue?: string },
  ): Promise<Entree>;

  /** Où en est l'adresse du compte connecté. */
  adresse(): Promise<EtatDeLAdresse>;

  /** Prouve l'adresse du compte connecté contre un secret reçu à cette adresse. */
  confirmerAdresse(secret: string): Promise<void>;

  /** Renvoie le lien de confirmation à l'adresse du compte connecté. */
  renvoyerConfirmation(): Promise<boolean>;

  /** Remplace une adresse que personne n'a prouvée. Le mot de passe est exigé quand il y en a un. */
  changerDAdresse(email: string, motDePasse?: string): Promise<EtatDeLAdresse>;

  /** « Ce n'est pas moi » : plus aucun rappel à l'adresse de ce lien. Aucune session n'est demandée. */
  arreterLesRappels(secret: string): Promise<void>;

  /**
   * Les fournisseurs d'identité ouverts sur ce serveur : l'identifiant public du client Google,
   * ou `null` quand la connexion par Google n'est pas ouverte.
   */
  fournisseurs(): Promise<{ google: string | null }>;

  /**
   * Ouvre la session avec le jeton d'identité que Google a remis au navigateur. `langue` : celle de
   * l'écran, gardée par un compte qui naît. Rejette `AdresseAReprendre` quand un compte en attente
   * tient déjà cette adresse, et `adresse_prise` quand un compte prouvé la tient sans Google.
   */
  connexionGoogle(jeton: string, langue?: string): Promise<Entree>;
}

/** L'adresse est prouvée, mais un compte en attente la tenait : la personne choisit. */
export class AdresseAReprendre extends Error {
  readonly reprise: Reprise;
  constructor(reprise: Reprise) {
    super("adresse à reprendre");
    this.name = "AdresseAReprendre";
    this.reprise = reprise;
  }
}

/**
 * Les échecs que l'interface doit distinguer.
 *
 * `identifiants` couvre aussi bien un mot de passe faux qu'une adresse
 * inconnue : les séparer dirait à un attaquant lesquelles existent.
 */
export type MotifEchecAuth =
  | "identifiants"
  | "adresse_prise"
  | "saisie"
  | "reseau"
  | "lien_expire"
  /**
   * Trop d'essais : la porte est fermée pour un temps (A-02). Ni une panne, ni
   * des identifiants faux — l'écran le dit, avec le délai quand il est connu.
   */
  | "trop_d_essais"
  /** Trop de mots de passe faux sur ce compte : attendre, ou en choisir un nouveau. */
  | "compte_ralenti"
  /** Le mot de passe ne sert plus ici tant qu'il n'est pas réinitialisé par courriel. */
  | "reinitialisation_requise"
  /** Trop de comptes ouverts depuis cette connexion aujourd'hui. */
  | "trop_de_comptes"
  /** Le lien est celui d'un autre compte que celui qui est connecté. */
  | "autre_compte"
  /** Le mot de passe redemandé pour changer d'adresse n'est pas le bon. */
  | "mot_de_passe"
  /** Un autre compte tient déjà cette adresse. */
  | "adresse_a_un_autre"
  /** L'adresse de ce compte est prouvée : elle ne se change plus ici. */
  | "deja_prouvee";

export class EchecAuth extends Error {
  // Champs déclarés puis affectés : Node décape les types sans compiler, et une
  // propriété de paramètre est la seule syntaxe qu'il ne sait pas effacer.
  readonly motif: MotifEchecAuth;
  /** Pour `trop_d_essais` et `compte_ralenti` : les secondes à attendre, quand le serveur les dit. */
  readonly attenteSecondes: number | null;
  /** Pour `adresse_prise` par Google : l'adresse que Google a donnée. */
  readonly adresse: string | null;
  constructor(
    motif: MotifEchecAuth,
    message: string,
    attenteSecondes: number | null = null,
    adresse: string | null = null,
  ) {
    super(message);
    this.name = "EchecAuth";
    this.motif = motif;
    this.attenteSecondes = attenteSecondes;
    this.adresse = adresse;
  }
}

/**
 * La longueur minimale d'un mot de passe : une seule valeur, lue par l'API qui
 * la fait respecter et par l'écran qui la contrôle pendant la saisie. Changer
 * la politique (longueur, complexité) est une décision de la direction.
 */
export const LONGUEUR_MIN_DU_MOT_DE_PASSE = 12;
