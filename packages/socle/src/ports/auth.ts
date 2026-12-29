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
  email: string;
}

export interface AuthPort {
  /** Le compte connecté, ou `null`. Appelé à chaque navigation : doit rester bon marché. */
  session(): Promise<Compte | null>;

  /**
   * Crée un compte. `null` : un courriel dit la suite, la même réponse que l'adresse ait déjà un
   * accès ou non ; l'accès neuf s'ouvre une fois le lien suivi. Sans courrier sur le serveur, la
   * session s'ouvre dans le même geste. `langue` : celle de l'écran, gardée par le compte pour ses
   * courriels (A-04).
   */
  inscription(
    email: string,
    motDePasse: string,
    nom?: string,
    langue?: string,
  ): Promise<Compte | null>;

  connexion(email: string, motDePasse: string): Promise<Compte>;

  deconnexion(): Promise<void>;

  /** Demande un lien de nouveau mot de passe par courriel. Ne dit jamais si l'adresse existe. */
  motDePasseOublie(email: string): Promise<void>;

  /** Pose un nouveau mot de passe contre le secret du lien, et ouvre la session. */
  reinitialiser(secret: string, motDePasse: string): Promise<Compte>;

  /** L'adresse du compte connecté est-elle prouvée ? Déclarée seulement, elle n'ouvre aucune invitation. */
  adresseConfirmee(): Promise<boolean>;

  /** Confirme l'adresse contre le secret du lien reçu par courriel. */
  confirmerAdresse(secret: string): Promise<void>;

  /** Renvoie le lien de confirmation à l'adresse du compte connecté. */
  renvoyerConfirmation(): Promise<boolean>;

  /**
   * Les fournisseurs d'identité ouverts sur ce serveur : l'identifiant public du client Google,
   * ou `null` quand la connexion par Google n'est pas ouverte.
   */
  fournisseurs(): Promise<{ google: string | null }>;

  /**
   * Ouvre la session avec le jeton d'identité que Google a remis au navigateur. `nouveau` : le
   * compte vient de naître. `langue` : celle de l'écran, gardée par un compte qui naît.
   */
  connexionGoogle(jeton: string, langue?: string): Promise<{ compte: Compte; nouveau: boolean }>;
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
  | "reinitialisation_requise";

export class EchecAuth extends Error {
  // Champs déclarés puis affectés : Node décape les types sans compiler, et une
  // propriété de paramètre est la seule syntaxe qu'il ne sait pas effacer.
  readonly motif: MotifEchecAuth;
  /** Pour `trop_d_essais` et `compte_ralenti` : les secondes à attendre, quand le serveur les dit. */
  readonly attenteSecondes: number | null;
  constructor(motif: MotifEchecAuth, message: string, attenteSecondes: number | null = null) {
    super(message);
    this.name = "EchecAuth";
    this.motif = motif;
    this.attenteSecondes = attenteSecondes;
  }
}

/**
 * La longueur minimale d'un mot de passe : une seule valeur, lue par l'API qui
 * la fait respecter et par l'écran qui la contrôle pendant la saisie. Changer
 * la politique (longueur, complexité) est une décision de la direction.
 */
export const LONGUEUR_MIN_DU_MOT_DE_PASSE = 12;
