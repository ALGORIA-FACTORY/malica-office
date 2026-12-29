/**
 * Les essais de connexion : qui attend, et qui entre.
 *
 * Un compteur par compte seul laissait n'importe qui fermer l'accès d'autrui. Les essais se
 * comptent donc par provenance, en base (`auth.essai_compter`, qui dit la règle et tient les
 * seuils) : une provenance qui insiste attend, le titulaire entre toujours depuis un appareil connu.
 *
 * Un appareil devient connu quand une session s'y ouvre. Il garde un secret signé pour CE compte :
 * un cookie `httpOnly` dans le navigateur, le stockage de l'application dans la coque, qui n'envoie
 * pas de cookie. Ce secret ne connecte personne : il choisit seulement le compteur. Une coque plus
 * ancienne ne le présente pas ; elle compte comme une provenance inconnue.
 *
 * Seules des empreintes à clé partent vers la base : l'adresse électronique, l'adresse IP et le
 * secret de l'appareil n'y entrent pas. Une adresse sans compte suit le même chemin.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { Request, Response } from "express";
import { ipKeyGenerator } from "express-rate-limit";

import { cleDerivee, empreinteDuCompte, type Porteur, type Utilisateur } from "./auth.ts";
import { horsRlsAuthentificationEnUneRequete, horsRlsAuthentificationSeule } from "./db.ts";
import { estUneCoque, titulaireDeLaSession } from "./session.ts";

/** Les clés du refus, traduites en fr/en/ar dans `@malica/socle/messages`. */
const REFUS_TROP_D_ESSAIS = "refus.connexion.trop_d_essais";
const REFUS_REINITIALISER = "refus.connexion.reinitialiser";

/** Le secret d'un appareil : son aléa, puis la signature qui le lie au compte. */
const FORME_D_UN_APPAREIL = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;

/** La longueur d'un préfixe IPv6 : un abonné en reçoit un entier, une adresse ne le désigne pas. */
const PREFIXE_IPV6 = 64;

const hmac = (usage: string, ...parties: Array<string | Buffer>): Buffer => {
  const h = createHmac("sha256", cleDerivee(usage));
  for (const p of parties) h.update(p).update("\0");
  return h.digest();
};

const signer = (compte: Buffer, alea: string) => hmac("appareil-connu", compte, alea);
const empreinteDeLAppareil = (secret: string) => hmac("empreinte-d-appareil", secret);

/** Un cookie par compte : deux personnes qui partagent un poste ne se retirent pas leur statut. */
const nomDuCookie = (compte: Buffer) => `malica_appareil_${compte.toString("hex").slice(0, 16)}`;

/** L'empreinte de l'appareil présenté pour ce compte ; `null` s'il n'y en a pas, ou s'il est faux. */
function appareilPresente(req: Request, compte: Buffer): Buffer | null {
  const brut: unknown = estUneCoque(req)
    ? (req.body as { appareil?: unknown } | undefined)?.appareil
    : (req.cookies as Record<string, unknown> | undefined)?.[nomDuCookie(compte)];
  const lu = typeof brut === "string" ? FORME_D_UN_APPAREIL.exec(brut) : null;
  if (!lu) return null;
  const signature = Buffer.from(lu[2]!, "base64url");
  if (!timingSafeEqual(signature, signer(compte, lu[1]!))) return null;
  return empreinteDeLAppareil(lu[0]);
}

/** D'où vient cet essai sur ce compte : une empreinte à clé, jamais l'adresse IP. */
const provenance = (req: Request, compte: Buffer) =>
  hmac("provenance", compte, ipKeyGenerator(req.ip ?? "inconnue", PREFIXE_IPV6));

/** Qui présente cette requête : sa session, si elle tient, et l'appareil qu'il présente pour une adresse. */
export async function porteurDe(req: Request): Promise<Porteur> {
  return {
    session: (await titulaireDeLaSession(req))?.id ?? null,
    appareil: (adresse) => appareilPresente(req, empreinteDuCompte(adresse)),
  };
}

/**
 * Compte un compte qui naît de cette provenance. Faux : elle en a trop ouvert aujourd'hui
 * (`auth.reglages_de_l_adresse`). Elle n'entre pas en base : son empreinte à clé seulement.
 */
export async function naissancePermise(req: Request): Promise<boolean> {
  const { rows } = await horsRlsAuthentificationEnUneRequete<{ permise: boolean }>(
    "select auth.naissance_compter($1) as permise",
    [hmac("naissance", ipKeyGenerator(req.ip ?? "inconnue", PREFIXE_IPV6))],
  );
  return rows[0]!.permise;
}

export interface EssaiPermis {
  connu: boolean;
  /** Si cet essai échoue, son titulaire reçoit un courriel. */
  avertir: boolean;
}

/**
 * Compte cet essai, ou le refuse : la réponse 429 part alors d'ici, avec `Retry-After`, sans que le
 * mot de passe soit vérifié ni la connexion retenue. `null` : l'essai ne se fait pas.
 */
export async function permettreUnEssai(
  req: Request,
  res: Response,
  email: string,
): Promise<EssaiPermis | null> {
  const compte = empreinteDuCompte(email);
  const { rows } = await horsRlsAuthentificationEnUneRequete<{
    issue: "permis" | "attendre" | "reinitialiser";
    attente_s: number;
    connu: boolean;
    avertir: boolean;
  }>("select * from auth.essai_compter($1, $2, $3)", [
    compte,
    provenance(req, compte),
    appareilPresente(req, compte),
  ]);
  const essai = rows[0]!;
  if (essai.issue === "permis") return { connu: essai.connu, avertir: essai.avertir };
  if (essai.issue === "attendre") res.setHeader("Retry-After", String(essai.attente_s));
  res.status(429).json({
    erreur: essai.issue === "attendre" ? REFUS_TROP_D_ESSAIS : REFUS_REINITIALISER,
  });
  return null;
}

/**
 * Une session s'ouvre sur cet appareil : il devient connu, sous un secret neuf. Rend ce que la coque
 * doit garder ; le navigateur, lui, reçoit un cookie. `essai` : celui que le mot de passe vient de
 * réussir ; absent quand la session s'ouvre autrement (Google, inscription, réinitialisation).
 *
 * Un compte sans adresse se connecte par celle qu'il avait déclarée. Elle est à quelqu'un d'autre :
 * sa réussite rend son propre essai, et n'efface aucun de ceux qui protègent ce titulaire.
 */
export async function reconnaitreLAppareil(
  req: Request,
  res: Response,
  utilisateur: Utilisateur,
  adresse: string,
  essai: EssaiPermis | null = null,
): Promise<{ jetonAppareil?: string }> {
  const compte = empreinteDuCompte(adresse);
  const alea = randomBytes(32).toString("base64url");
  const secret = `${alea}.${signer(compte, alea).toString("base64url")}`;
  const sansAdresse = utilisateur.email === null;
  const secondes = await horsRlsAuthentificationSeule(async (db) => {
    if (sansAdresse && essai && !essai.connu)
      await db.query("select auth.essai_rendre($1, $2)", [compte, provenance(req, compte)]);
    const { rows } = await db.query<{ secondes: number }>(
      `select extract(epoch from auth.appareil_reconnaitre($1, $2, $3, $4))::integer as secondes`,
      [
        compte,
        empreinteDeLAppareil(secret),
        appareilPresente(req, compte),
        sansAdresse ? essai?.connu || null : (essai?.connu ?? null),
      ],
    );
    await db.query("select auth.appareil_rattacher($1, $2)", [
      empreinteDeLAppareil(secret),
      utilisateur.id,
    ]);
    return rows[0]!.secondes;
  });
  if (estUneCoque(req)) return { jetonAppareil: secret };
  res.cookie(nomDuCookie(compte), secret, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    path: "/auth",
    maxAge: secondes * 1000,
  });
  return {};
}
