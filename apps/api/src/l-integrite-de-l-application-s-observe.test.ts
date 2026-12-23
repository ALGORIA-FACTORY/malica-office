/**
 * L'attestation Play Integrity, en observation (21 décembre 2026) : le défi
 * vient de nous, pour cette personne, et expire ; le verdict se résume en mots
 * du journal ; Google est interrogé avec l'identité de la machine, sans
 * aucune clé (22 décembre 2026). Rien ici ne
 * refuse un appareil : c'est l'objet même de l'observation.
 */
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import {
  attestationPlay,
  dechiffrerLeJeton,
  defiValide,
  emettreUnDefi,
  lireLeVerdict,
  PAQUET_PLAY,
} from "./integrite-play.ts";
import { oublierLeJeton } from "./malica/lecture/acces-fournisseur.ts";

const T0 = Date.UTC(2027, 0, 10, 9);
const MOI = "11111111-1111-4111-8111-111111111111";
const AUTRE = "22222222-2222-4222-8222-222222222222";

before(() => {
  process.env["JWT_SECRET"] ??= "secret-de-test-assez-long-pour-les-sessions-0123456789";
});

describe("le défi", () => {
  it("vaut pour la personne qui l'a demandé, dix minutes", () => {
    const defi = emettreUnDefi(MOI, T0);
    assert.match(defi, /^[A-Za-z0-9_-]{16,500}$/);
    assert.equal(defiValide(defi, MOI, T0 + 60_000), true);
    assert.equal(defiValide(defi, AUTRE, T0 + 60_000), false);
    assert.equal(defiValide(defi, MOI, T0 + 11 * 60_000), false);
  });

  it("refuse un défi retouché ou inventé", () => {
    const defi = emettreUnDefi(MOI, T0);
    const clair = Buffer.from(defi, "base64url").toString("utf8");
    const retouche = Buffer.from(clair.replace(String(T0), String(T0 + 1))).toString("base64url");
    assert.equal(defiValide(retouche, MOI, T0), false);
    assert.equal(defiValide("bidon", MOI, T0), false);
  });
});

describe("le verdict", () => {
  const charge = (nonce: string, extra: object = {}) => ({
    requestDetails: { requestPackageName: PAQUET_PLAY, nonce, timestampMillis: String(T0) },
    appIntegrity: { appRecognitionVerdict: "PLAY_RECOGNIZED", packageName: PAQUET_PLAY },
    deviceIntegrity: {
      deviceRecognitionVerdict: ["MEETS_DEVICE_INTEGRITY", "MEETS_BASIC_INTEGRITY"],
    },
    accountDetails: { appLicensingVerdict: "LICENSED" },
    ...extra,
  });

  it("concorde et se résume en mots", () => {
    assert.deepEqual(lireLeVerdict(charge(emettreUnDefi(MOI, T0)), MOI, T0 + 1000), {
      concorde: true,
      motif: "ok",
      appareil: "certifie",
      application: "play_recognized",
      licence: "licensed",
      activite: "inconnu",
      android: 0,
      play_protect: "inconnu",
      risque_d_acces: "",
    });
  });

  it("consigne aussi l'activité, Play Protect et le risque d'accès, sans rien nommer", () => {
    const riche = charge(emettreUnDefi(MOI, T0), {
      deviceIntegrity: {
        deviceRecognitionVerdict: ["MEETS_STRONG_INTEGRITY", "MEETS_DEVICE_INTEGRITY"],
        recentDeviceActivity: { deviceActivityLevel: "LEVEL_1" },
        deviceAttributes: { sdkVersion: 35 },
      },
      environmentDetails: {
        playProtectVerdict: "NO_ISSUES",
        appAccessRiskVerdict: {
          appsDetected: ["KNOWN_INSTALLED", "UNKNOWN_CAPTURING", "com.espion <script>"],
        },
      },
    });
    const v = lireLeVerdict(riche, MOI, T0 + 1000);
    assert.equal(v.appareil, "fort");
    assert.equal(v.activite, "level_1");
    assert.equal(v.android, 35);
    assert.equal(v.play_protect, "no_issues");
    // Un nom venu d'ailleurs n'entre jamais dans le journal.
    assert.equal(v.risque_d_acces, "known_installed,unknown_capturing");
  });

  it("dit pourquoi il ne concorde pas, sans rien refuser", () => {
    assert.equal(lireLeVerdict(charge(emettreUnDefi(AUTRE, T0)), MOI, T0).motif, "defi");
    const autrePaquet = charge(emettreUnDefi(MOI, T0), {
      appIntegrity: { appRecognitionVerdict: "UNRECOGNIZED_VERSION", packageName: "com.copie" },
    });
    assert.equal(lireLeVerdict(autrePaquet, MOI, T0).motif, "paquet");
    const vide = lireLeVerdict({}, MOI, T0);
    assert.deepEqual(
      { motif: vide.motif, appareil: vide.appareil, application: vide.application },
      { motif: "defi", appareil: "aucun", application: "inconnu" },
    );
  });
});

describe("Google", () => {
  it("n'est ouvert qu'avec le numéro du projet, sans aucune clé", () => {
    delete process.env["PLAY_INTEGRITE_PROJET"];
    assert.equal(attestationPlay(), null);
    process.env["PLAY_INTEGRITE_PROJET"] = "pas-un-numero";
    assert.equal(attestationPlay(), null);
    process.env["PLAY_INTEGRITE_PROJET"] = "123456789012";
    assert.deepEqual(attestationPlay(), { projet: "123456789012" });
    delete process.env["PLAY_INTEGRITE_PROJET"];
  });

  it("s'interroge avec la machine empruntée pour la seule portée Play Integrity", async () => {
    oublierLeJeton();
    const appels: { url: string; init: RequestInit }[] = [];
    const COMPTE = "malica-pilote@malica-office-algoria.iam.gserviceaccount.com";
    const chercher = (async (url: string, init: RequestInit) => {
      appels.push({ url, init });
      if (url.startsWith("http://169.254.169.254/")) {
        assert.equal((init.headers as Record<string, string>)["Metadata-Flavor"], "Google");
        if (url.endsWith("/default/email")) return new Response(COMPTE);
        return new Response(JSON.stringify({ access_token: "machine", expires_in: 3600 }));
      }
      if (url.startsWith("https://iamcredentials.")) {
        return new Response(
          JSON.stringify({
            accessToken: "integrite",
            expireTime: new Date(Date.now() + 3600_000).toISOString(),
          }),
        );
      }
      return new Response(
        JSON.stringify({
          tokenPayloadExternal: { accountDetails: { appLicensingVerdict: "LICENSED" } },
        }),
      );
    }) as typeof fetch;

    const charge = await dechiffrerLeJeton("jeton-play", chercher);
    assert.equal(charge.accountDetails?.appLicensingVerdict, "LICENSED");
    assert.equal(
      appels[0]!.url,
      "http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/token",
    );
    assert.equal(
      appels[1]!.url,
      "http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/email",
    );
    const emprunt = appels[2]!;
    assert.equal(
      emprunt.url,
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(COMPTE)}:generateAccessToken`,
    );
    assert.equal(emprunt.init.method, "POST");
    assert.equal(
      (emprunt.init.headers as Record<string, string>)["authorization"],
      "Bearer machine",
    );
    assert.deepEqual(JSON.parse(String(emprunt.init.body)), {
      scope: ["https://www.googleapis.com/auth/playintegrity"],
      lifetime: "3600s",
    });
    const dechiffrement = appels[3]!;
    assert.equal(
      dechiffrement.url,
      `https://playintegrity.googleapis.com/v1/${PAQUET_PLAY}:decodeIntegrityToken`,
    );
    assert.equal(
      (dechiffrement.init.headers as Record<string, string>)["authorization"],
      "Bearer integrite",
    );
    // Le jeton se garde : un second appel ne repasse ni par la machine ni par IAM.
    await dechiffrerLeJeton("jeton-play", chercher);
    assert.equal(appels.filter((a) => !a.url.startsWith("https://playintegrity.")).length, 3);
  });

  it("refuse une adresse de compte étrange sans rien emprunter", async () => {
    oublierLeJeton();
    const appels: string[] = [];
    const chercher = (async (url: string) => {
      appels.push(url);
      if (url.endsWith("/default/email")) return new Response("x@evil.example/../");
      return new Response(JSON.stringify({ access_token: "machine", expires_in: 3600 }));
    }) as typeof fetch;
    await assert.rejects(dechiffrerLeJeton("jeton-play", chercher), /identité Google Cloud/);
    assert.equal(
      appels.some((u) => u.startsWith("https://iamcredentials.")),
      false,
    );
  });

  it("hors de Google Cloud, échoue sans jeton ni appel à Play", async () => {
    oublierLeJeton();
    const appels: string[] = [];
    const chercher = (async (url: string) => {
      appels.push(url);
      throw new Error("injoignable");
    }) as typeof fetch;
    await assert.rejects(dechiffrerLeJeton("jeton-play", chercher), /identité Google Cloud/);
    assert.equal(
      appels.some((u) => u.startsWith("https://playintegrity.")),
      false,
    );
  });
});
