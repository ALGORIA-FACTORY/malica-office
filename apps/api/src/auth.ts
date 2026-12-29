/**
 * L'authentification — ce que GoTrue faisait, écrit ici.
 *
 * JWT et bcrypt, comme le prescrit le chapitre 08 du Guide de Stack. Le jeton
 * ne porte qu'une identité : tout ce qui décide d'un droit — appartenance,
 * rôle, mandat — est lu en base par les politiques RLS. Un jeton volé ne
 * confère donc rien de plus que l'identité qu'il nomme, et une révocation
 * d'appartenance prend effet immédiatement, sans attendre son expiration.
 *
 * Le jeton lui-même se révoque (audit du 6 novembre 2026, S4) : il porte un
 * identifiant de session (`sid`) et sa date d'émission à la milliseconde
 * (`iat`), confrontés à chaque requête à ce que la base tient — les sessions
 * fermées une à une, et l'instant avant lequel toutes les sessions du compte
 * sont closes (`20261205093000_le_jeton_d_acces_se_revoque`).
 */

import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";

import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

import {
  horsRlsAuthentificationEnUneRequete,
  horsRlsAuthentificationSeule,
  sousIdentite,
  type Requete,
} from "./db.ts";

/**
 * Chaque incrément double le temps de calcul. 12 place une vérification autour
 * de 250 ms : assez lent pour rendre la force brute inutilisable, assez rapide
 * pour une connexion.
 */
const COUT_BCRYPT = 12;

/** Douze heures, comme le cookie du navigateur. Le jeton se révoque : la déconnexion le ferme. */
const DUREE_JETON = "12h";

export interface Utilisateur {
  id: string;
  email: string;
}

/** Ce qu'un jeton bien signé dit de la session qu'il ouvre. */
export interface JetonLu extends Utilisateur {
  /** L'identifiant de la session (`sid`) : ce que ferme la déconnexion d'un appareil. */
  session: string;
  /** Son émission, à la milliseconde : comparée à l'instant où tout a été fermé. */
  emisLe: Date;
  /** Son expiration : au-delà, le fermer ne sert plus à rien. */
  expireLe: Date;
}

function secret(): string {
  const valeur = process.env["JWT_SECRET"];
  if (!valeur || valeur.length < 32) {
    // Un secret absent ou court rendrait tous les jetons falsifiables. On
    // refuse de démarrer plutôt que de servir une authentification factice.
    throw new Error("JWT_SECRET absente ou trop courte (32 caractères minimum)");
  }
  return valeur;
}

/**
 * Une clé propre à un usage, dérivée du secret des sessions : un défi signé avec
 * elle ne peut jamais passer pour un jeton de session, ni l'inverse.
 */
export function cleDerivee(usage: string): Buffer {
  return createHmac("sha256", secret()).update(`malica:${usage}`).digest();
}

/** L'empreinte à clé d'une adresse saisie : elle compte ses essais, qu'un compte existe ou non. */
export function empreinteDuCompte(email: string): Buffer {
  return createHmac("sha256", cleDerivee("compte")).update(email.trim().toLowerCase()).digest();
}

/**
 * Signe un jeton émis à `emisLe`. L'instant vient de la BASE
 * (`auth.instant_d_emission`), jamais de l'horloge de l'API : c'est l'horloge
 * qui pose `sessions_invalidees_le`, et deux horloges qui dérivent d'une
 * milliseconde rendraient un jeton neuf « d'avant » une fermeture, ou l'inverse.
 *
 * `iat` à la milliseconde (une NumericDate peut être fractionnaire) : la
 * réinitialisation ferme les sessions puis en ouvre une, dans la même seconde.
 */
export function emettreJeton(utilisateur: Utilisateur, emisLe: Date): string {
  return jwt.sign(
    {
      sub: utilisateur.id,
      email: utilisateur.email,
      sid: randomUUID(),
      iat: emisLe.getTime() / 1000,
    },
    secret(),
    { expiresIn: DUREE_JETON },
  );
}

/** L'instant d'émission d'un jeton pour ce compte, lu dans la transaction donnée. */
async function instantDEmissionDans(db: Requete, userId: string): Promise<Date> {
  const { rows } = await db.query<{ instant: Date }>(
    "select auth.instant_d_emission($1) as instant",
    [userId],
  );
  return rows[0]!.instant;
}

/** Ouvre une session — l'inscription, la connexion : un jeton daté par la base. */
export async function ouvrirUneSession(utilisateur: Utilisateur): Promise<string> {
  const emisLe = await horsRlsAuthentificationSeule((db) =>
    instantDEmissionDans(db, utilisateur.id),
  );
  return emettreJeton(utilisateur, emisLe);
}

/** Un `sid` est un uuid : autre chose, même signé, n'atteint pas la base. */
const FORME_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * La signature et la forme, sans la base — `sessionEnVigueur` dit le reste.
 * Un jeton sans `sid`, émis avant le 6 novembre 2026, ne se fermerait pas : il
 * n'ouvre plus rien, et la personne se reconnecte une fois.
 */
export function lireJeton(jeton: string): JetonLu | null {
  try {
    const charge = jwt.verify(jeton, secret()) as {
      sub?: string;
      email?: string;
      sid?: string;
      iat?: number;
      exp?: number;
    };
    if (!charge.sub || !charge.email || !charge.sid || !charge.iat || !charge.exp) return null;
    if (!FORME_UUID.test(charge.sid) || !FORME_UUID.test(charge.sub)) return null;
    return {
      id: charge.sub,
      email: charge.email,
      session: charge.sid,
      // Arrondi, pas tronqué : 1762430000.123 × 1000 peut valoir …122,9999.
      emisLe: new Date(Math.round(charge.iat * 1000)),
      expireLe: new Date(charge.exp * 1000),
    };
  } catch {
    // Signature invalide, jeton expiré, forme inattendue : dans tous les cas
    // l'appelant n'est personne. On ne distingue pas les causes — le dire
    // renseignerait un attaquant sur ce qu'il doit corriger.
    return null;
  }
}

/**
 * La session de ce jeton tient-elle encore ? Ni fermée une à une, ni émise
 * avant l'instant où toutes l'ont été. Une requête hors transaction, deux
 * sondes d'index : le prix de la révocation, payé à chaque requête
 * authentifiée.
 */
export async function sessionEnVigueur(jeton: JetonLu): Promise<boolean> {
  const { rows } = await horsRlsAuthentificationEnUneRequete<{ tient: boolean }>(
    "select auth.session_en_vigueur($1, $2, $3) as tient",
    [jeton.id, jeton.session, jeton.emisLe],
  );
  return rows[0]?.tient === true;
}

/**
 * Ferme la session de ce jeton, et elle seule : la déconnexion d'un appareil.
 * Les fermetures dont le jeton a expiré ne servent plus, elles partent.
 */
export async function fermerLaSession(jeton: JetonLu): Promise<void> {
  await horsRlsAuthentificationSeule(async (db) => {
    await db.query(
      `insert into auth.sessions_fermees (id, user_id, expire_le)
         values ($1, $2, $3)
       on conflict (id) do nothing`,
      [jeton.session, jeton.id, jeton.expireLe],
    );
    await db.query(`delete from auth.sessions_fermees where expire_le < now()`);
  });
}

/**
 * Toutes les sessions du compte tombent : ses jetons d'accès émis jusqu'ici,
 * et ses jetons longs. Dans la transaction de l'appelant — la réinitialisation
 * le fait avec le changement de mot de passe, d'un seul geste.
 *
 * Le compte d'abord, verrouillé : `rafraichir` le verrouille aussi, AVANT le
 * jeton long (même ordre, pas d'interblocage). Un rafraîchissement déjà parti
 * finit donc avant ce qui suit, et un rafraîchissement qui part après attend
 * notre fin et trouve son jeton révoqué. Sans ce verrou, le jeton long né d'un
 * rafraîchissement concurrent échappait à la révocation (READ COMMITTED : une
 * ligne commitée après le début de la requête n'est pas vue).
 *
 * Le premier ordre prend le verrou et révoque ce qu'il voit ; le second révoque
 * ce qui a été commité pendant l'attente du verrou, que le premier ne voyait pas.
 *
 * L'instant de fermeture est pris APRÈS le verrou (`clock_timestamp()`, pas le
 * début de la transaction), arrondi à la milliseconde suivante : tout jeton
 * émis avant, à la milliseconde près, tombe ; celui qu'émet ensuite le même
 * geste (`auth.instant_d_emission`) n'est jamais « d'avant ».
 */
export async function fermerToutesLesSessionsDans(db: Requete, userId: string): Promise<void> {
  await db.query(
    `with compte as (select u.id from auth.users u where u.id = $1 for update)
     update auth.refresh_tokens set revoque_le = now()
      where user_id = (select id from compte) and revoque_le is null`,
    [userId],
  );
  await db.query(
    `update auth.users
        set sessions_invalidees_le = date_trunc('milliseconds', clock_timestamp())
                                     + interval '1 millisecond'
      where id = $1`,
    [userId],
  );
  await db.query(
    `update auth.refresh_tokens set revoque_le = now()
      where user_id = $1 and revoque_le is null`,
    [userId],
  );
}

/** La déconnexion de partout : tous les appareils du compte. */
export async function fermerToutesLesSessions(userId: string): Promise<void> {
  await horsRlsAuthentificationSeule((db) => fermerToutesLesSessionsDans(db, userId));
}

/**
 * Crée un compte. `null` si l'adresse en a déjà un : l'appelant n'en dira rien. `attendSaPreuve` :
 * son mot de passe ne l'ouvre qu'une fois l'adresse prouvée par le lien reçu (`auth.compte_creer`).
 */
export async function creerCompte(
  email: string,
  motDePasse: string,
  nom?: string,
  /** La langue de l'inscription : le profil naît avec elle (`identity.profil_naissant`, A-04). */
  langue?: string,
  attendSaPreuve = false,
): Promise<Utilisateur | null> {
  const empreinte = await bcrypt.hash(motDePasse, COUT_BCRYPT);
  const meta = { ...(nom ? { display_name: nom } : {}), ...(langue ? { locale: langue } : {}) };
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows } = await db.query<Utilisateur>(
      "select id, email from auth.compte_creer($1, $2, $3, $4)",
      [email.toLowerCase(), empreinte, JSON.stringify(meta), attendSaPreuve],
    );
    return rows[0] ?? null;
  });
}

export async function verifierCompte(
  email: string,
  motDePasse: string,
): Promise<Utilisateur | null> {
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows } = await db.query<
      Utilisateur & { encrypted_password: string | null; attend_sa_preuve: boolean }
    >(`select id, email, encrypted_password, attend_sa_preuve from auth.users where email = $1`, [
      email.toLowerCase(),
    ]);
    const compte = rows[0];

    // La comparaison est menée même sans compte, contre une empreinte factice :
    // sans cela, l'écart de temps de réponse dirait à un attaquant quelles
    // adresses existent.
    const empreinte = compte?.encrypted_password ?? `$2a$${COUT_BCRYPT}$${"x".repeat(53)}`;
    const valide = await bcrypt.compare(motDePasse, empreinte);

    // Un accès qui attend la preuve de son adresse répond comme un mot de passe faux : le dire
    // révélerait qu'il vient de naître, donc que les autres existaient.
    if (!compte || !valide || compte.attend_sa_preuve) return null;
    return { id: compte.id, email: compte.email };
  });
}

/**
 * Ce que l'utilisateur voit de lui-même — lu sous la RLS, comme tout le reste.
 * Ses adhésions, réelles ou par l'accès total (`mes_adhesions_v`) : la table
 * des adhésions, lue sans filtre, rendait aussi celles de ses collègues.
 */
export async function organisations(utilisateur: Utilisateur) {
  return sousIdentite(utilisateur.id, async (db) => {
    const { rows } = await db.query(
      `select o.id, o.name, o.kind, m.role
         from mes_adhesions_v m
         join identity.organizations o on o.id = m.tenant_id
        order by o.name`,
    );
    return rows;
  });
}

/* ------------------------------------------------ le jeton de rafraîchissement
 *
 * Le jeton d'accès dure douze heures. Sur un téléphone, douze heures voudraient
 * dire un mot de passe chaque matin, et une file hors ligne qui se vide la nuit
 * tomberait en 401. D'où un second jeton, long, révocable parce qu'il vit en
 * base, par son empreinte, et qui tourne à chaque usage : un jeton volé ne vaut
 * qu'un seul rafraîchissement, et le
 * légitime, présenté ensuite, est refusé — ce qui se voit.
 *
 * Le navigateur n'en reçoit pas : il garde le cookie de douze heures.
 */

/** Trente jours : un dirigeant qui n'ouvre pas l'application pendant un mois se reconnecte. */
const DUREE_RAFRAICHISSEMENT_MS = 30 * 24 * 60 * 60 * 1000;

export function empreinteDe(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function nouveauSecret(): string {
  return randomBytes(32).toString("base64url");
}

/** La forme d'un secret : 32 octets en base64url. Celle qu'un appareil propose doit la tenir. */
export const FORME_DU_SECRET = /^[A-Za-z0-9_-]{43}$/;

/** Émet un jeton de rafraîchissement pour cet utilisateur. Rend le secret, une seule fois. */
export async function emettreJetonDeRafraichissement(
  utilisateur: Utilisateur,
  appareil: string | null,
): Promise<string> {
  const secret = nouveauSecret();
  await horsRlsAuthentificationSeule((db) =>
    db.query(
      `insert into auth.refresh_tokens (user_id, empreinte, appareil, expire_le)
         values ($1, $2, $3, $4)`,
      [
        utilisateur.id,
        empreinteDe(secret),
        appareil,
        new Date(Date.now() + DUREE_RAFRAICHISSEMENT_MS),
      ],
    ),
  );
  return secret;
}

/**
 * Tourne un jeton : l'ancien est révoqué, un nouveau est émis, l'identité est
 * rendue, avec l'instant d'émission du jeton d'accès à signer. `null` si le
 * jeton est inconnu, expiré ou déjà tourné — on ne dit pas lequel, pour la
 * même raison qu'à la connexion.
 *
 * Le compte est verrouillé AVANT le jeton long, dans l'ordre de « partout »
 * (`fermerToutesLesSessionsDans`) : les deux gestes se suivent, ils ne se
 * croisent pas. L'instant d'émission est lu sous ce verrou.
 *
 * `prochain` : le secret suivant, tiré et déjà rangé par l'appareil. Si notre
 * réponse se perd, il le présente et la session continue. L'ancien n'en vaut
 * pas plus : tourné, il est refusé, quel que soit le secret qui l'accompagne.
 * Un secret déjà pris ne tourne rien.
 */
export async function rafraichir(
  secret: string,
  appareil: string | null,
  prochain?: string,
): Promise<{ utilisateur: Utilisateur; jetonRafraichissement: string; emisLe: Date } | null> {
  const nouveau = prochain ?? nouveauSecret();
  const empreinte = empreinteDe(secret);
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows: comptes } = await db.query<Utilisateur>(
      `select u.id, u.email
         from auth.users u
        where u.id = (select t.user_id from auth.refresh_tokens t where t.empreinte = $1)
        for update`,
      [empreinte],
    );
    const compte = comptes[0];
    if (!compte) return null;

    const { rows } = await db.query<{ id: string; expire_le: Date; revoque_le: Date | null }>(
      `select t.id, t.expire_le, t.revoque_le
         from auth.refresh_tokens t
        where t.empreinte = $1
        for update of t`,
      [empreinte],
    );
    const ancien = rows[0];
    if (!ancien || ancien.revoque_le || ancien.expire_le.getTime() < Date.now()) return null;

    const { rows: emis } = await db.query<{ id: string }>(
      `insert into auth.refresh_tokens (user_id, empreinte, appareil, expire_le)
         values ($1, $2, $3, $4)
       on conflict (empreinte) do nothing
       returning id`,
      [compte.id, empreinteDe(nouveau), appareil, new Date(Date.now() + DUREE_RAFRAICHISSEMENT_MS)],
    );
    if (!emis[0]) return null;
    await db.query(
      `update auth.refresh_tokens set revoque_le = now(), remplace_par = $2 where id = $1`,
      [ancien.id, emis[0].id],
    );
    return {
      utilisateur: { id: compte.id, email: compte.email },
      jetonRafraichissement: nouveau,
      emisLe: await instantDEmissionDans(db, compte.id),
    };
  });
}

/* ------------------------------------------------ le mot de passe oublié
 *
 * Une demande rend un secret à envoyer par courriel — jamais à l'écran : la
 * réponse de l'API est la même que l'adresse existe ou non. Le secret vaut une
 * heure, une seule fois ; seule son empreinte est gardée. L'utiliser change le
 * mot de passe et ferme toutes les sessions du compte, jetons d'accès et jetons
 * longs : un téléphone perdu ne survit pas à un changement de mot de passe.
 */

const DUREE_REINITIALISATION_MS = 60 * 60 * 1000;

/** `null` si l'adresse est inconnue — l'appelant n'en dira rien. */
export async function demanderReinitialisation(email: string): Promise<{
  email: string;
  secret: string;
  expireLe: Date;
  locale: string;
  libelles: Record<string, string>;
} | null> {
  const secret = nouveauSecret();
  const expireLe = new Date(Date.now() + DUREE_REINITIALISATION_MS);
  return horsRlsAuthentificationSeule(async (db) => {
    // La langue de la personne, et les textes du courriel dans cette langue.
    const { rows } = await db.query<{
      email: string;
      locale: string;
      libelles: Record<string, string>;
    }>(
      `with posee as (
         insert into auth.reinitialisations (user_id, empreinte, expire_le)
         select u.id, $2, $3 from auth.users u where u.email = $1
         returning user_id)
       select $1::text as email, x.locale, notif.libelles_du_courriel(x.locale) as libelles
         from posee p
        cross join lateral (select notif.langue_de_la_personne(p.user_id) as locale) x`,
      [email.toLowerCase(), empreinteDe(secret), expireLe],
    );
    const ligne = rows[0];
    return ligne
      ? { email: ligne.email, secret, expireLe, locale: ligne.locale, libelles: ligne.libelles }
      : null;
  });
}

/**
 * À qui et dans quelle langue écrire, quand un courriel du compte ne porte aucun secret. `null` si
 * l'adresse n'a pas de compte : rien ne part, et l'appelant n'en dit rien.
 */
export async function titulaireDuCompte(email: string): Promise<{
  email: string;
  locale: string;
  libelles: Record<string, string>;
} | null> {
  const { rows } = await horsRlsAuthentificationEnUneRequete<{
    email: string;
    locale: string;
    libelles: Record<string, string>;
  }>(
    `select u.email, x.locale, notif.libelles_du_courriel(x.locale) as libelles
       from auth.users u
      cross join lateral (select notif.langue_de_la_personne(u.id) as locale) x
      where u.email = $1`,
    [email.toLowerCase()],
  );
  return rows[0] ?? null;
}

/**
 * Change le mot de passe contre un secret valide. `null` si le secret est
 * inconnu, expiré ou déjà utilisé — sans dire lequel.
 */
export async function reinitialiser(
  secret: string,
  motDePasse: string,
): Promise<(Utilisateur & { emisLe: Date }) | null> {
  const empreinte = await bcrypt.hash(motDePasse, COUT_BCRYPT);
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows } = await db.query<{
      id: string;
      user_id: string;
      email: string;
      expire_le: Date;
      utilise_le: Date | null;
    }>(
      `select r.id, r.user_id, u.email, r.expire_le, r.utilise_le
         from auth.reinitialisations r
         join auth.users u on u.id = r.user_id
        where r.empreinte = $1
        for update of r`,
      [empreinteDe(secret)],
    );
    const demande = rows[0];
    if (!demande || demande.utilise_le || demande.expire_le.getTime() < Date.now()) return null;
    // Le lien prouve l'adresse : un accès qui n'attendait que cela s'ouvre.
    await db.query(
      `update auth.users
          set encrypted_password = $2,
              adresse_confirmee_le = case when attend_sa_preuve then now() else adresse_confirmee_le end,
              attend_sa_preuve = false
        where id = $1`,
      [demande.user_id, empreinte],
    );
    // Toutes les demandes du compte tombent avec celle-ci, et toutes ses
    // sessions : les jetons d'accès émis jusqu'ici, et les jetons longs.
    await db.query(
      `update auth.reinitialisations set utilise_le = now()
        where user_id = $1 and utilise_le is null`,
      [demande.user_id],
    );
    await fermerToutesLesSessionsDans(db, demande.user_id);
    // Ses essais manqués s'effacent, et aucun appareil n'est plus connu.
    await db.query("select auth.essais_oublier($1)", [empreinteDuCompte(demande.email)]);
    // La session qu'ouvre ce geste est datée de la fermeture même : elle tient.
    return {
      id: demande.user_id,
      email: demande.email,
      emisLe: await instantDEmissionDans(db, demande.user_id),
    };
  });
}

/**
 * La confirmation de l'adresse d'un compte (audit du 23 novembre 2026, B4).
 *
 * Une adresse déclarée n'ouvre aucune invitation : seule une adresse PROUVÉE le
 * fait (`app.mon_email()`). Le lien part à l'inscription, et à la demande ; il
 * vaut trois jours, une seule fois, et seule son empreinte est gardée. C'est la
 * seule preuve : le lien d'une invitation n'en est pas une (celui qui invite le
 * reçoit aussi).
 */
const DUREE_CONFIRMATION_MS = 3 * 24 * 60 * 60 * 1000;

/** `null` si le compte est inconnu ou déjà confirmé : il n'y a rien à envoyer. */
export async function demanderConfirmationAdresse(userId: string): Promise<{
  email: string;
  secret: string;
  expireLe: Date;
  locale: string;
  libelles: Record<string, string>;
} | null> {
  const secret = nouveauSecret();
  const expireLe = new Date(Date.now() + DUREE_CONFIRMATION_MS);
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows } = await db.query<{
      email: string;
      locale: string;
      libelles: Record<string, string>;
    }>(
      `with posee as (
         insert into auth.confirmations_adresse (user_id, empreinte, expire_le)
         select u.id, $2, $3 from auth.users u
          where u.id = $1 and u.adresse_confirmee_le is null
         returning user_id)
       select u.email::text as email, x.locale, notif.libelles_du_courriel(x.locale) as libelles
         from posee p
         join auth.users u on u.id = p.user_id
        cross join lateral (select notif.langue_de_la_personne(p.user_id) as locale) x`,
      [userId, empreinteDe(secret), expireLe],
    );
    const ligne = rows[0];
    return ligne
      ? { email: ligne.email, secret, expireLe, locale: ligne.locale, libelles: ligne.libelles }
      : null;
  });
}

/**
 * Confirme l'adresse contre un secret valide. Faux si le secret est inconnu,
 * expiré ou déjà utilisé — sans dire lequel.
 */
export async function confirmerAdresse(secret: string): Promise<boolean> {
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows } = await db.query<{ user_id: string; expire_le: Date; utilise_le: Date | null }>(
      `select c.user_id, c.expire_le, c.utilise_le
         from auth.confirmations_adresse c
        where c.empreinte = $1
        for update`,
      [empreinteDe(secret)],
    );
    const demande = rows[0];
    if (!demande || demande.utilise_le || demande.expire_le.getTime() < Date.now()) return false;
    await db.query(
      `update auth.users
          set adresse_confirmee_le = coalesce(adresse_confirmee_le, now()), attend_sa_preuve = false
        where id = $1`,
      [demande.user_id],
    );
    await db.query(
      `update auth.confirmations_adresse set utilise_le = now()
        where user_id = $1 and utilise_le is null`,
      [demande.user_id],
    );
    return true;
  });
}

/** L'adresse du compte est-elle prouvée ? */
export async function adresseConfirmee(userId: string): Promise<boolean> {
  const { rows } = await horsRlsAuthentificationEnUneRequete<{ ok: boolean }>(
    `select adresse_confirmee_le is not null as ok from auth.users where id = $1`,
    [userId],
  );
  return rows[0]?.ok ?? false;
}

/** Révoque un jeton — la déconnexion. Un jeton inconnu ou déjà révoqué ne dit rien. */
export async function revoquerJetonDeRafraichissement(secret: string): Promise<void> {
  await horsRlsAuthentificationSeule((db) =>
    db.query(
      `update auth.refresh_tokens set revoque_le = now()
        where empreinte = $1 and revoque_le is null`,
      [empreinteDe(secret)],
    ),
  );
}
