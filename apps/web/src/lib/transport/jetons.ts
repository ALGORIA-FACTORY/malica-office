/**
 * Le coffre du jeton de rafraîchissement.
 *
 * Il garde le jeton long, celui qui vaut trente jours et qui tourne à chaque
 * usage, et le secret que l'appareil propose pour le tour suivant : la réponse
 * du serveur peut se perdre. Il retient aussi les sessions fermées ici, que le
 * serveur ne sait pas encore, et le compte de la session (identifiant, adresse)
 * pour rouvrir l'application quand le réseau manque. Le jeton d'accès, lui, vit en mémoire dans le
 * transport et n'atteint jamais un disque — au prochain démarrage, il se
 * réobtient en un aller-retour contre le jeton long.
 *
 * Le navigateur n'a pas de coffre : sa session est un cookie httpOnly que
 * la page ne peut pas lire, et c'est mieux ainsi. Le coffre n'existe que dans
 * la coque, où le stockage appartient à l'application seule.
 *
 * Un coffre, posé sur un rangement : la mémoire pour les épreuves et le
 * navigateur, le stockage de la page pour l'aperçu dans Chrome, celui de la
 * coque pour le téléphone. Le transport ne sait pas lequel il tient.
 */

import type { Compte } from "@malica/socle/ports/auth";

export interface CoffreJetons {
  lire(): Promise<string | null>;
  /** Un jeton neuf : le secret proposé pour l'obtenir n'a plus d'objet. */
  ecrire(jetonRafraichissement: string): Promise<void>;
  /** Le secret proposé au serveur, tant que sa réponse n'est pas arrivée. */
  lireProchain(): Promise<string | null>;
  ecrireProchain(secret: string): Promise<void>;
  /** Le compte de la session gardée : le dernier que le serveur a confirmé. */
  lireCompte(): Promise<Compte | null>;
  ecrireCompte(compte: Compte): Promise<void>;
  /** Plus de session ici. Les fermetures en attente, elles, restent. */
  effacer(): Promise<void>;
  /** Ce que le serveur doit encore fermer (`fermetures.ts`). */
  lireFermetures(): Promise<string[]>;
  ecrireFermetures(liste: readonly string[]): Promise<void>;
}

/** Où le coffre range : des chaînes, sous une clé. */
export interface Rangement {
  lire(cle: string): Promise<string | null>;
  ecrire(cle: string, valeur: string): Promise<void>;
  effacer(cle: string): Promise<void>;
}

const CLE = "malica.jeton-long";
const CLE_PROCHAIN = "malica.jeton-prochain";
const CLE_COMPTE = "malica.compte";
const CLE_FERMETURES = "malica.sessions-a-fermer";

function coffreSur(rangement: Rangement, rangementDesFermetures = rangement): CoffreJetons {
  return {
    lire: () => rangement.lire(CLE),
    async ecrire(jeton) {
      await rangement.ecrire(CLE, jeton);
      await rangement.effacer(CLE_PROCHAIN);
    },
    lireProchain: () => rangement.lire(CLE_PROCHAIN),
    ecrireProchain: (secret) => rangement.ecrire(CLE_PROCHAIN, secret),
    async lireCompte() {
      try {
        const garde: unknown = JSON.parse((await rangement.lire(CLE_COMPTE)) ?? "null");
        const { id, email } = (garde ?? {}) as Partial<Compte>;
        return typeof id === "string" && (typeof email === "string" || email === null)
          ? { id, email }
          : null;
      } catch {
        return null;
      }
    },
    ecrireCompte: ({ id, email }) => rangement.ecrire(CLE_COMPTE, JSON.stringify({ id, email })),
    async effacer() {
      await rangement.effacer(CLE);
      await rangement.effacer(CLE_PROCHAIN);
      await rangement.effacer(CLE_COMPTE);
    },
    async lireFermetures() {
      try {
        const liste: unknown = JSON.parse(
          (await rangementDesFermetures.lire(CLE_FERMETURES)) ?? "[]",
        );
        return Array.isArray(liste) ? liste.map(String) : [];
      } catch {
        return [];
      }
    },
    ecrireFermetures: (liste) =>
      liste.length > 0
        ? rangementDesFermetures.ecrire(CLE_FERMETURES, JSON.stringify(liste))
        : rangementDesFermetures.effacer(CLE_FERMETURES),
  };
}

/** Ne survit pas au rechargement. */
function enMemoire(initial: string | null = null): Rangement {
  const garde = new Map<string, string>(initial === null ? [] : [[CLE, initial]]);
  return {
    async lire(cle) {
      return garde.get(cle) ?? null;
    },
    async ecrire(cle, valeur) {
      garde.set(cle, valeur);
    },
    async effacer(cle) {
      garde.delete(cle);
    },
  };
}

/** Pour les épreuves. */
export function coffreMemoire(initial: string | null = null): CoffreJetons {
  return coffreSur(enMemoire(initial));
}

/**
 * Le stockage de l'application, sur l'appareil — ce que la coque garde pour
 * elle seule, et que la sauvegarde d'Android ne recopie pas (`allowBackup`
 * est faux). Le greffon vient en import différé : jamais dans un navigateur.
 */
export function rangementPreferences(): Rangement {
  /*
   * Le greffon est un Proxy : toute propriété lue devient un appel natif.
   * Le rendre comme valeur d'une promesse (`.then((m) => m.Preferences)`)
   * fait lire `.then` par JavaScript — Capacitor appelait alors une méthode
   * native « then » qui n'existe pas, et l'application s'ouvrait sur un
   * écran blanc. Une fonction `async` résout son retour de la même façon.
   * On ne rend donc jamais le greffon à travers une promesse : on rend le
   * module (un espace de noms, inoffensif), et on y prend le greffon au
   * moment de s'en servir. `coffre-preferences.test.ts` tient ce piège.
   */
  const module = () => import("@capacitor/preferences");
  return {
    async lire(cle) {
      const { value } = await (await module()).Preferences.get({ key: cle });
      return value;
    },
    async ecrire(cle, valeur) {
      await (await module()).Preferences.set({ key: cle, value: valeur });
    },
    async effacer(cle) {
      await (await module()).Preferences.remove({ key: cle });
    },
  };
}

export function coffrePreferences(): CoffreJetons {
  return coffreSur(rangementPreferences());
}

/** Ce que le stockage de la page a refusé d'écrire : gardé le temps de la page. */
const nonEcrit = new Map<string, string>();

/** Le stockage de la page. Plein ou refusé, ce qui s'y écrit tient le temps de la page. */
export const stockageDeLaPage: Rangement = {
  async lire(cle) {
    const garde = nonEcrit.get(cle);
    if (garde !== undefined) return garde;
    try {
      return window.localStorage.getItem(cle);
    } catch {
      return null;
    }
  },
  async ecrire(cle, valeur) {
    try {
      window.localStorage.setItem(cle, valeur);
      nonEcrit.delete(cle);
    } catch {
      nonEcrit.set(cle, valeur);
    }
  },
  async effacer(cle) {
    nonEcrit.delete(cle);
    try {
      window.localStorage.removeItem(cle);
    } catch {
      // Rien à effacer si rien ne s'écrit.
    }
  },
};

/**
 * Le stockage de la page — réservé au bundle de la coque, où il appartient à
 * l'application seule. Il tient lieu de coffre tant que le stockage natif
 * n'est pas branché, et sert à vérifier dans Chrome qu'une session survit à
 * un rechargement. Dans un site web ordinaire, un jeton de trente jours à
 * portée du premier script serait une faute : ce coffre n'y est jamais monté.
 */
export function coffreDuStockageLocal(): CoffreJetons {
  return coffreSur(stockageDeLaPage);
}

/**
 * Le navigateur : aucun jeton n'y touche le stockage de la page, sa session est
 * un cookie. Seule y reste la marque d'une déconnexion que le serveur n'a pas
 * encore confirmée, pour qu'un rechargement ne rouvre pas le compte.
 */
export function coffreDuNavigateur(): CoffreJetons {
  return coffreSur(enMemoire(), stockageDeLaPage);
}
