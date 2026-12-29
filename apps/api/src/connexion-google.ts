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
 * par l'adresse, et relié ; à défaut créé, sans mot de passe. Un compte dont l'adresse n'était
 * que DÉCLARÉE perd son mot de passe et ses sessions quand Google prouve l'adresse : sans cela,
 * celui qui aurait ouvert un compte sur l'adresse d'autrui garderait l'accès au compte que le
 * vrai titulaire vient de rejoindre (audit du 23 novembre 2026, B4).
 *
 * Sans `GOOGLE_CLIENT_ID`, la connexion par Google n'existe pas : la route répond 404 et l'écran
 * ne montre pas le bouton (`/auth/fournisseurs`).
 */
import { createPublicKey, type JsonWebKey, type KeyObject } from "node:crypto";

import jwt from "jsonwebtoken";

import { horsRlsAuthentificationSeule, type Requete } from "./db.ts";
import type { Utilisateur } from "./auth.ts";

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
}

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
    return { sujet: charge.sub, email, nom };
  };
}

const verifierParDefaut = verificateurGoogle();

/** Vérifie le jeton reçu du navigateur avec les clés de Google. */
export function verifierLeJetonGoogle(jeton: string, clientId: string) {
  return verifierParDefaut(jeton, clientId);
}

/**
 * Ouvre, rejoint ou crée le compte de la personne que Google prouve. `nouveau` dit qu'il vient
 * de naître : l'écran mène alors à la création de la société, comme après une inscription.
 */
export async function compteParGoogle(
  profil: ProfilGoogle,
  langue: string | undefined,
  fermerLesSessions: (db: Requete, userId: string) => Promise<void>,
): Promise<{ utilisateur: Utilisateur; nouveau: boolean }> {
  return horsRlsAuthentificationSeule(async (db) => {
    // 1. Déjà relié : l'identifiant Google mène au compte, même si l'adresse a changé chez Google.
    const relie = await db.query<Utilisateur>(
      `select u.id, u.email
         from auth.identites_externes i join auth.users u on u.id = i.user_id
        where i.fournisseur = 'google' and i.sujet = $1`,
      [profil.sujet],
    );
    if (relie.rows[0]) return { utilisateur: relie.rows[0], nouveau: false };

    // 2. L'adresse existe : le compte est rejoint. Une adresse qui n'était que déclarée est
    //    désormais prouvée ; le mot de passe posé par un inconnu tombe, ses sessions aussi.
    const existant = await db.query<Utilisateur & { prouvee: boolean }>(
      `select id, email, adresse_confirmee_le is not null as prouvee
         from auth.users where email = $1 for update`,
      [profil.email],
    );
    const compte = existant.rows[0];
    if (compte) {
      if (!compte.prouvee) {
        await db.query(
          `update auth.users
              set encrypted_password = null, adresse_confirmee_le = now(), attend_sa_preuve = false
            where id = $1`,
          [compte.id],
        );
        await fermerLesSessions(db, compte.id);
      }
      await db.query(
        `insert into auth.identites_externes (user_id, fournisseur, sujet)
         values ($1, 'google', $2)`,
        [compte.id, profil.sujet],
      );
      return { utilisateur: { id: compte.id, email: compte.email }, nouveau: false };
    }

    // 3. Personne : le compte naît, sans mot de passe, l'adresse prouvée par Google.
    const meta = {
      ...(profil.nom ? { display_name: profil.nom } : {}),
      ...(langue ? { locale: langue } : {}),
    };
    const ne = await db.query<Utilisateur>(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data, adresse_confirmee_le)
       values ($1, null, $2, now())
       returning id, email`,
      [profil.email, JSON.stringify(meta)],
    );
    const utilisateur = ne.rows[0]!;
    await db.query(
      `insert into auth.identites_externes (user_id, fournisseur, sujet)
       values ($1, 'google', $2)`,
      [utilisateur.id, profil.sujet],
    );
    return { utilisateur, nouveau: true };
  });
}
