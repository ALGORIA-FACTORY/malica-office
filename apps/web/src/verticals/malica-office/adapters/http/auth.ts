/**
 * L'authentification servie par l'API.
 *
 * Dans un navigateur, la session voyage dans un cookie `httpOnly` posé par
 * l'API : aucun jeton n'est lisible par un script de la page, donc aucun n'est
 * volable par une injection. Rien à stocker ici.
 *
 * Dans la coque, il n'y a pas de cookie qui tienne : la session est un jeton
 * porteur, et un jeton long la fait revivre au démarrage. Le transport en a
 * la garde ; cet adaptateur lui confie ce que la connexion rend, et lui
 * demande de reprendre la session avant d'aller la vérifier.
 */

import {
  AdresseAReprendre,
  EchecAuth,
  type AuthPort,
  type Compte,
  type Entree,
  type EtatDeLAdresse,
  type MotifEchecAuth,
  type Reprise,
} from "@malica/socle/ports/auth";

import { transport } from "@/lib/transport";
import { appareilsConnus } from "@/lib/transport/appareils-connus";
import { attenteDeLaReponse, ErreurReseau } from "@/lib/transport/erreurs";
import { ecouterLaDeconnexion } from "@/lib/transport/etat";

/**
 * Le transport ne rejette que sur un échec réseau ou une version dépassée : ni
 * l'un ni l'autre n'est un refus d'authentification.
 */
function direLEchec(erreur: unknown): never {
  if (erreur instanceof ErreurReseau) {
    throw new EchecAuth("reseau", "service d'authentification injoignable");
  }
  throw erreur;
}

function appeler(
  chemin: string,
  options: { methode: "GET" | "POST"; corps?: unknown },
): Promise<Response> {
  return transport()
    .appeler(chemin, {
      method: options.methode,
      headers: options.corps ? { "Content-Type": "application/json" } : {},
      ...(options.corps ? { body: JSON.stringify(options.corps) } : {}),
    })
    .catch(direLEchec);
}

/**
 * Trop d'essais (429) : ni une panne, ni des identifiants faux (A-02), avec le
 * délai que le serveur demande.
 */
function refuserSiTropDEssais(reponse: Response): void {
  if (reponse.status !== 429) return;
  throw new EchecAuth("trop_d_essais", "trop d'essais", attenteDeLaReponse(reponse));
}

interface Refus {
  erreur?: string;
  adresse?: string;
  reprise?: Reprise;
}

/** Ce qu'une réponse de refus dit, ou rien si elle ne dit rien de lisible. */
async function lireLeRefus(reponse: Response): Promise<Refus> {
  return ((await reponse.json().catch(() => null)) as Refus | null) ?? {};
}

/**
 * Trop d'essais, par la clé du refus : sur ce compte (attendre, ou réinitialiser), trop de comptes
 * ouverts d'ici, ou la porte entière.
 */
async function refuserSiLeCompteAttend(reponse: Response): Promise<void> {
  if (reponse.status !== 429) return;
  const { erreur } = await lireLeRefus(reponse);
  if (erreur === "refus.connexion.reinitialiser")
    throw new EchecAuth("reinitialisation_requise", "réinitialisation requise");
  if (erreur === "refus.connexion.trop_d_essais")
    throw new EchecAuth("compte_ralenti", "trop d'essais", attenteDeLaReponse(reponse));
  if (erreur === "refus.inscription.trop_de_comptes")
    throw new EchecAuth("trop_de_comptes", "trop de comptes");
  refuserSiTropDEssais(reponse);
}

/** L'adresse est tenue : par un compte en attente (la personne choisit), ou par un compte prouvé. */
async function refuserSiLAdresseEstTenue(reponse: Response): Promise<void> {
  if (reponse.status !== 409) return;
  const { reprise, adresse } = await lireLeRefus(reponse);
  if (reprise) throw new AdresseAReprendre(reprise);
  throw new EchecAuth("adresse_prise", "adresse déjà prise", null, adresse ?? null);
}

interface SessionOuverte {
  utilisateur: Compte;
  jeton: string;
  jetonRafraichissement?: string;
  jetonAppareil?: string;
}

/**
 * L'appareil que cette adresse connaît déjà : le serveur le reconnaît à son jeton. Un navigateur n'a
 * rien à lire : la demande part dans le même tour, et passe devant une fermeture à reprendre.
 */
function appareilDe(adresse: string): { appareil?: string } | Promise<{ appareil?: string }> {
  const appareils = appareilsConnus();
  if (!appareils) return {};
  return appareils.lire(adresse).then((appareil) => (appareil ? { appareil } : {}));
}

/** `adresse` : celle par laquelle la personne entre, quand le compte n'en a plus. */
async function retenir(reponse: Response, adresse?: string): Promise<Compte> {
  const session = (await reponse.json()) as SessionOuverte;
  await transport().retenirLaSession(
    session.jeton,
    session.jetonRafraichissement,
    session.utilisateur,
  );
  const connue = session.utilisateur.email ?? adresse;
  if (session.jetonAppareil && connue) {
    await appareilsConnus()?.retenir(connue, session.jetonAppareil);
  }
  changerDeCompte(session.utilisateur);
  return session.utilisateur;
}

/*
 * ===================================== LA SESSION, CONNUE UNE FOIS
 *
 * 8 novembre 2026, mesuré sur l'application de la coque (latence 150 ms,
 * processeur ×4) : CHAQUE changement d'écran commençait par `GET
 * /auth/session` — la garde de `_authenticated` l'appelle à chaque
 * navigation — et les données de l'écran ne partaient qu'à son retour. Un
 * aller-retour entier de plus par écran, trois de plus à l'ouverture.
 *
 * Le compte (`id`, `email`) ne change pas pendant une session, hors d'un changement d'adresse : il est connu
 * à la connexion, ou au premier appel, et rendu aussitôt ensuite. Il se
 * relit en arrière-plan quand il a plus de cinq minutes, sans retenir
 * l'écran ; si la session a pris fin ailleurs (révoquée, expirée), l'événement
 * `malica:session-perdue` ramène à la connexion. Les appels de données, eux,
 * portent toujours leur jeton : un compte gardé en mémoire n'ouvre rien.
 */
const FRAICHE_MS = 5 * 60_000;
let connue: { compte: Compte; le: number } | null = null;
let enVol: Promise<Compte | null> | null = null;
/** Change à chaque connexion et déconnexion : une lecture partie avant ne dit plus rien. */
let tour = 0;

function connaitre(compte: Compte | null) {
  connue = compte ? { compte, le: Date.now() } : null;
}

function changerDeCompte(compte: Compte | null) {
  tour += 1;
  enVol = null;
  connaitre(compte);
}

// Toute fin de session passe par le même signal — le bouton « Se
// déconnecter », un jeton long refusé, une relance encore en 401 (transport) :
// le compte gardé en mémoire s'oublie avec elle, sans quoi la page de
// connexion le reprendrait et renverrait à l'intérieur (relu par Codex, #309).
ecouterLaDeconnexion(() => {
  changerDeCompte(null);
});

/** L'identifiant du compte ouvert, sans rien attendre : la file hors ligne le relit à chaque pas. */
export function compteConnu(): string | null {
  return connue?.compte.id ?? null;
}

/** La session a pris fin ailleurs : l'écran retourne à la connexion. */
export const SESSION_PERDUE = "malica:session-perdue";

/** Le compte, lu au réseau : la seule lecture qui coûte un aller-retour. */
async function lireLaSession(): Promise<Compte | null> {
  // La coque, au démarrage, n'a pas encore de jeton d'accès : elle le
  // réobtient contre le jeton long, en un aller-retour, et c'est déjà la
  // réponse. Sans jeton long, il n'y a pas de session — inutile de demander.
  const t = transport();
  // Navigateur : la personne s'est déconnectée, le serveur ne l'a pas encore su.
  if (await t.sessionFermee()) return null;
  if (!t.porteUnJeton() && (await t.jetonLong())) {
    return t.reprendreLaSession().catch(direLEchec);
  }
  const reponse = await appeler("/auth/session", { methode: "GET" });
  if (reponse.status === 401) {
    // La coque : l'accès a expiré pendant que l'application restait ouverte. Le jeton
    // long, lui, tient peut-être encore ; c'est lui qui dit si la session est finie.
    return (await t.jetonLong()) ? t.reprendreLaSession().catch(direLEchec) : null;
  }
  if (!reponse.ok) throw new EchecAuth("reseau", "session illisible");
  const { utilisateur } = (await reponse.json()) as { utilisateur: Compte };
  return utilisateur;
}

/** Plusieurs écrans qui demandent en même temps n'attendent qu'une réponse. */
function lireUneFois(): Promise<Compte | null> {
  if (enVol) return enVol;
  const depart = tour;
  const lecture = lireLaSession()
    .then(
      (compte) => {
        // Une déconnexion ou une connexion pendant la lecture a le dernier mot.
        if (depart !== tour) return connue?.compte ?? null;
        connaitre(compte);
        return compte;
      },
      (erreur: unknown) => {
        if (depart !== tour) return connue?.compte ?? null;
        throw erreur;
      },
    )
    .finally(() => {
      if (enVol === lecture) enVol = null;
    });
  enVol = lecture;
  return lecture;
}

/** Ce que le serveur refuse au changement d'adresse, et le motif que l'écran dit. */
const REFUS_DE_L_ADRESSE: ReadonlyMap<string, MotifEchecAuth> = new Map([
  ["refus.adresse.mot_de_passe", "mot_de_passe"],
  ["refus.adresse.prise", "adresse_a_un_autre"],
  ["refus.adresse.deja_prouvee", "deja_prouvee"],
]);

export function creerAuthHttp(): AuthPort {
  return {
    async session(): Promise<Compte | null> {
      if (!connue) return lireUneFois();
      const { compte, le } = connue;
      if (Date.now() - le > FRAICHE_MS && !enVol) {
        const depart = tour;
        lireUneFois()
          .then((relu) => {
            if (!relu && depart === tour && typeof window !== "undefined") {
              window.dispatchEvent(new Event(SESSION_PERDUE));
            }
          })
          // Hors ligne : on garde ce qu'on sait, on relira plus tard.
          .catch(() => undefined);
      }
      return compte;
    },

    async inscription(email, motDePasse, nom, langue): Promise<Entree> {
      const appareil = appareilDe(email);
      const reponse = await appeler("/auth/inscription", {
        methode: "POST",
        corps: {
          email,
          motDePasse,
          ...(nom ? { nom } : {}),
          ...(langue ? { langue } : {}),
          ...(appareil instanceof Promise ? await appareil : appareil),
        },
      });
      await refuserSiLeCompteAttend(reponse);
      await refuserSiLAdresseEstTenue(reponse);
      if (reponse.status === 400) throw new EchecAuth("saisie", "saisie invalide");
      if (!reponse.ok) throw new EchecAuth("reseau", "inscription impossible");
      return { compte: await retenir(reponse, email), nouveau: reponse.status === 201 };
    },

    async connexion(email: string, motDePasse: string): Promise<Compte> {
      const appareil = appareilDe(email);
      const reponse = await appeler("/auth/connexion", {
        methode: "POST",
        corps: { email, motDePasse, ...(appareil instanceof Promise ? await appareil : appareil) },
      });
      await refuserSiLeCompteAttend(reponse);
      if (reponse.status === 401) throw new EchecAuth("identifiants", "identifiants invalides");
      if (reponse.status === 400) throw new EchecAuth("saisie", "saisie invalide");
      if (!reponse.ok) throw new EchecAuth("reseau", "connexion impossible");
      return retenir(reponse, email);
    },

    async deconnexion(): Promise<void> {
      // L'appareil oublie d'abord ; le serveur l'apprend dès qu'il répond, et
      // une déconnexion sur un téléphone perdu compte alors pour quelque chose.
      changerDeCompte(null);
      await transport().fermerLaSession();
    },

    async motDePasseOublie(email: string): Promise<void> {
      const reponse = await appeler("/auth/mot-de-passe-oublie", {
        methode: "POST",
        corps: { email },
      });
      refuserSiTropDEssais(reponse);
      if (reponse.status === 400) throw new EchecAuth("saisie", "saisie invalide");
      if (!reponse.ok) throw new EchecAuth("reseau", "demande impossible");
    },

    async reinitialiser(secret: string, motDePasse: string): Promise<Compte> {
      const reponse = await appeler("/auth/reinitialiser", {
        methode: "POST",
        corps: { secret, motDePasse },
      });
      refuserSiTropDEssais(reponse);
      await refuserSiLAdresseEstTenue(reponse);
      if (reponse.status === 410) throw new EchecAuth("lien_expire", "lien expiré");
      if (reponse.status === 400) throw new EchecAuth("saisie", "saisie invalide");
      if (!reponse.ok) throw new EchecAuth("reseau", "réinitialisation impossible");
      return retenir(reponse);
    },

    async reprendre(jeton, choix, { motDePasse, langue } = {}): Promise<Entree> {
      const reponse = await appeler("/auth/reprise", {
        methode: "POST",
        corps: {
          jeton,
          choix,
          ...(motDePasse ? { motDePasse } : {}),
          ...(langue ? { langue } : {}),
        },
      });
      await refuserSiLeCompteAttend(reponse);
      if (reponse.status === 401) throw new EchecAuth("identifiants", "identifiants invalides");
      if (reponse.status === 410) throw new EchecAuth("lien_expire", "choix expiré");
      if (reponse.status === 400) throw new EchecAuth("saisie", "saisie invalide");
      if (!reponse.ok) throw new EchecAuth("reseau", "choix impossible");
      return { compte: await retenir(reponse), nouveau: reponse.status === 201 };
    },

    async adresse(): Promise<EtatDeLAdresse> {
      const reponse = await appeler("/auth/adresse", { methode: "GET" });
      if (!reponse.ok) throw new EchecAuth("reseau", "lecture impossible");
      return (await reponse.json()) as EtatDeLAdresse;
    },

    async changerDAdresse(email, motDePasse): Promise<EtatDeLAdresse> {
      const reponse = await appeler("/auth/adresse/changer", {
        methode: "POST",
        corps: { email, ...(motDePasse ? { motDePasse } : {}) },
      });
      await refuserSiLeCompteAttend(reponse);
      if (reponse.status === 400) throw new EchecAuth("saisie", "saisie invalide");
      const motif = REFUS_DE_L_ADRESSE.get(
        reponse.ok ? "" : ((await lireLeRefus(reponse)).erreur ?? ""),
      );
      if (motif) throw new EchecAuth(motif, "changement refusé");
      if (!reponse.ok) throw new EchecAuth("reseau", "changement impossible");
      const etat = (await reponse.json()) as EtatDeLAdresse;
      // L'écran suivant lit la nouvelle adresse, pas celle que la connexion avait donnée.
      if (connue) changerDeCompte({ ...connue.compte, email: etat.adresse });
      return etat;
    },

    async arreterLesRappels(secret): Promise<void> {
      const reponse = await appeler("/auth/adresse/arreter", {
        methode: "POST",
        corps: { secret },
      });
      refuserSiTropDEssais(reponse);
      if (!reponse.ok) throw new EchecAuth("reseau", "demande impossible");
    },

    async confirmerAdresse(secret: string): Promise<void> {
      const reponse = await appeler("/auth/adresse/confirmer", {
        methode: "POST",
        corps: { secret },
      });
      refuserSiTropDEssais(reponse);
      if (reponse.status === 401) throw new EchecAuth("identifiants", "session absente");
      if (reponse.status === 409) throw new EchecAuth("autre_compte", "lien d'un autre compte");
      if (reponse.status === 410) throw new EchecAuth("lien_expire", "lien expiré");
      if (reponse.status === 400) throw new EchecAuth("saisie", "saisie invalide");
      if (!reponse.ok) throw new EchecAuth("reseau", "confirmation impossible");
    },

    async renvoyerConfirmation(): Promise<boolean> {
      const reponse = await appeler("/auth/adresse/renvoyer", { methode: "POST" });
      refuserSiTropDEssais(reponse);
      if (!reponse.ok) throw new EchecAuth("reseau", "demande impossible");
      const corps = (await reponse.json().catch(() => null)) as { envoye?: unknown } | null;
      return corps?.envoye === true;
    },

    async fournisseurs(): Promise<{ google: string | null }> {
      const reponse = await appeler("/auth/fournisseurs", { methode: "GET" });
      if (!reponse.ok) return { google: null };
      const corps = (await reponse.json().catch(() => null)) as { google?: unknown } | null;
      return { google: typeof corps?.google === "string" ? corps.google : null };
    },

    async connexionGoogle(jeton, langue): Promise<Entree> {
      const reponse = await appeler("/auth/google", {
        methode: "POST",
        corps: { jeton, ...(langue ? { langue } : {}) },
      });
      refuserSiTropDEssais(reponse);
      await refuserSiLAdresseEstTenue(reponse);
      if (reponse.status === 401) throw new EchecAuth("identifiants", "identifiants invalides");
      if (!reponse.ok) throw new EchecAuth("reseau", "connexion impossible");
      return { compte: await retenir(reponse), nouveau: reponse.status === 201 };
    },
  };
}
