/**
 * L'attestation Play Integrity, en observation (21 décembre 2026) : le défi
 * vient de nous, pour cette personne, et expire ; le verdict se résume en mots
 * du journal ; Google est interrogé avec un compte de service. Rien ici ne
 * refuse un appareil : c'est l'objet même de l'observation.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { before, describe, it } from "node:test";

import jwt from "jsonwebtoken";

import {
  attestationPlay,
  dechiffrerLeJeton,
  defiValide,
  emettreUnDefi,
  lireLeVerdict,
  oublierLAccesGoogle,
  PAQUET_PLAY,
} from "./integrite-play.ts";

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
    });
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
  it("n'est ouvert qu'avec le compte de service et le numéro du projet", () => {
    delete process.env["PLAY_INTEGRITE_COMPTE_DE_SERVICE"];
    delete process.env["PLAY_INTEGRITE_PROJET"];
    assert.equal(attestationPlay(), null);
    process.env["PLAY_INTEGRITE_COMPTE_DE_SERVICE"] = JSON.stringify({
      client_email: "play@essai.iam.gserviceaccount.com",
      private_key: "cle",
    });
    assert.equal(attestationPlay(), null);
    process.env["PLAY_INTEGRITE_PROJET"] = "123456789012";
    assert.equal(attestationPlay()?.projet, "123456789012");
    delete process.env["PLAY_INTEGRITE_COMPTE_DE_SERVICE"];
    delete process.env["PLAY_INTEGRITE_PROJET"];
  });

  it("s'interroge avec un jeton d'accès signé par le compte de service", async () => {
    oublierLAccesGoogle();
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const compte = {
      client_email: "play@essai.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    const appels: { url: string; init: RequestInit }[] = [];
    const chercher = (async (url: string, init: RequestInit) => {
      appels.push({ url, init });
      if (url.includes("oauth2")) {
        const assertion = new URLSearchParams(String(init.body)).get("assertion")!;
        const lu = jwt.verify(assertion, publicKey, { algorithms: ["RS256"] }) as jwt.JwtPayload;
        assert.equal(lu["scope"], "https://www.googleapis.com/auth/playintegrity");
        return new Response(JSON.stringify({ access_token: "acces", expires_in: 3600 }));
      }
      return new Response(
        JSON.stringify({
          tokenPayloadExternal: { accountDetails: { appLicensingVerdict: "LICENSED" } },
        }),
      );
    }) as typeof fetch;

    const charge = await dechiffrerLeJeton("jeton-play", compte, chercher);
    assert.equal(charge.accountDetails?.appLicensingVerdict, "LICENSED");
    const dechiffrement = appels[1]!;
    assert.equal(
      dechiffrement.url,
      `https://playintegrity.googleapis.com/v1/${PAQUET_PLAY}:decodeIntegrityToken`,
    );
    assert.equal(
      (dechiffrement.init.headers as Record<string, string>)["authorization"],
      "Bearer acces",
    );
    // Le jeton d'accès se garde : un second appel ne repasse pas par OAuth.
    await dechiffrerLeJeton("jeton-play", compte, chercher);
    assert.equal(appels.filter((a) => a.url.includes("oauth2")).length, 1);
  });
});
