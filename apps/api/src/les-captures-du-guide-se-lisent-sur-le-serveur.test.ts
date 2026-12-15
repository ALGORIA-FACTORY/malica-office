/**
 * Les captures du guide d'export d'un logiciel se lisent sur le serveur, jamais depuis le dépôt.
 *
 * Ce que ce fichier établit :
 *   — sans session, rien ne se lit ;
 *   — une capture absente répond 404 (le guide garde son texte) ;
 *   — une capture déposée sous `<STOCKAGE_RACINE>/guides/<logiciel>/` se lit, telle quelle ;
 *   — un logiciel inconnu du référentiel, ou un nom hors du motif, répond 404, même si un
 *     fichier de ce nom existe.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { creerCompte, emettreJeton, type Utilisateur } from "./auth.ts";
import { fermerLePool } from "./db.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

/** Des octets qui tiennent lieu d'image : le serveur ne les lit pas, il les rend. */
const OCTETS = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

describe("les captures du guide d'un logiciel", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `guide-${Date.now()}`;
  let racineEssai = "";
  let base = "";
  let arret: (() => Promise<void>) | null = null;
  let membre: Utilisateur;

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
  });

  after(async () => {
    if (arret) await arret();
    if (racineEssai) await rm(racineEssai, { recursive: true, force: true });
    await fermerLePool();
  });

  it("sans session : refusé", async () => {
    assert.equal((await lire("/guides/odoo/etape-1.jpg", null)).status, 401);
  });

  it("une capture absente : 404", async () => {
    assert.equal((await lire("/guides/odoo/etape-1.jpg")).status, 404);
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
});
