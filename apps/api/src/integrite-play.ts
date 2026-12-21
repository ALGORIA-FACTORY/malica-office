/**
 * L'attestation Play Integrity de l'application Android, EN OBSERVATION
 * (21 décembre 2026).
 *
 * L'application demande un défi, le donne à Google Play, et nous renvoie le
 * jeton que Play lui rend. On le fait déchiffrer par Google et on CONSIGNE ce
 * qu'il dit : application reconnue par Play, appareil certifié, licence. On ne
 * refuse rien sur cette base — règle du dirigeant, « pas de blocage dans mon
 * app » : un téléphone sans services Google ou un émulateur reste servi.
 * Le journal dira, chiffres en main, si un refus vaudrait un jour la peine.
 *
 * Le défi est sans état : horodatage, aléa et identifiant de la personne,
 * signés d'une clé dérivée du secret des sessions. Il expire au bout de dix
 * minutes et ne vaut que pour la personne qui l'a demandé.
 *
 * Deux variables l'ouvrent, sur le serveur seulement :
 *   - `PLAY_INTEGRITE_COMPTE_DE_SERVICE` : le JSON du compte de service Google
 *     autorisé sur l'API Play Integrity (un secret) ;
 *   - `PLAY_INTEGRITE_PROJET` : le NUMÉRO du projet Google Cloud lié à
 *     l'application dans la Play Console, rendu à l'application avec le défi.
 * Sans l'une ou l'autre, rien n'est vérifié : la route répond « non_configure »
 * et l'application ne demande rien.
 */
import { randomBytes, timingSafeEqual, createHmac } from "node:crypto";

import jwt from "jsonwebtoken";

import { cleDerivee } from "./auth.ts";

/** Le paquet de l'application sur Google Play. */
export const PAQUET_PLAY = "com.algoriafactory.malica";
const DUREE_DU_DEFI_MS = 10 * 60 * 1000;
const PORTEE = "https://www.googleapis.com/auth/playintegrity";
const JETONS_GOOGLE = "https://oauth2.googleapis.com/token";

function signature(corps: string): string {
  return createHmac("sha256", cleDerivee("integrite-play")).update(corps).digest("base64url");
}

/** Un défi pour cette personne, à passer tel quel à Play (base64 web, sans retour à la ligne). */
export function emettreUnDefi(userId: string, maintenant = Date.now()): string {
  const corps = `${maintenant}.${randomBytes(12).toString("base64url")}.${userId}`;
  return Buffer.from(`${corps}.${signature(corps)}`).toString("base64url");
}

/** Le défi vient-il de nous, pour cette personne, il y a moins de dix minutes ? */
export function defiValide(defi: string, userId: string, maintenant = Date.now()): boolean {
  let clair: string;
  try {
    clair = Buffer.from(defi, "base64url").toString("utf8");
  } catch {
    return false;
  }
  const coupure = clair.lastIndexOf(".");
  if (coupure < 0) return false;
  const corps = clair.slice(0, coupure);
  const recu = Buffer.from(clair.slice(coupure + 1));
  const attendu = Buffer.from(signature(corps));
  if (recu.length !== attendu.length || !timingSafeEqual(recu, attendu)) return false;
  const [instant, , pour] = corps.split(".");
  const emisLe = Number(instant);
  if (pour !== userId || !Number.isFinite(emisLe)) return false;
  return maintenant - emisLe >= 0 && maintenant - emisLe <= DUREE_DU_DEFI_MS;
}

interface CompteDeService {
  client_email: string;
  private_key: string;
}

export interface AttestationPlay {
  compte: CompteDeService;
  /** Le numéro du projet Google Cloud, que l'application passe à Play. */
  projet: string;
}

/** Ce qu'il faut pour interroger Google, ou `null` : l'attestation n'est pas ouverte. */
export function attestationPlay(): AttestationPlay | null {
  const brut = process.env["PLAY_INTEGRITE_COMPTE_DE_SERVICE"]?.trim();
  const projet = process.env["PLAY_INTEGRITE_PROJET"]?.trim();
  if (!brut || !projet || !/^\d{1,20}$/.test(projet)) return null;
  try {
    const compte = JSON.parse(brut) as Partial<CompteDeService>;
    return compte.client_email && compte.private_key
      ? { compte: { client_email: compte.client_email, private_key: compte.private_key }, projet }
      : null;
  } catch {
    return null;
  }
}

type Chercher = typeof fetch;

let jetonDAcces: { valeur: string; jusquA: number } | null = null;

async function accesGoogle(compte: CompteDeService, chercher: Chercher): Promise<string> {
  if (jetonDAcces && jetonDAcces.jusquA > Date.now()) return jetonDAcces.valeur;
  const maintenant = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    {
      iss: compte.client_email,
      scope: PORTEE,
      aud: JETONS_GOOGLE,
      iat: maintenant,
      exp: maintenant + 3600,
    },
    compte.private_key,
    { algorithm: "RS256" },
  );
  const reponse = await chercher(JETONS_GOOGLE, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  if (!reponse.ok) throw new Error(`accès Google refusé (${reponse.status})`);
  const corps = (await reponse.json()) as { access_token: string; expires_in?: number };
  // Une minute de marge : un jeton qui expire pendant l'appel ne sert à rien.
  jetonDAcces = {
    valeur: corps.access_token,
    jusquA: Date.now() + ((corps.expires_in ?? 3600) - 60) * 1000,
  };
  return jetonDAcces.valeur;
}

/** Ce que Play dit du jeton, tel que Google le rend déchiffré. */
export interface ChargeDIntegrite {
  requestDetails?: { requestPackageName?: string; nonce?: string; timestampMillis?: string };
  appIntegrity?: { appRecognitionVerdict?: string; packageName?: string };
  deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
  accountDetails?: { appLicensingVerdict?: string };
}

/** Fait déchiffrer le jeton par Google. */
export async function dechiffrerLeJeton(
  jeton: string,
  compte: CompteDeService,
  chercher: Chercher = fetch,
): Promise<ChargeDIntegrite> {
  const acces = await accesGoogle(compte, chercher);
  const reponse = await chercher(
    `https://playintegrity.googleapis.com/v1/${PAQUET_PLAY}:decodeIntegrityToken`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${acces}`, "content-type": "application/json" },
      body: JSON.stringify({ integrity_token: jeton }),
    },
  );
  if (!reponse.ok) throw new Error(`jeton Play illisible (${reponse.status})`);
  return (
    ((await reponse.json()) as { tokenPayloadExternal?: ChargeDIntegrite }).tokenPayloadExternal ??
    {}
  );
}

/** Le verdict résumé, en mots du journal : jamais le jeton, jamais une valeur personnelle. */
export interface VerdictDIntegrite {
  /** Le défi, le paquet et la fraîcheur concordent. */
  concorde: boolean;
  motif: "ok" | "defi" | "paquet" | "perime";
  appareil: "fort" | "certifie" | "basique" | "aucun";
  application: string;
  licence: string;
}

/** Lit la charge déchiffrée contre le défi attendu. */
export function lireLeVerdict(
  charge: ChargeDIntegrite,
  userId: string,
  maintenant = Date.now(),
): VerdictDIntegrite {
  const details = charge.requestDetails ?? {};
  const emisLe = Number(details.timestampMillis);
  const motif: VerdictDIntegrite["motif"] =
    !details.nonce || !defiValide(details.nonce, userId, maintenant)
      ? "defi"
      : details.requestPackageName !== PAQUET_PLAY ||
          (charge.appIntegrity?.packageName && charge.appIntegrity.packageName !== PAQUET_PLAY)
        ? "paquet"
        : !Number.isFinite(emisLe) || maintenant - emisLe > DUREE_DU_DEFI_MS
          ? "perime"
          : "ok";
  const verdicts = new Set(charge.deviceIntegrity?.deviceRecognitionVerdict ?? []);
  const appareil: VerdictDIntegrite["appareil"] = verdicts.has("MEETS_STRONG_INTEGRITY")
    ? "fort"
    : verdicts.has("MEETS_DEVICE_INTEGRITY")
      ? "certifie"
      : verdicts.has("MEETS_BASIC_INTEGRITY")
        ? "basique"
        : "aucun";
  const mot = (v: string | undefined) =>
    v && /^[A-Z_]{1,40}$/.test(v) ? v.toLowerCase() : "inconnu";
  return {
    concorde: motif === "ok",
    motif,
    appareil,
    application: mot(charge.appIntegrity?.appRecognitionVerdict),
    licence: mot(charge.accountDetails?.appLicensingVerdict),
  };
}

/** Pour les tests : oublie le jeton d'accès gardé. */
export function oublierLAccesGoogle(): void {
  jetonDAcces = null;
}
