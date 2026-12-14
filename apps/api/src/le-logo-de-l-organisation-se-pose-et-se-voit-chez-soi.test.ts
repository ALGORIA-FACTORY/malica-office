/**
 * Le logo d'une organisation se pose par ceux qui la dirigent, et ne se voit que chez elle.
 *
 * Ce que ce fichier établit :
 *   — le dirigeant pose le logo ; ce qui est gardé est un PNG refait par le serveur, borné à
 *     900 × 300 sans agrandir ;
 *   — un membre le voit ; une personne d'une autre organisation, ou sans session, non ;
 *   — un collaborateur ne le pose pas, ne l'ôte pas : 404, et rien ne change ;
 *   — des octets qui ne sont pas une image admise sont refusés (415) ;
 *   — `logoDeLOrganisation` dit la version ; l'ôter l'efface de la base et du disque.
 */
import assert from "node:assert/strict";
import { access, mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { createCanvas, loadImage } from "@napi-rs/canvas";
import pg from "pg";

import { creerCompte, emettreJeton, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { ouvrirLOffreEnBase } from "./facturation/ouvrir-une-offre.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

/** Un PNG 1800 × 300 : plus large que la borne, pour que la réduction se voie. */
async function bandeau(): Promise<Buffer> {
  const toile = createCanvas(1800, 300);
  const ctx = toile.getContext("2d");
  ctx.fillStyle = "#0A0A0A";
  ctx.fillRect(0, 0, 1800, 300);
  return await toile.encode("png");
}

describe("le logo d'une organisation", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `logo-${Date.now()}`;
  let racineEssai = "";
  let base = "";
  let arret: (() => Promise<void>) | null = null;
  let dirigeant: Utilisateur;
  let membre: Utilisateur;
  let tiers: Utilisateur;
  let pme = "";
  let autre = "";

  const admin = async <T>(f: (p: pg.Pool) => Promise<T>) => {
    const p = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    try {
      return await f(p);
    } finally {
      await p.end();
    }
  };
  const entetes = (qui: Utilisateur) => ({
    Authorization: `Bearer ${emettreJeton(qui, new Date())}`,
  });
  const adresse = () => `${base}/organisations/${pme}/logo`;
  const poser = (qui: Utilisateur, octets: Buffer) =>
    fetch(adresse(), { method: "PUT", headers: entetes(qui), body: octets });
  const oter = (qui: Utilisateur) => fetch(adresse(), { method: "DELETE", headers: entetes(qui) });
  const voir = (qui: Utilisateur | null) => fetch(adresse(), { headers: qui ? entetes(qui) : {} });
  const version = (qui: Utilisateur) =>
    sousIdentiteDuServeur(qui.id, (db) =>
      executerRpc(
        db,
        { depot: "identite", methode: "logoDeLOrganisation", args: [pme] },
        "serveur",
      ),
    ) as Promise<string | null>;
  const organisation = (qui: Utilisateur, nom: string) =>
    sousIdentiteDuServeur(qui.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [nom, matriculeDEssai()],
      );
      return rows[0]!.id;
    });

  before(async () => {
    racineEssai = await mkdtemp(path.join(tmpdir(), "malica-logo-"));
    process.env["STOCKAGE_RACINE"] = racineEssai;
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((resoudre) => serveur.once("listening", resoudre));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));

    const d = await creerCompte(`${marque}-dir@essai.local`, "MotDePasseTresLong2026!");
    const m = await creerCompte(`${marque}-membre@essai.local`, "MotDePasseTresLong2026!");
    const t = await creerCompte(`${marque}-tiers@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(d && m && t);
    dirigeant = d;
    membre = m;
    tiers = t;
    pme = await organisation(dirigeant, `PAPETERIE ESSAI ${marque}`);
    autre = await organisation(tiers, `QUINCAILLERIE ESSAI ${marque}`);
    // Une licence Team ouvre les sièges, par la vraie porte.
    await ouvrirLOffreEnBase(dirigeant.id, pme, "team");
    await admin((p) =>
      p.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [pme, membre.id],
      ),
    );
  });

  after(async () => {
    if (arret) await arret();
    await admin((p) =>
      p.query(
        `update identity.organizations set archived_at = now(),
              archived_reason = 'fixture de test automatisé' where id = any($1)`,
        [[pme, autre]],
      ),
    );
    if (racineEssai) await rm(racineEssai, { recursive: true, force: true });
    await fermerLePool();
  });

  it("sans logo posé : 404, et aucune version", async () => {
    assert.equal((await voir(dirigeant)).status, 404);
    assert.equal(await version(dirigeant), null);
  });

  it("un collaborateur ne le pose pas", async () => {
    assert.equal((await poser(membre, await bandeau())).status, 404);
    assert.equal(await version(dirigeant), null);
  });

  it("le dirigeant le pose ; un membre le voit, réduit à 900 px de large", async () => {
    const pose = await poser(dirigeant, await bandeau());
    assert.equal(pose.status, 200);
    const { version: v } = (await pose.json()) as { version: string };
    assert.match(v, /^[0-9a-f]{64}$/);
    assert.equal(await version(membre), v);

    const vue = await voir(membre);
    assert.equal(vue.status, 200);
    assert.equal(vue.headers.get("content-type"), "image/png");
    const image = await loadImage(Buffer.from(await vue.arrayBuffer()));
    assert.deepEqual([image.width, image.height], [900, 150]);
  });

  it("une autre organisation, ou personne, ne le voit pas", async () => {
    assert.equal((await voir(tiers)).status, 404);
    assert.equal(await version(tiers), null);
    assert.equal((await voir(null)).status, 401);
  });

  it("des octets qui ne sont pas une image sont refusés, et le logo reste", async () => {
    const avant = await version(dirigeant);
    for (const octets of [Buffer.from("%PDF-1.4\n%%EOF"), Buffer.from("pas une image")]) {
      assert.equal((await poser(dirigeant, octets)).status, 415);
    }
    assert.equal(await version(dirigeant), avant);
  });

  it("un collaborateur ne l'ôte pas ; le dirigeant l'efface de la base et du disque", async () => {
    const chemin = path.join(racineEssai, "logos", `${pme}.png`);
    await access(chemin);
    assert.equal((await oter(membre)).status, 404);
    await access(chemin);
    assert.equal((await oter(dirigeant)).status, 204);
    await assert.rejects(access(chemin));
    assert.equal(await version(dirigeant), null);
    assert.equal((await voir(membre)).status, 404);
  });
});
