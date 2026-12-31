/**
 * Le transport — la politique commune à tout appel vers l'API.
 *
 * ============================================================== POURQUOI
 *
 * Trois adaptateurs faisaient chacun leur `fetch` : les dépôts, la session,
 * la capture. Trois endroits où poser un en-tête, trois où traiter un 401,
 * trois où l'oublier. Le téléphone en ajoutait un quatrième besoin — le jeton
 * porteur, le rafraîchissement, le 426 — et ce n'est pas un besoin qu'on
 * écrit trois fois. Il n'y a plus qu'un appel, et les adaptateurs le
 * partagent.
 *
 * ================================================================ LA RÈGLE
 *
 *   1. `X-Malica-Client` sur chaque requête : qui parle, en quelle version.
 *   2. Natif : `Authorization: Bearer` et pas de cookie. Web : le cookie, et
 *      rien d'autre — la page ne voit jamais un jeton.
 *   3. `fetch` rejette → ErreurReseau. Hors ligne si le navigateur le dit,
 *      injoignable sinon. Rien n'est arrivé jusqu'à l'API.
 *   4. 426 → l'écran « mettez à jour », et ErreurVersion. Rien à réessayer.
 *   5. 401 en natif, hors des routes d'authentification → rafraîchir, en vol
 *      unique, puis rejouer UNE fois la même requête. Un second 401, ou un
 *      rafraîchissement refusé, c'est la fin de la session : le coffre est
 *      vidé, l'écran renvoyé à la connexion. Un rafraîchissement qui n'aboutit
 *      pas est une erreur de réseau : la session, elle, tient. Une requête dont
 *      la session a changé entre-temps ne se rejoue pas sous la suivante.
 *   6. Sinon, la réponse — refus compris. Ce qu'on en fait appartient à
 *      l'adaptateur.
 *
 * Le corps d'une requête rejouée doit être rejouable : une chaîne ou un Blob,
 * jamais un flux.
 */
import type { Compte } from "@malica/socle/ports/auth";
import {
  attenteDeLaReponse,
  ErreurApi,
  ErreurReseau,
  ErreurVersion,
  traceDeLaReponse,
} from "./erreurs";
import { creerFermetures } from "./fermetures";
import type { CoffreJetons } from "./jetons";
import { creerRafraichisseur } from "./rafraichir";

export interface Transport {
  /** Un appel, avec la politique. Rend la réponse telle quelle, refus compris. */
  appeler(chemin: string, init?: RequestInit): Promise<Response>;
  /** Le corps JSON d'un appel réussi ; lève ErreurApi sinon, avec le message de l'API. */
  json<T>(chemin: string, init?: RequestInit): Promise<T>;
  /** Natif : garder ce que la connexion a rendu — le jeton d'accès en mémoire, le long au coffre. */
  retenirLaSession(
    jetonAcces: string,
    jetonRafraichissement: string | undefined,
    compte: Compte,
  ): Promise<void>;
  /**
   * Natif, au démarrage : un jeton d'accès neuf contre le jeton long du coffre.
   * `null` si la session est finie. Si le serveur n'a pas pu dire, le compte de la session
   * gardée ici : l'application s'ouvre, la capture et la file marchent hors réseau, et le
   * premier appel qui aboutit redemande le jeton. Lève ErreurReseau si aucun compte n'est gardé.
   */
  reprendreLaSession(): Promise<Compte | null>;
  /** Vrai si un jeton d'accès est porté — c'est-à-dire si le natif a une session. */
  porteUnJeton(): boolean;
  /** Natif : le jeton long, s'il y a une session à reprendre. */
  jetonLong(): Promise<string | null>;
  /** Se déconnecter : l'appareil oublie la session, puis le serveur l'apprend — sans l'attendre. */
  fermerLaSession(): Promise<void>;
  /** Redit au serveur les sessions fermées ici qu'il n'a pas encore confirmées. */
  reprendreLesFermetures(): Promise<void>;
  /** Navigateur : le compte s'est déconnecté, et le cookie attend encore d'être fermé. */
  sessionFermee(): Promise<boolean>;
}

export interface DependancesTransport {
  base: string;
  natif: boolean;
  coffre: CoffreJetons;
  versionClient: string;
  fetch?: typeof fetch;
  enLigne?: () => boolean;
  /** Le tour du jeton long, seul (voir `rafraichir.ts`). */
  seul?: <T>(geste: () => Promise<T>) => Promise<T>;
  surDeconnexion: () => void;
  surMiseAJourRequise: (versionMinimale: string | null) => void;
}

/** Les routes qui ne se rafraîchissent pas : un 401 y est une réponse, pas une session perdue. */
function estUneRouteDAuthentification(chemin: string): boolean {
  return chemin === "/auth" || chemin.startsWith("/auth/");
}

/** Celles qui ouvrent une session : dans un navigateur, elles remplacent le cookie. */
const OUVRENT_UNE_SESSION: ReadonlySet<string> = new Set([
  "/auth/connexion",
  "/auth/inscription",
  "/auth/reinitialiser",
  "/auth/google",
]);

export function creerTransport(deps: DependancesTransport): Transport {
  const appelerReseau = deps.fetch ?? ((entree, init) => fetch(entree, init));
  const enLigne =
    deps.enLigne ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const fermetures = creerFermetures({
    base: deps.base,
    natif: deps.natif,
    coffre: deps.coffre,
    fetch: appelerReseau,
    versionClient: deps.versionClient,
  });
  const rafraichisseur = creerRafraichisseur({
    base: deps.base,
    coffre: deps.coffre,
    fetch: appelerReseau,
    versionClient: deps.versionClient,
    ...(deps.seul ? { seul: deps.seul } : {}),
    refuserLaVersion,
    session: () => session,
    surJetonTardif: (jeton) => void fermer([jeton]),
  });
  let jetonAcces: string | null = null;
  /** Le numéro de la session en cours : ce qui revient d'une autre ne la touche pas. */
  let session = 0;

  function changerDeSession(acces: string | null): void {
    jetonAcces = acces;
    session += 1;
  }

  async function oublier(): Promise<void> {
    changerDeSession(null);
    await deps.coffre.effacer();
  }

  async function fermer(jetons: readonly string[], acces: string | null = null): Promise<void> {
    await fermetures.ajouter(jetons);
    void fermetures.reprendre(acces);
  }

  const sansReponse = () => new ErreurReseau(enLigne() ? "injoignable" : "hors_ligne");

  async function refuserLaVersion(reponse: Response): Promise<never> {
    const corps = (await reponse.json().catch(() => null)) as { versionMinimale?: string } | null;
    const minimale = corps?.versionMinimale ?? null;
    deps.surMiseAJourRequise(minimale);
    throw new ErreurVersion(minimale);
  }

  async function envoyer(chemin: string, init: RequestInit): Promise<Response> {
    const entetes = new Headers(init.headers ?? {});
    entetes.set("X-Malica-Client", deps.versionClient);
    if (deps.natif && jetonAcces) entetes.set("Authorization", `Bearer ${jetonAcces}`);
    try {
      return await appelerReseau(`${deps.base}${chemin}`, {
        ...init,
        headers: entetes,
        credentials: deps.natif ? "omit" : "include",
      });
    } catch {
      throw sansReponse();
    }
  }

  function appeler(chemin: string, init: RequestInit = {}): Promise<Response> {
    if (!deps.natif && OUVRENT_UNE_SESSION.has(chemin)) {
      return fermetures.pendantUneConnexion(() => conduire(chemin, init));
    }
    return conduire(chemin, init);
  }

  async function conduire(chemin: string, init: RequestInit): Promise<Response> {
    const depart = session;
    let reponse = await envoyer(chemin, init);

    if (reponse.status === 426) return refuserLaVersion(reponse);

    if (
      reponse.status === 401 &&
      deps.natif &&
      depart === session &&
      !estUneRouteDAuthentification(chemin)
    ) {
      const reprise = await rafraichisseur.rafraichirUneFois();
      if (depart !== session) return reponse;
      if (reprise.etat === "indisponible") throw sansReponse();
      if (reprise.etat === "finie") {
        await oublier();
        deps.surDeconnexion();
        return reponse;
      }
      jetonAcces = reprise.jeton;
      reponse = await envoyer(chemin, init);
      if (reponse.status === 401 && depart === session) {
        await oublier();
        deps.surDeconnexion();
      }
    }

    return reponse;
  }

  return {
    appeler,

    async json<T>(chemin: string, init: RequestInit = {}): Promise<T> {
      const reponse = await appeler(chemin, init);
      if (!reponse.ok) {
        const corps = (await reponse.json().catch(() => null)) as { erreur?: string } | null;
        throw new ErreurApi(
          corps?.erreur ?? `${chemin} : ${reponse.status}`,
          reponse.status,
          traceDeLaReponse(reponse),
          attenteDeLaReponse(reponse),
        );
      }
      return (await reponse.json()) as T;
    },

    async retenirLaSession(acces, long, compte) {
      if (!deps.natif) return;
      changerDeSession(acces);
      if (long) await deps.coffre.ecrire(long);
      await deps.coffre.ecrireCompte(compte);
    },

    async reprendreLaSession() {
      if (!deps.natif) return null;
      const depart = session;
      const reprise = await rafraichisseur.rafraichirUneFois();
      if (depart !== session) throw sansReponse();
      if (reprise.etat === "indisponible") {
        const garde = await deps.coffre.lireCompte();
        if (!garde || depart !== session) throw sansReponse();
        return garde;
      }
      if (reprise.etat === "finie") {
        await oublier();
        return null;
      }
      jetonAcces = reprise.jeton;
      return reprise.utilisateur;
    },

    porteUnJeton() {
      return jetonAcces !== null;
    },

    jetonLong() {
      return deps.coffre.lire();
    },

    async fermerLaSession() {
      const acces = jetonAcces;
      // Dès maintenant : ce qui est en vol n'appartient plus à la session en cours.
      changerDeSession(null);
      const jetons = [await deps.coffre.lire(), await deps.coffre.lireProchain()];
      await deps.coffre.effacer();
      // Un rafraîchissement parti pendant ces lectures a pu prendre le jeton avant
      // l'effacement : il n'est plus de la session en cours, et ne rangera rien.
      changerDeSession(null);
      await fermer(
        jetons.filter((jeton) => jeton !== null),
        acces,
      );
    },

    reprendreLesFermetures: () => fermetures.reprendre(),

    async sessionFermee() {
      return !deps.natif && (await fermetures.enAttente());
    },
  };
}
