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
 * Une variable l'ouvre, sur le serveur seulement : `PLAY_INTEGRITE_PROJET`,
 * le NUMÉRO du projet Google Cloud lié à l'application dans la Play Console
 * (Protected with Play › Play Integrity API), rendu à l'application avec le
 * défi. Google est interrogé avec l'identité de la MACHINE (22 décembre 2026) :
 * le compte de service de la VM du pilote, qui s'emprunte lui-même pour la
 * seule portée Play Integrity (`jetonDeLaMachine`, IAM Credentials), dans un
 * projet où les API Play Integrity et IAM Credentials sont activées et qui est
 * lié dans la Play Console (infra/gcp/pilote.sh). Aucune clé n'existe : rien à garder, rien
 * à faire tourner, rien qui puisse fuir. Hors de Google Cloud (staging), pas
 * de jeton : la route répond « erreur », consignée, et rien n'est refusé.
 * Sans la variable, la route répond « non_configure » et l'application ne
 * demande rien.
 */
import { randomBytes, timingSafeEqual, createHmac } from "node:crypto";

import { cleDerivee } from "./auth.ts";
import { jetonDeLaMachine } from "./malica/lecture/acces-fournisseur.ts";

/** Le paquet de l'application sur Google Play. */
export const PAQUET_PLAY = "com.algoriafactory.malica";
const DUREE_DU_DEFI_MS = 10 * 60 * 1000;
const PORTEE = "https://www.googleapis.com/auth/playintegrity";
const DECHIFFRER = `https://playintegrity.googleapis.com/v1/${PAQUET_PLAY}:decodeIntegrityToken`;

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

export interface AttestationPlay {
  /** Le numéro du projet Google Cloud, que l'application passe à Play. */
  projet: string;
}

/** Ce qu'il faut pour interroger Google, ou `null` : l'attestation n'est pas ouverte. */
export function attestationPlay(): AttestationPlay | null {
  const projet = process.env["PLAY_INTEGRITE_PROJET"]?.trim();
  return projet && /^\d{1,20}$/.test(projet) ? { projet } : null;
}

type Chercher = typeof fetch;

/** Ce que Play dit du jeton, tel que Google le rend déchiffré. */
export interface ChargeDIntegrite {
  requestDetails?: { requestPackageName?: string; nonce?: string; timestampMillis?: string };
  appIntegrity?: { appRecognitionVerdict?: string; packageName?: string };
  deviceIntegrity?: {
    deviceRecognitionVerdict?: string[];
    recentDeviceActivity?: { deviceActivityLevel?: string };
    deviceAttributes?: { sdkVersion?: number };
  };
  accountDetails?: { appLicensingVerdict?: string };
  environmentDetails?: {
    playProtectVerdict?: string;
    appAccessRiskVerdict?: { appsDetected?: string[] };
  };
}

/** Fait déchiffrer le jeton par Google, avec l'identité de la machine. */
export async function dechiffrerLeJeton(
  jeton: string,
  chercher: Chercher = fetch,
): Promise<ChargeDIntegrite> {
  const acces = await jetonDeLaMachine(DECHIFFRER, { portee: PORTEE, fetch: chercher });
  if (!acces) throw new Error("pas d'identité Google Cloud sur cette machine");
  const reponse = await chercher(DECHIFFRER, {
    method: "POST",
    headers: { authorization: `Bearer ${acces}`, "content-type": "application/json" },
    body: JSON.stringify({ integrity_token: jeton }),
  });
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
  /** Jetons demandés par l'appareil ces dernières heures (`level_1` à `level_4`). */
  activite: string;
  /** Android de l'appareil (niveau d'API), 0 s'il n'est pas dit. */
  android: number;
  /**
   * Play Protect : `no_issues`, `no_data`, `possible_risk`, `medium_risk`, `high_risk`…
   * Les clés du verdict sont celles du journal (`observabilite.etapes`), en minuscules :
   * une clé qu'il n'autorise pas y est écartée sans bruit.
   */
  play_protect: string;
  /**
   * Applications qui pourraient voir l'écran ou le piloter, par famille et
   * jamais par nom, séparées par des virgules ; vide s'il n'y en a pas.
   */
  risque_d_acces: string;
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
    v && /^[A-Z][A-Z0-9_]{0,39}$/.test(v) ? v.toLowerCase() : "inconnu";
  return {
    concorde: motif === "ok",
    motif,
    appareil,
    application: mot(charge.appIntegrity?.appRecognitionVerdict),
    licence: mot(charge.accountDetails?.appLicensingVerdict),
    activite: mot(charge.deviceIntegrity?.recentDeviceActivity?.deviceActivityLevel),
    android: Number.isInteger(charge.deviceIntegrity?.deviceAttributes?.sdkVersion)
      ? charge.deviceIntegrity!.deviceAttributes!.sdkVersion!
      : 0,
    play_protect: mot(charge.environmentDetails?.playProtectVerdict),
    risque_d_acces: (charge.environmentDetails?.appAccessRiskVerdict?.appsDetected ?? [])
      .map(mot)
      .filter((v) => v !== "inconnu")
      .slice(0, 8)
      .join(","),
  };
}
