/**
 * La connexion par Google (5 décembre 2026).
 *
 * Le navigateur reçoit de Google un jeton d'identité (JWT signé RS256) et nous le passe. On ne
 * lui fait confiance qu'après avoir vérifié, ici, sur le serveur :
 *   - la signature, contre les clés publiques que Google publie (gardées le temps qu'il dit) ;
 *   - l'émetteur (`accounts.google.com`), le destinataire (notre identifiant de client,
 *     `GOOGLE_CLIENT_ID`) et l'expiration ;
 *   - l'adresse prouvée par Google (`email_verified`).
 *
 * Puis le compte : retrouvé par l'identifiant Google de la personne (`sub`, stable) ; à défaut
 * par l'adresse, et relié ; à défaut créé, sans mot de passe.
 *
 * Google ne fait AUTORITÉ que sur les adresses qu'il tient : `@gmail.com`, et celles d'un domaine
 * Google Workspace (`hd`). Ailleurs, `email_verified` dit seulement que l'adresse a été vérifiée un
 * jour (https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) : elle ne
 * prouve rien ici, et n'ouvre pas un compte qui existe déjà.
 *
 * Un compte dont l'adresse n'était que DÉCLARÉE perd son mot de passe et ses sessions quand Google
 * prouve l'adresse. S'il attendait encore cette preuve et que rien ne montre que la personne est la
 * même, elle choisit d'abord (`adresse-du-compte.ts`).
 *
 * Sans `GOOGLE_CLIENT_ID`, la connexion par Google n'existe pas : la route répond 404 et l'écran
 * ne montre pas le bouton (`/auth/fournisseurs`).
 */
import { createPublicKey, type JsonWebKey, type KeyObject } from "node:crypto";

import jwt from "jsonwebtoken";

import { naitre, relierAGoogle } from "./adresse-du-compte.ts";
import {
  fermerToutesLesSessionsDans,
  tientLeCompte,
  type Porteur,
  type Utilisateur,
} from "./auth.ts";
import { horsRlsAuthentificationSeule } from "./db.ts";

const EMETTEURS = ["accounts.google.com", "https://accounts.google.com"] as const;
const CLES_DE_GOOGLE = "https://www.googleapis.com/oauth2/v3/certs";
/** Faute d'en-tête de cache lisible, les clés se relisent au bout d'une heure. */
const DUREE_PAR_DEFAUT_MS = 60 * 60 * 1000;

/** L'identifiant de notre client Google, ou `null` : la connexion par Google n'est pas ouverte. */
export function identifiantClientGoogle(): string | null {
  const valeur = process.env["GOOGLE_CLIENT_ID"]?.trim();
  return valeur ? valeur : null;
}

/** Ce que Google prouve de la personne. */
export interface ProfilGoogle {
  sujet: string;
  email: string;
  nom: string | null;
  /** Google tient lui-même cette adresse : ce qu'il en dit la prouve. */
  faitAutorite: boolean;
}

/** Le domaine dont Google tient les adresses, hors Google Workspace. */
const DOMAINE_DE_GOOGLE = "@gmail.com";

type Cle = JsonWebKey & { kid?: string };
type LireLesCles = () => Promise<{ cles: Cle[]; dureeMs: number }>;

async function lireLesClesDeGoogle(): Promise<{ cles: Cle[]; dureeMs: number }> {
  const reponse = await fetch(CLES_DE_GOOGLE);
  if (!reponse.ok) throw new Error(`clés de Google illisibles (${reponse.status})`);
  const corps = (await reponse.json()) as { keys?: Cle[] };
  const age = /max-age=(\d+)/.exec(reponse.headers.get("cache-control") ?? "");
  return {
    cles: corps.keys ?? [],
    dureeMs: age ? Number(age[1]) * 1000 : DUREE_PAR_DEFAUT_MS,
  };
}

/**
 * Le vérificateur, avec sa mémoire des clés. Une clé inconnue fait relire la liste une fois :
 * Google tourne ses clés, et la nouvelle doit être reconnue avant l'expiration du cache.
 */
export function verificateurGoogle(lire: LireLesCles = lireLesClesDeGoogle) {
  let cache: { cles: Map<string, KeyObject>; jusquA: number } | null = null;

  async function cles(forcer: boolean): Promise<Map<string, KeyObject>> {
    if (!forcer && cache && cache.jusquA > Date.now()) return cache.cles;
    const { cles: brutes, dureeMs } = await lire();
    const table = new Map<string, KeyObject>();
    for (const c of brutes) {
      if (c.kid && c.kty === "RSA") table.set(c.kid, createPublicKey({ key: c, format: "jwk" }));
    }
    cache = { cles: table, jusquA: Date.now() + dureeMs };
    return table;
  }

  /** Le profil prouvé, ou `null` : jeton faux, expiré, pas pour nous, ou adresse non prouvée. */
  return async function verifier(jeton: string, clientId: string): Promise<ProfilGoogle | null> {
    const entete = jwt.decode(jeton, { complete: true })?.header;
    if (!entete || entete.alg !== "RS256" || !entete.kid) return null;
    let cle = (await cles(false)).get(entete.kid);
    if (!cle) cle = (await cles(true)).get(entete.kid);
    if (!cle) return null;
    let charge: jwt.JwtPayload;
    try {
      const lu = jwt.verify(jeton, cle, {
        algorithms: ["RS256"],
        audience: clientId,
        issuer: [...EMETTEURS],
      });
      if (typeof lu === "string") return null;
      charge = lu;
    } catch {
      return null;
    }
    const email = typeof charge["email"] === "string" ? charge["email"].toLowerCase() : null;
    if (!charge.sub || !email || charge["email_verified"] !== true) return null;
    const nom = typeof charge["name"] === "string" && charge["name"].trim() ? charge["name"] : null;
    const faitAutorite =
      email.endsWith(DOMAINE_DE_GOOGLE) ||
      (typeof charge["hd"] === "string" && charge["hd"].length > 0);
    return { sujet: charge.sub, email, nom, faitAutorite };
  };
}

const verifierParDefaut = verificateurGoogle();

/** Vérifie le jeton reçu du navigateur avec les clés de Google. */
export function verifierLeJetonGoogle(jeton: string, clientId: string) {
  return verifierParDefaut(jeton, clientId);
}

export type IssueParGoogle =
  /** `nouveau` : il vient de naître, l'écran mène à la création de la société. */
  | { issue: "ouvert"; utilisateur: Utilisateur; nouveau: boolean }
  /** Un compte attend sur cette adresse, et rien ne dit qu'il est à la même personne. */
  | { issue: "reprise"; compte: string }
  /** L'adresse a un compte, et Google ne suffit pas à l'ouvrir : son mot de passe, si. */
  | { issue: "mot_de_passe" };

/** Ouvre, rejoint ou crée le compte de la personne que Google présente. */
export async function compteParGoogle(
  profil: ProfilGoogle,
  langue: string | undefined,
  contexte: {
    /** Un courriel peut partir : un compte que Google ne prouve pas attend sa preuve. */
    courrier: boolean;
    porteur: Porteur;
  },
): Promise<IssueParGoogle> {
  return horsRlsAuthentificationSeule(async (db) => {
    // 1. Déjà relié : l'identifiant Google mène au compte, même si l'adresse a changé chez Google.
    const relie = await db.query<Utilisateur>(
      `select u.id, u.email
         from auth.identites_externes i join auth.users u on u.id = i.user_id
        where i.fournisseur = 'google' and i.sujet = $1`,
      [profil.sujet],
    );
    if (relie.rows[0]) return { issue: "ouvert", utilisateur: relie.rows[0], nouveau: false };

    // 2. L'adresse existe : le compte est rejoint, si Google fait autorité ou si la personne le tient déjà.
    const { rows } = await db.query<{
      id: string;
      email: string;
      prouvee: boolean;
      preuve_attendue: boolean;
    }>(
      `select id, email, adresse_confirmee_le is not null as prouvee, preuve_attendue
         from auth.users where email = $1 for update`,
      [profil.email],
    );
    const compte = rows[0];
    if (compte) {
      const { id, email } = compte;
      if (!profil.faitAutorite) {
        if (!(await tientLeCompte(db, contexte.porteur, compte))) return { issue: "mot_de_passe" };
      } else if (!compte.prouvee) {
        if (compte.preuve_attendue && !(await tientLeCompte(db, contexte.porteur, compte)))
          return { issue: "reprise", compte: id };
        // Le mot de passe a pu être posé par un inconnu : il tombe, et ses sessions aussi.
        await db.query(
          `update auth.users set encrypted_password = null, adresse_confirmee_le = now()
            where id = $1`,
          [id],
        );
        await fermerToutesLesSessionsDans(db, id);
      }
      await relierAGoogle(db, id, profil.sujet);
      return { issue: "ouvert", utilisateur: { id, email }, nouveau: false };
    }

    // 3. Personne : le compte naît, sans mot de passe.
    const utilisateur = await naitre(db, {
      email: profil.email,
      empreinte: null,
      nom: profil.nom,
      langue,
      prouvee: profil.faitAutorite,
      preuveAttendue: contexte.courrier,
    });
    await relierAGoogle(db, utilisateur.id, profil.sujet);
    return { issue: "ouvert", utilisateur, nouveau: true };
  });
}
