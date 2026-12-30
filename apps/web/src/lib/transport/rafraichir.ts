/**
 * Rafraîchir la session, en vol unique.
 *
 * Quand le jeton d'accès expire, dix requêtes peuvent recevoir 401 dans la
 * même seconde — la liste, l'accueil, l'état d'une lecture. Chacune voudrait
 * rafraîchir. Or le jeton long TOURNE : le premier rafraîchissement révoque
 * l'ancien, et le second, parti avec le même ancien, serait refusé — et
 * déconnecterait la personne sans raison. Une seule promesse partagée : les
 * autres l'attendent.
 *
 * Trois issues, et une seule finit la session : le refus du serveur (401), ou
 * l'absence de jeton long. Un réseau coupé, une panne, trop de demandes, une
 * réponse illisible disent « indisponible » : rien n'est perdu, on réessaiera.
 *
 * La réponse peut se perdre APRÈS que le serveur a tourné le jeton. L'appareil
 * tire donc lui-même le secret suivant, le range, puis le propose avec la
 * demande : si l'ancien est refusé ensuite, il présente celui-là, une fois,
 * avant de conclure. L'ancien, lui, reste refusé.
 *
 * La session peut changer pendant l'attente : déconnexion, autre compte. Ce qui
 * revient alors n'est plus rangé, et le jeton neuf est rendu au serveur.
 */
import type { Compte } from "@malica/socle/ports/auth";
import type { CoffreJetons } from "./jetons";

type Reprise =
  | { etat: "ouverte"; jeton: string; utilisateur: Compte }
  /** Le serveur a refusé le jeton long, ou il n'y en a pas. */
  | { etat: "finie" }
  /** Le serveur n'a pas pu dire : la session tient, on réessaiera. */
  | { etat: "indisponible" };

export interface Rafraichisseur {
  /** Un jeton d'accès neuf contre le jeton long du coffre. */
  rafraichirUneFois(): Promise<Reprise>;
}

const FINIE: Reprise = { etat: "finie" };
const INDISPONIBLE: Reprise = { etat: "indisponible" };

/** 32 octets en base64url : la forme des jetons longs du serveur. */
function tirerUnSecret(): string {
  const octets = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...octets))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace("=", "");
}

export function creerRafraichisseur(deps: {
  base: string;
  coffre: CoffreJetons;
  fetch: typeof fetch;
  versionClient: string;
  /** Un 426 : demander la mise à jour, et lever. */
  refuserLaVersion: (reponse: Response) => Promise<never>;
  /** Le numéro de la session en cours : il change quand elle se ferme ou qu'une autre s'ouvre. */
  session: () => number;
  /** Le tour du jeton long, seul : l'envoi application fermée le tourne aussi. */
  seul?: <T>(geste: () => Promise<T>) => Promise<T>;
  /** Un jeton neuf dont la session est déjà fermée ici : à révoquer. */
  surJetonTardif: (jeton: string) => void;
}): Rafraichisseur {
  const seul = deps.seul ?? (<T>(geste: () => Promise<T>) => geste());
  let enVol: { session: number; reprise: Promise<Reprise> } | null = null;

  async function presenter(jeton: string, prochain: string): Promise<Response | null> {
    try {
      return await deps.fetch(`${deps.base}/auth/rafraichir`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Malica-Client": deps.versionClient },
        credentials: "omit",
        body: JSON.stringify({ jetonRafraichissement: jeton, prochain }),
      });
    } catch {
      return null;
    }
  }

  async function rafraichir(session: number, dernierEssai = false): Promise<Reprise> {
    const autreSession = () => session !== deps.session();
    const jeton = await deps.coffre.lire();
    if (!jeton) return FINIE;
    // Déjà proposé, sans réponse : le même repart, le serveur l'a peut-être pris.
    const garde = await deps.coffre.lireProchain();
    const prochain = garde && garde !== jeton ? garde : tirerUnSecret();
    if (autreSession()) return INDISPONIBLE;
    if (prochain !== garde) await deps.coffre.ecrireProchain(prochain);
    if (autreSession()) return INDISPONIBLE;

    const reponse = await presenter(jeton, prochain);
    if (reponse?.status === 426) return deps.refuserLaVersion(reponse);
    if (reponse?.status === 401) {
      if (autreSession()) return INDISPONIBLE;
      if (dernierEssai) return FINIE;
      await deps.coffre.ecrire(prochain);
      return rafraichir(session, true);
    }
    if (!reponse?.ok) return INDISPONIBLE;
    const corps = (await reponse.json().catch(() => null)) as {
      jeton: string;
      jetonRafraichissement: string;
      utilisateur: Compte;
    } | null;
    if (!corps?.jeton || !corps.jetonRafraichissement) return INDISPONIBLE;
    if (autreSession()) {
      deps.surJetonTardif(corps.jetonRafraichissement);
      return INDISPONIBLE;
    }
    await deps.coffre.ecrire(corps.jetonRafraichissement);
    await deps.coffre.ecrireCompte(corps.utilisateur);
    return { etat: "ouverte", jeton: corps.jeton, utilisateur: corps.utilisateur };
  }

  return {
    rafraichirUneFois() {
      const session = deps.session();
      if (enVol?.session !== session) {
        const vol = {
          session,
          reprise: seul(() => rafraichir(session)).finally(() => {
            if (enVol === vol) enVol = null;
          }),
        };
        enVol = vol;
      }
      return enVol!.reprise;
    },
  };
}
