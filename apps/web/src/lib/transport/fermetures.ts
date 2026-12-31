/**
 * Fermer une session : l'appareil d'abord, le serveur dès qu'il répond.
 *
 * Se déconnecter ne dépend pas du réseau. L'appareil oublie la session tout de
 * suite, et range ici ce qu'il reste à dire au serveur ; cela repart au
 * démarrage, au retour du réseau et au premier plan, jusqu'à ce qu'il
 * confirme. Une panne n'est pas une confirmation.
 *
 * Dans la coque, ce qui attend est un jeton long à révoquer. La reprise ne
 * porte que lui, ni jeton d'accès ni cookie : la session du compte suivant
 * n'est pas concernée.
 *
 * Dans un navigateur, la session est un cookie que la page ne lit pas : une
 * marque suffit. Tant qu'elle est là, la page tient la session pour fermée, et
 * une nouvelle connexion, qui remplace le cookie, la lève. Connexion et
 * fermeture ne se croisent donc jamais : elles passent l'une après l'autre,
 * d'un onglet à l'autre aussi, sous un verrou du navigateur.
 */
import { enSerie } from "@/lib/en-serie";

import type { CoffreJetons } from "./jetons";

/** Ce qui attend dans un navigateur : le cookie, qu'on ne sait pas nommer mieux. */
const COOKIE = "cookie";

/** Le verrou que les onglets se passent pour toucher au cookie. */
const VERROU = "malica.fermetures";

/** Au-delà, la demande est abandonnée et repartira : une connexion peut l'attendre. */
const DELAI_MAX_MS = 10_000;

export interface Fermetures {
  /** Range ce qui reste à fermer. Dans un navigateur, c'est toujours le cookie. */
  ajouter(jetons: readonly string[]): Promise<void>;
  /** Le serveur n'a pas encore confirmé une fermeture. */
  enAttente(): Promise<boolean>;
  /** Prévient le serveur. `acces` : le jeton d'accès de la session qui se ferme, au premier essai. */
  reprendre(acces?: string | null): Promise<void>;
  /** Navigateur : une connexion. Réussie, elle remplace le cookie : plus rien à fermer. */
  pendantUneConnexion(connexion: () => Promise<Response>): Promise<Response>;
}

export function creerFermetures(deps: {
  base: string;
  natif: boolean;
  coffre: CoffreJetons;
  fetch: typeof fetch;
  versionClient: string;
}): Fermetures {
  // Deux files : ranger ne doit pas attendre un réseau qui ne répond pas.
  const auRangement = enSerie();
  const dansLOnglet = enSerie();
  // Le cookie est commun aux onglets : la fermeture reprise dans l'un n'efface pas la
  // connexion faite dans l'autre. Sans verrou (coque, anciens navigateurs), l'onglet seul.
  const verrous = deps.natif || typeof navigator === "undefined" ? undefined : navigator.locks;
  const auReseau = <T>(geste: () => Promise<T>): Promise<T> =>
    dansLOnglet(() => (verrous ? (verrous.request(VERROU, geste) as Promise<T>) : geste()));

  const modifier = (suite: (liste: string[]) => string[]) =>
    auRangement(async () =>
      deps.coffre.ecrireFermetures(suite(await deps.coffre.lireFermetures())),
    );

  async function prevenir(attendue: string, acces: string | null): Promise<boolean> {
    const arret = new AbortController();
    const minuteur = setTimeout(() => arret.abort(), DELAI_MAX_MS);
    try {
      const reponse = await deps.fetch(`${deps.base}/auth/deconnexion`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Malica-Client": deps.versionClient,
          ...(acces ? { Authorization: `Bearer ${acces}` } : {}),
        },
        credentials: deps.natif ? "omit" : "include",
        // La page peut se fermer juste après le geste : la demande part quand même.
        keepalive: true,
        signal: arret.signal,
        body: JSON.stringify(deps.natif ? { jetonRafraichissement: attendue } : {}),
      });
      return reponse.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(minuteur);
    }
  }

  return {
    ajouter: (jetons) =>
      modifier((liste) => [...new Set([...liste, ...(deps.natif ? jetons : [COOKIE])])]),

    async enAttente() {
      return (await deps.coffre.lireFermetures()).length > 0;
    },

    reprendre: (acces = null) =>
      auReseau(async () => {
        for (const attendue of await deps.coffre.lireFermetures()) {
          if (await prevenir(attendue, acces)) {
            await modifier((liste) => liste.filter((x) => x !== attendue));
          }
        }
      }),

    pendantUneConnexion: (connexion) =>
      auReseau(async () => {
        const reponse = await connexion();
        if (reponse.ok) await modifier(() => []);
        return reponse;
      }),
  };
}
