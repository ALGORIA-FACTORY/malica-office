/**
 * Les captures du guide d'export d'un logiciel se lisent sur le serveur, jamais depuis le dépôt.
 *
 * Ce que ce fichier établit :
 *   — sans session, rien ne se lit ;
 *   — une capture absente répond 404 (le guide garde son texte) ;
 *   — une capture déposée sous `<STOCKAGE_RACINE>/guides/<logiciel>/` se lit, telle quelle ;
 *   — un logiciel inconnu du référentiel, ou un nom hors du motif, répond 404, même si un
 *     fichier de ce nom existe ;
 *   — seul un opérateur de la tour dépose une capture (`PUT`) : elle est ré-encodée, jamais gardée
 *     telle quelle, et le dépôt s'inscrit au journal de la plateforme avec son empreinte ; un
 *     membre ordinaire, un fichier qui n'est pas une image ou un logiciel inconnu sont refusés.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { createCanvas } from "@napi-rs/canvas";
import pg from "pg";

import { creerCompte, emettreJeton, type Utilisateur } from "./auth.ts";
import { fermerLePool } from "./db.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

/** Une vraie petite image PNG, que le serveur doit ré-encoder. */
function unPng(): Buffer {
  const toile = createCanvas(40, 25);
  const ctx = toile.getContext("2d");
  ctx.fillStyle = "#3A8F54";
  ctx.fillRect(0, 0, 40, 25);
  return toile.toBuffer("image/png");
}

/** Des octets qui tiennent lieu d'image : le serveur ne les lit pas, il les rend. */
const OCTETS = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

describe("les captures du guide d'un logiciel", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `guide-${Date.now()}`;
  let racineEssai = "";
  let base = "";
  let arret: (() => Promise<void>) | null = null;
  let membre: Utilisateur;
  let operateur: Utilisateur;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"], max: 1 });

  const deposer = (chemin: string, qui: Utilisateur, corps: Buffer) =>
    fetch(`${base}${chemin}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${emettreJeton(qui, new Date())}`,
        "Content-Type": "application/octet-stream",
      },
      body: corps,
    });

  const lire = (chemin: string, qui: Utilisateur | null = membre) =>
    fetch(`${base}${chemin}`, {
      headers: qui ? { Authorization: `Bearer ${emettreJeton(qui, new Date())}` } : {},
    });

  before(async () => {
    racineEssai = await mkdtemp(path.join(tmpdir(), "malica-guide-"));
    process.env["STOCKAGE_RACINE"] = racineEssai;
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((resoudre) => serveur.once("listening", resoudre));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));
    const m = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(m);
    membre = m;
    const o = await creerCompte(`${marque}-tour@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(o);
    operateur = o;
    await admin.query("insert into app.platform_operators (user_id) values ($1)", [operateur.id]);
  });

  after(async () => {
    if (arret) await arret();
    if (racineEssai) await rm(racineEssai, { recursive: true, force: true });
    await admin.end();
    await fermerLePool();
  });

  it("sans session : refusé", async () => {
    assert.equal((await lire("/guides/odoo/etape-1.jpg", null)).status, 401);
  });

  it("une capture pas encore déposée : rien à montrer, sans erreur", async () => {
    assert.equal((await lire("/guides/odoo/etape-1.jpg")).status, 204);
  });

  it("une capture déposée se lit, telle quelle", async () => {
    await mkdir(path.join(racineEssai, "guides", "odoo"), { recursive: true });
    await writeFile(path.join(racineEssai, "guides", "odoo", "etape-1.jpg"), OCTETS);
    const r = await lire("/guides/odoo/etape-1.jpg");
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "image/jpeg");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), OCTETS);
  });

  it("un logiciel inconnu, ou un nom hors du motif : 404", async () => {
    await mkdir(path.join(racineEssai, "guides", "inconnu"), { recursive: true });
    await writeFile(path.join(racineEssai, "guides", "inconnu", "etape-1.jpg"), OCTETS);
    await writeFile(path.join(racineEssai, "guides", "odoo", "etape-1.svg"), OCTETS);
    await writeFile(path.join(racineEssai, "guides", "odoo", "Etape-1.jpg"), OCTETS);
    for (const chemin of [
      "/guides/inconnu/etape-1.jpg",
      "/guides/odoo/etape-1.svg",
      "/guides/odoo/Etape-1.jpg",
      "/guides/odoo/..%2Fodoo%2Fetape-1.jpg",
    ]) {
      assert.equal((await lire(chemin)).status, 404, chemin);
    }
  });
  it("un opérateur de la tour dépose une capture : ré-encodée, lisible, inscrite au journal", async () => {
    const png = unPng();
    const r = await deposer("/guides/odoo/etape-6.jpg", operateur, png);
    assert.equal(r.status, 200);
    const { empreinte } = (await r.json()) as { empreinte: string };
    assert.match(empreinte, /^[0-9a-f]{64}$/);
    const lue = await lire("/guides/odoo/etape-6.jpg");
    assert.equal(lue.status, 200);
    const octets = Buffer.from(await lue.arrayBuffer());
    // Un JPEG, pas le PNG reçu : rien des octets reçus n'est gardé.
    assert.deepEqual([...octets.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    assert.notDeepEqual(octets, png);
    const { rows } = await admin.query<{ detail: Record<string, string> }>(
      `select detail from audit.journal_plateforme
        where acte = 'guide.capture_deposee' and detail->>'operateur' = $1`,
      [operateur.id],
    );
    assert.equal(rows.length, 1);
    assert.deepEqual(
      {
        logiciel: rows[0]!.detail["logiciel"],
        image: rows[0]!.detail["image"],
        empreinte: rows[0]!.detail["empreinte"],
      },
      { logiciel: "odoo", image: "etape-6.jpg", empreinte },
    );
  });

  it("un membre ordinaire ne dépose rien, et rien n'est écrit", async () => {
    assert.equal((await deposer("/guides/odoo/etape-5.jpg", membre, unPng())).status, 404);
    assert.equal((await lire("/guides/odoo/etape-5.jpg")).status, 204);
  });

  it("ni un fichier qui n'est pas une image, ni un logiciel inconnu, ni un nom hors du motif", async () => {
    assert.equal((await deposer("/guides/odoo/etape-4.jpg", operateur, OCTETS)).status, 415);
    assert.equal((await lire("/guides/odoo/etape-4.jpg")).status, 204);
    assert.equal((await deposer("/guides/inconnu/etape-1.jpg", operateur, unPng())).status, 404);
    assert.equal((await deposer("/guides/odoo/etape-1.svg", operateur, unPng())).status, 404);
  });
});
