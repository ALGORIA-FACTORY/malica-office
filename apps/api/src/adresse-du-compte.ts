/**
 * L'adresse d'un compte : comment elle se prouve, comment elle change, et ce qui arrive quand la
 * personne qui la prouve n'est pas celle qui l'avait déclarée.
 *
 * On entre dans Malica sans attendre. L'adresse se prouve par ce qu'on y reçoit : le bouton d'un
 * courriel de Malica, le secret d'une invitation, ou Google quand il fait autorité. Seule la personne
 * CONNECTÉE à ce compte la prouve : un lien ouvert par un inconnu, ou par le robot d'une messagerie,
 * ne prouve rien.
 *
 * Quelqu'un peut avoir ouvert un compte sur l'adresse d'un autre, par une faute de frappe ou exprès.
 * Quand le vrai titulaire se présente, il ne reçoit jamais les données de ce compte et ne le fait
 * jamais disparaître : le compte quitte l'adresse (`auth.adresse_rendre`), et chacun garde les siennes.
 *
 * Tout geste verrouille le compte (`auth.users`) avant de lire un secret : un renvoi de lien et un
 * changement d'adresse qui se croisent ne prouvent jamais une adresse par le courriel d'une autre.
 */
import { timingSafeEqual } from "node:crypto";

import type { EtatDeLAdresse } from "@malica/socle/ports/auth";
import jwt from "jsonwebtoken";

import {
  cleDerivee,
  empreinteDe,
  empreinteDuCompte,
  fermerToutesLesSessionsDans,
  hacher,
  motDePasseJuste,
  nouveauSecret,
  preuveDInvitation,
  type Utilisateur,
} from "./auth.ts";
import {
  horsRlsAuthentificationEnUneRequete,
  horsRlsAuthentificationSeule,
  type Requete,
} from "./db.ts";

/** Trois jours : le lien d'un courriel lu après un week-end prouve encore. */
const DUREE_CONFIRMATION_MS = 3 * 24 * 60 * 60 * 1000;

/** Un quart d'heure pour choisir « c'est le mien » ou « repartir de zéro ». */
const DUREE_DE_LA_REPRISE = "15m";

/** Où en est l'adresse de ce compte. */
export async function etatDeLAdresse(userId: string): Promise<EtatDeLAdresse> {
  const { rows } = await horsRlsAuthentificationEnUneRequete<{ etat: EtatDeLAdresse }>(
    "select auth.adresse_etat($1) as etat",
    [userId],
  );
  return rows[0]!.etat;
}

/** Un secret neuf pour l'adresse de ce compte. `null` : inconnu, déjà prouvé, ou sans adresse. */
export async function demanderConfirmationAdresse(userId: string): Promise<{
  email: string;
  secret: string;
  locale: string;
  libelles: Record<string, string>;
} | null> {
  const secret = nouveauSecret();
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows } = await db.query<{
      email: string;
      locale: string;
      libelles: Record<string, string>;
    }>(
      `with compte as (
         select u.id, u.email from auth.users u
          where u.id = $1 and u.adresse_confirmee_le is null and u.email is not null
            for update),
       posee as (
         insert into auth.confirmations_adresse (user_id, adresse, empreinte, expire_le)
         select c.id, c.email, $2, $3 from compte c
         returning user_id, adresse)
       select p.adresse as email, x.locale, notif.libelles_du_courriel(x.locale) as libelles
         from posee p
        cross join lateral (select notif.langue_de_la_personne(p.user_id) as locale) x`,
      [userId, empreinteDe(secret), new Date(Date.now() + DUREE_CONFIRMATION_MS)],
    );
    return rows[0] ? { ...rows[0], secret } : null;
  });
}

/**
 * Prouve l'adresse du compte connecté contre un secret reçu à cette adresse : celui d'un courriel de
 * Malica, ou celui d'une invitation envoyée à la même adresse. `autre_compte` : le lien est celui
 * d'un autre compte. `perime` : inconnu, expiré, ou parti à une adresse que ce compte n'a plus.
 */
export async function confirmerAdresse(
  secret: string,
  userId: string,
): Promise<"confirmee" | "autre_compte" | "perime"> {
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows: comptes } = await db.query<{ email: string | null; prouvee: boolean }>(
      `select email, adresse_confirmee_le is not null as prouvee
         from auth.users where id = $1 for update`,
      [userId],
    );
    const compte = comptes[0]!;
    const { rows } = await db.query<{ user_id: string; vaut: boolean }>(
      `select c.user_id, c.adresse = $2 and c.utilise_le is null and c.expire_le > now() as vaut
         from auth.confirmations_adresse c where c.empreinte = $1`,
      [empreinteDe(secret), compte.email],
    );
    const demande = rows[0];
    if (demande && demande.user_id !== userId) return "autre_compte";
    if (compte.prouvee) return "confirmee";
    if (!(demande?.vaut ?? (await parUneInvitation(db, secret, compte.email)))) return "perime";
    await db.query("update auth.users set adresse_confirmee_le = now() where id = $1", [userId]);
    await perimerLesConfirmations(db, userId);
    return "confirmee";
  });
}

/** Le fragment d'un courriel d'invitation : le jeton, puis la signature que ce courriel est seul à porter. */
const LIEN_D_INVITATION = /^([0-9a-f]{64})\.([A-Za-z0-9_-]{43})$/;

async function parUneInvitation(
  db: Requete,
  secret: string,
  adresse: string | null,
): Promise<boolean> {
  const lu = LIEN_D_INVITATION.exec(secret);
  if (!lu || !timingSafeEqual(Buffer.from(lu[2]!), Buffer.from(preuveDInvitation(lu[1]!))))
    return false;
  const { rows } = await db.query<{ sienne: boolean }>(
    "select auth.invitation_adressee($1, $2) as sienne",
    [lu[1], adresse],
  );
  return rows[0]!.sienne;
}

async function perimerLesConfirmations(db: Requete, userId: string): Promise<void> {
  await db.query(
    `update auth.confirmations_adresse set utilise_le = now()
      where user_id = $1 and utilise_le is null`,
    [userId],
  );
}

/** « Ce n'est pas moi » : plus aucun rappel à cette adresse. Un secret inconnu ne dit rien. */
export async function arreterLesRappels(secret: string): Promise<void> {
  await horsRlsAuthentificationEnUneRequete(
    `update auth.users u set rappels_arretes_le = coalesce(u.rappels_arretes_le, now())
       from auth.confirmations_adresse c
      where c.empreinte = $1 and c.user_id = u.id and c.adresse = u.email`,
    [empreinteDe(secret)],
  );
}

/**
 * Change une adresse que personne n'a prouvée, ou en redonne une à un compte qui n'en a plus. Le mot
 * de passe est redemandé quand il y en a un : une session laissée ouverte ne suffit pas à emporter le
 * compte. Une adresse prouvée ne se change pas ici.
 */
export async function changerDAdresse(
  userId: string,
  adresse: string,
  motDePasse: string | undefined,
  preuveAttendue: boolean,
): Promise<"changee" | "deja_prouvee" | "mot_de_passe" | "prise"> {
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows } = await db.query<{
      email: string | null;
      encrypted_password: string | null;
      prouvee: boolean;
    }>(
      `select email, encrypted_password, adresse_confirmee_le is not null as prouvee
         from auth.users where id = $1 for update`,
      [userId],
    );
    const compte = rows[0]!;
    if (compte.prouvee) return "deja_prouvee";
    if (
      compte.encrypted_password !== null &&
      !(await motDePasseJuste(motDePasse ?? "", compte.encrypted_password))
    )
      return "mot_de_passe";
    const nouvelle = adresse.toLowerCase();
    if (nouvelle === compte.email) return "changee";
    // Un verrou par adresse : deux comptes qui la demandent ensemble se suivent, et le second lit le premier.
    await db.query("select pg_advisory_xact_lock(hashtextextended('adresse:' || $1, 0))", [
      nouvelle,
    ]);
    const { rows: prise } = await db.query("select 1 from auth.users where email = $1", [nouvelle]);
    if (prise[0]) return "prise";
    await db.query(
      `update auth.users
          set email = $2, adresse_rendue = null, adresse_posee_le = now(), rappels_envoyes = 0,
              rappels_arretes_le = null, preuve_attendue = preuve_attendue or $3
        where id = $1`,
      [userId, nouvelle, preuveAttendue],
    );
    // Un travail déjà en file n'a pas été écrit pour cette adresse, qu'elle soit la bonne ou non.
    await db.query(
      "select auth.courriels_en_attente_refuser($1, 'refus.courriel.adresse_changee', false)",
      [userId],
    );
    await perimerLesConfirmations(db, userId);
    await db.query(
      `update auth.reinitialisations set utilise_le = now()
        where user_id = $1 and utilise_le is null`,
      [userId],
    );
    return "changee";
  });
}

/* ------------------------------------------------ une adresse déjà déclarée par un autre compte */

/** Ce que la personne vient de prouver, et par quoi. */
interface PreuveDeReprise {
  compte: string;
  adresse: string;
  /** Google : l'identifiant et le nom de la personne. Absent : le lien d'un courriel. */
  google?: { sujet: string; nom: string | null };
}

/** Le jeton qui garde cette preuve le temps d'un choix. Il ne vaut que tant que l'adresse n'a pas bougé. */
export function emettreUneReprise(preuve: PreuveDeReprise): string {
  return jwt.sign({ ...preuve }, cleDerivee("reprise"), { expiresIn: DUREE_DE_LA_REPRISE });
}

function lireUneReprise(jeton: string): PreuveDeReprise | null {
  try {
    return jwt.verify(jeton, cleDerivee("reprise")) as unknown as PreuveDeReprise;
  } catch {
    // Expiré ou faux : la personne recommence, et rien n'a changé.
    return null;
  }
}

/** L'adresse que ce jeton prouve, pour compter les essais de mot de passe ; `null` s'il ne vaut plus. */
export function adresseDeLaReprise(jeton: string): string | null {
  return lireUneReprise(jeton)?.adresse ?? null;
}

/**
 * Le choix de la personne qui vient de prouver l'adresse.
 *
 * `neuf` : le compte en attente quitte l'adresse, et un compte vide naît, déjà prouvé.
 * `mien` : le compte est le sien, son mot de passe le montre ; il est prouvé. Ses autres sessions se
 * ferment. Après un mot de passe oublié, ce choix n'existe pas : rien d'autre que ce mot de passe, ou
 * un appareil connu, ne montre que le compte est à la même personne.
 */
export async function reprendre(
  jeton: string,
  choix: "neuf" | "mien",
  motDePasse: string | undefined,
  langue: string | undefined,
): Promise<
  | { issue: "ouvert"; utilisateur: Utilisateur; nouveau: boolean }
  | { issue: "mot_de_passe" }
  | { issue: "perime" }
> {
  const preuve = lireUneReprise(jeton);
  if (!preuve) return { issue: "perime" };
  const { google } = preuve;
  if (!google && (choix === "mien" || !motDePasse)) return { issue: "perime" };
  // Un mot de passe neuf se hache avant de tenir le verrou du compte.
  const empreinte = choix === "neuf" && !google ? await hacher(motDePasse!) : null;
  return horsRlsAuthentificationSeule(async (db) => {
    const { rows } = await db.query<{ encrypted_password: string | null }>(
      `select encrypted_password from auth.users
        where id = $1 and email = $2 and adresse_confirmee_le is null for update`,
      [preuve.compte, preuve.adresse],
    );
    const attente = rows[0];
    // Quelqu'un a déjà choisi, ou l'adresse a été prouvée entre-temps.
    if (!attente) return { issue: "perime" };

    if (choix === "mien") {
      if (
        !attente.encrypted_password ||
        !(await motDePasseJuste(motDePasse ?? "", attente.encrypted_password))
      )
        return { issue: "mot_de_passe" };
      await db.query("update auth.users set adresse_confirmee_le = now() where id = $1", [
        preuve.compte,
      ]);
      await perimerLesConfirmations(db, preuve.compte);
      await fermerToutesLesSessionsDans(db, preuve.compte);
      await relierAGoogle(db, preuve.compte, google!.sujet);
      return {
        issue: "ouvert",
        utilisateur: { id: preuve.compte, email: preuve.adresse },
        nouveau: false,
      };
    }

    await db.query("select auth.adresse_rendre($1)", [preuve.compte]);
    await db.query("select auth.essais_oublier($1)", [empreinteDuCompte(preuve.adresse)]);
    const utilisateur = await naitre(db, {
      email: preuve.adresse,
      empreinte,
      nom: google?.nom ?? null,
      langue,
      prouvee: true,
      preuveAttendue: true,
    });
    if (google) await relierAGoogle(db, utilisateur.id, google.sujet);
    return { issue: "ouvert", utilisateur, nouveau: true };
  });
}

/** Relie un compte à l'identité Google qui vient de le prouver. */
export async function relierAGoogle(db: Requete, userId: string, sujet: string): Promise<void> {
  await db.query(
    `insert into auth.identites_externes (user_id, fournisseur, sujet) values ($1, 'google', $2)`,
    [userId, sujet],
  );
}

/** Un compte naît dans la transaction de l'appelant. */
export async function naitre(
  db: Requete,
  i: {
    email: string;
    empreinte: string | null;
    nom: string | null;
    langue: string | undefined;
    prouvee: boolean;
    preuveAttendue: boolean;
  },
): Promise<Utilisateur> {
  const meta = {
    ...(i.nom ? { display_name: i.nom } : {}),
    ...(i.langue ? { locale: i.langue } : {}),
  };
  const { rows } = await db.query<Utilisateur>(
    `insert into auth.users
       (email, encrypted_password, raw_user_meta_data, adresse_confirmee_le, preuve_attendue)
     values ($1, $2, $3, case when $4 then now() end, $5)
     returning id, email`,
    [i.email, i.empreinte, JSON.stringify(meta), i.prouvee, i.preuveAttendue],
  );
  return rows[0]!;
}
