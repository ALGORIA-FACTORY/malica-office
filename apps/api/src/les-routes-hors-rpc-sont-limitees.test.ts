/**
 * Les routes qui ne passent pas par `/rpc` ont leur limite par appelant, et la sonde profonde ne
 * travaille pas à chaque appel. Par le réseau, contre la vraie application ; les bornes sont posées
 * par l'environnement avant son chargement, comme en production.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { creerCompte, emettreJeton } from "./auth.ts";
import { fermerLePool } from "./db.ts";
import { garderUnInstant } from "./garder-un-instant.ts";
import { REFUS_TROP_D_APPELS } from "./limite-par-appelant.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);
const BORNES = {
  LECTURES_PAR_MINUTE: 16,
  DEPOTS_PAR_MINUTE: 6,
  COMPOSITIONS_PAR_MINUTE: 3,
  ATTESTATIONS_PAR_MINUTE: 4,
  SONDES_PAR_MINUTE: 2,
};
const OCR = "http://ocr.essai.local";

describe("les routes hors /rpc sont limitées par appelant", { skip: !BASE_CONFIGUREE }, () => {
  const vraiFetch = globalThis.fetch;
  let base = "";
  let racine = "";
  let sondesDuLecteur = 0;
  let a = "";
  let b = "";
  let arret: (() => Promise<void>) | null = null;

  before(async () => {
    racine = await mkdtemp(path.join(tmpdir(), "malica-limites-"));
    process.env["STOCKAGE_RACINE"] = racine;
    process.env["OCR_URL"] = OCR;
    for (const [nom, borne] of Object.entries(BORNES)) process.env[nom] = String(borne);
    globalThis.fetch = async (entree, init) => {
      if (!String(entree).startsWith(OCR)) return vraiFetch(entree, init);
      sondesDuLecteur += 1;
      return new Response("{}", { status: 200 });
    };
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((r) => serveur.close(() => r()));
    const jeton = async (nom: string) => {
      const u = await creerCompte(`${nom}-${Date.now()}@essai.local`, "MotDePasseTresLong2026!");
      return `Bearer ${emettreJeton(u!, new Date())}`;
    };
    [a, b] = [await jeton("limites-a"), await jeton("limites-b")];
  });

  after(async () => {
    globalThis.fetch = vraiFetch;
    for (const nom of [...Object.keys(BORNES), "OCR_URL"]) delete process.env[nom];
    await arret?.();
    await fermerLePool();
    await rm(racine, { recursive: true, force: true });
  });

  const id = randomUUID();
  const familles: Array<[string, number, Array<[string, string]>]> = [
    [
      "lire",
      BORNES.LECTURES_PAR_MINUTE,
      [
        ["GET", "/pieces"],
        ["GET", "/moi"],
        ["GET", `/pieces/${id}/contenu`],
        ["GET", `/pieces/${id}/miniature`],
        ["GET", `/moi/photos/${id}`],
        ["GET", `/organisations/${id}/logo`],
        ["GET", "/guides/essai/essai"],
        ["GET", `/exports/${id}/contenu`],
      ],
    ],
    [
      "déposer",
      BORNES.DEPOTS_PAR_MINUTE,
      [
        ["POST", `/pieces/${id}/contenu`],
        ["PUT", "/moi/photo"],
        ["DELETE", "/moi/photo"],
        ["PUT", `/organisations/${id}/logo`],
        ["DELETE", `/organisations/${id}/logo`],
        ["PUT", "/guides/essai/essai"],
      ],
    ],
    [
      "composer",
      BORNES.COMPOSITIONS_PAR_MINUTE,
      [
        ["POST", `/pieces/${id}/note-justificative`],
        ["POST", "/impressions"],
        ["POST", "/exports/bibliotheque"],
      ],
    ],
    [
      "attester l'application",
      BORNES.ATTESTATIONS_PAR_MINUTE,
      [
        ["GET", "/integrite/defi"],
        ["POST", "/integrite/verdict"],
      ],
    ],
  ];

  for (const [geste, borne, routes] of familles)
    it(`${geste} : une borne partagée par ses routes, propre à chaque personne`, async () => {
      const appeler = (jeton: string, [methode, chemin]: [string, string]) =>
        vraiFetch(`${base}${chemin}`, {
          method: methode,
          headers: { authorization: jeton, "content-type": "application/json" },
          ...(methode === "GET" || methode === "DELETE" ? {} : { body: "{}" }),
        });
      for (let i = 0; i < borne; i++) {
        const r = await appeler(a, routes[i % routes.length]!);
        assert.notEqual(r.status, 429, `${routes[i % routes.length]!.join(" ")} : appel ${i + 1}`);
        await r.arrayBuffer();
      }
      for (const route of routes) {
        const r = await appeler(a, route);
        assert.equal(r.status, 429, route.join(" "));
        assert.deepEqual(await r.json(), { erreur: REFUS_TROP_D_APPELS });
        assert.ok(Number(r.headers.get("retry-after")) > 0);
      }
      assert.notEqual((await appeler(b, routes[0]!)).status, 429, "une autre personne passe");
    });

  it("trois cents sondes profondes ne travaillent qu'une fois, et répondent toutes", async () => {
    const statuts = new Set<number>();
    for (let i = 0; i < 300; i++) statuts.add((await vraiFetch(`${base}/sante/profonde`)).status);
    assert.deepEqual(statuts, new Set([200]));
    assert.ok(sondesDuLecteur <= 2, `${sondesDuLecteur} sondes`);
  });

  it("la sonde des sauvegardes est limitée par adresse", async () => {
    const statuts: number[] = [];
    for (let i = 0; i < 3; i++) statuts.push((await vraiFetch(`${base}/sante/sauvegarde`)).status);
    assert.equal(statuts[2], 429);
    assert.ok(statuts.slice(0, 2).every((s) => s !== 429));
  });
});

describe("garder un instant", () => {
  it("partage un calcul en cours, le garde sa durée, puis recommence", async () => {
    let heure = 0;
    let calculs = 0;
    const lire = garderUnInstant(
      async () => (calculs += 1),
      100,
      () => heure,
    );
    assert.deepEqual(await Promise.all([lire(), lire()]), [1, 1]);
    heure = 99;
    assert.equal(await lire(), 1);
    heure = 100;
    assert.equal(await lire(), 2);
  });

  it("ne garde pas un échec", async () => {
    let calculs = 0;
    const lire = garderUnInstant(async () => {
      calculs += 1;
      if (calculs === 1) throw new Error("un instant");
      return calculs;
    }, 1_000);
    await assert.rejects(lire());
    assert.equal(await lire(), 2);
  });
});
