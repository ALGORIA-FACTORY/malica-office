/**
 * Le coffre du jeton de rafraîchissement.
 *
 * Il garde le jeton long, celui qui vaut trente jours et qui tourne à chaque
 * usage, et le secret que l'appareil propose pour le tour suivant : la réponse
 * du serveur peut se perdre. Le jeton d'accès, lui, vit en mémoire dans le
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

export interface CoffreJetons {
  lire(): Promise<string | null>;
  /** Un jeton neuf : le secret proposé pour l'obtenir n'a plus d'objet. */
  ecrire(jetonRafraichissement: string): Promise<void>;
  /** Le secret proposé au serveur, tant que sa réponse n'est pas arrivée. */
  lireProchain(): Promise<string | null>;
  ecrireProchain(secret: string): Promise<void>;
  effacer(): Promise<void>;
}

/** Où le coffre range : des chaînes, sous une clé. */
interface Rangement {
  lire(cle: string): Promise<string | null>;
  ecrire(cle: string, valeur: string): Promise<void>;
  effacer(cle: string): Promise<void>;
}

const CLE = "malica.jeton-long";
const CLE_PROCHAIN = "malica.jeton-prochain";

function coffreSur(rangement: Rangement): CoffreJetons {
  return {
    lire: () => rangement.lire(CLE),
    async ecrire(jeton) {
      await rangement.ecrire(CLE, jeton);
      await rangement.effacer(CLE_PROCHAIN);
    },
    lireProchain: () => rangement.lire(CLE_PROCHAIN),
    ecrireProchain: (secret) => rangement.ecrire(CLE_PROCHAIN, secret),
    async effacer() {
      await rangement.effacer(CLE);
      await rangement.effacer(CLE_PROCHAIN);
    },
  };
}

/** Ne survit pas au rechargement : pour les épreuves, et pour le navigateur. */
export function coffreMemoire(initial: string | null = null): CoffreJetons {
  const garde = new Map<string, string>(initial === null ? [] : [[CLE, initial]]);
  return coffreSur({
    async lire(cle) {
      return garde.get(cle) ?? null;
    },
    async ecrire(cle, valeur) {
      garde.set(cle, valeur);
    },
    async effacer(cle) {
      garde.delete(cle);
    },
  });
}

/**
 * Le stockage de l'application, sur l'appareil — ce que la coque garde pour
 * elle seule, et que la sauvegarde d'Android ne recopie pas (`allowBackup`
 * est faux). Le greffon vient en import différé : jamais dans un navigateur.
 */
export function coffrePreferences(): CoffreJetons {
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
  return coffreSur({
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
  });
}

/**
 * Le stockage de la page — réservé au bundle de la coque, où il appartient à
 * l'application seule. Il tient lieu de coffre tant que le stockage natif
 * n'est pas branché, et sert à vérifier dans Chrome qu'une session survit à
 * un rechargement. Dans un site web ordinaire, un jeton de trente jours à
 * portée du premier script serait une faute : ce coffre n'y est jamais monté.
 */
export function coffreDuStockageLocal(): CoffreJetons {
  return coffreSur({
    async lire(cle) {
      try {
        return window.localStorage.getItem(cle);
      } catch {
        return null;
      }
    },
    async ecrire(cle, valeur) {
      try {
        window.localStorage.setItem(cle, valeur);
      } catch {
        // Stockage inaccessible : la session vaudra le temps de la page.
      }
    },
    async effacer(cle) {
      try {
        window.localStorage.removeItem(cle);
      } catch {
        // Rien à effacer si rien ne s'écrit.
      }
    },
  });
}
