/**
 * La sonde profonde : la base sous le rôle de l'API, le stockage qui écrit et
 * relit. Ce que la surveillance verra en production, éprouvé ici sur une
 * racine de stockage jetable.
 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import pg from "pg";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);
const ADMIN_CONFIGURE = BASE_CONFIGUREE && Boolean(process.env["DATABASE_URL_ADMIN"]);

describe("la sonde profonde", { skip: !BASE_CONFIGUREE }, () => {
  let racineEssai = "";
  let base = "";
  let arret: (() => Promise<void>) | null = null;

  before(async () => {
    racineEssai = await mkdtemp(path.join(tmpdir(), "malica-sante-"));
    process.env["STOCKAGE_RACINE"] = racineEssai;
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((resoudre) => serveur.once("listening", resoudre));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));
  });

  after(async () => {
    await arret?.();
    const { fermerLePool } = await import("./db.ts");
    await fermerLePool();
    await rm(racineEssai, { recursive: true, force: true });
  });

  it("dit ok quand la base et le stockage répondent, et ne laisse rien derrière elle", async () => {
    const r = await fetch(`${base}/sante/profonde`);
    assert.equal(r.status, 200);
    const corps = (await r.json()) as {
      etat: string;
      base: string;
      stockage: string;
      version: string;
    };
    assert.deepEqual(
      { etat: corps.etat, base: corps.base, stockage: corps.stockage },
      { etat: "ok", base: "ok", stockage: "ok" },
    );
    assert.equal(typeof corps.version, "string");
    // Le moteur du second lecteur est dit, sans peser sur l'état.
    if (!process.env["OCR_URL"]) assert.equal((corps as { ocr?: string }).ocr, "absent");
    // Le témoin est effacé : la sonde ne sème pas de fichiers.
    assert.deepEqual(await readdir(racineEssai), []);
  });

  /*
   * Audit du 9 décembre 2026 (INF-05) : le témoin portait le seul numéro de
   * processus. Deux sondes croisées s'effaçaient l'une l'autre, et l'une
   * concluait « stockage hs » — 54 réponses 503 sur 1 190 avec deux sondes.
   * Un moniteur externe et la sonde du déploiement se croisent : chaque fausse
   * alerte use la confiance dans les vraies.
   */
  it("des sondes simultanées disent toutes ok", async () => {
    const reponses = await Promise.all(
      Array.from({ length: 40 }, () => fetch(`${base}/sante/profonde`)),
    );
    const etats = await Promise.all(
      reponses.map(
        async (r) => `${r.status} ${((await r.json()) as { stockage: string }).stockage}`,
      ),
    );
    assert.deepEqual(new Set(etats), new Set(["200 ok"]));
    assert.deepEqual(await readdir(racineEssai), []);
  });

  it("reste gratuite : aucune identité n'est exigée", async () => {
    const r = await fetch(`${base}/sante/profonde`, { headers: { "X-Malica-Client": "web/x" } });
    assert.equal(r.status, 200);
  });

  /*
   * Audit du 9 décembre 2026 (INF-03) : rien ne disait qu'une sauvegarde
   * manquait. La surveillance externe interroge `/sante/sauvegarde` ; le
   * conteneur de sauvegarde inscrit chaque réussite par
   * `observabilite.sauvegarde_faite()`.
   */
  describe("la sonde des sauvegardes", { skip: !ADMIN_CONFIGURE }, () => {
    let admin: pg.Pool;
    let avant: { id: string; faite_le: Date }[] = [];

    const sonder = async () => {
      const r = await fetch(`${base}/sante/sauvegarde`);
      return { statut: r.status, corps: (await r.json()) as Record<string, unknown> };
    };

    before(async () => {
      admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
      avant = (await admin.query("select id, faite_le from observabilite.sauvegardes")).rows;
      await admin.query("delete from observabilite.sauvegardes");
    });

    after(async () => {
      await admin.query("delete from observabilite.sauvegardes");
      for (const l of avant) {
        await admin.query("insert into observabilite.sauvegardes (id, faite_le) values ($1, $2)", [
          l.id,
          l.faite_le,
        ]);
      }
      await admin.end();
    });

    it("dit « en_retard » quand aucune sauvegarde n'a jamais réussi", async () => {
      assert.deepEqual(await sonder(), { statut: 503, corps: { etat: "en_retard" } });
    });

    it("dit ok après une sauvegarde, et ne révèle rien d'autre", async () => {
      await admin.query("select observabilite.sauvegarde_faite()");
      assert.deepEqual(await sonder(), { statut: 200, corps: { etat: "ok" } });
    });

    it("redit « en_retard » quand la dernière dépasse l'âge admis en base", async () => {
      await admin.query(
        `update observabilite.sauvegardes
            set faite_le = now() - (observabilite.reglage_sauvegarde_en_vigueur()).age_max
                         - interval '1 minute'`,
      );
      assert.deepEqual(await sonder(), { statut: 503, corps: { etat: "en_retard" } });
    });

    it("l'API ne lit pas les sauvegardes, elle demande seulement si elles sont à l'heure", async () => {
      const api = new pg.Pool({ connectionString: process.env["DATABASE_URL"] });
      try {
        await assert.rejects(
          api.query("select * from observabilite.sauvegardes"),
          /permission denied/,
        );
        await assert.rejects(
          api.query("select observabilite.sauvegarde_faite()"),
          /permission denied/,
        );
      } finally {
        await api.end();
      }
    });
  });
});
