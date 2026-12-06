/**
 * Une facture de Malica entre à la lecture de la société qui la paie, une fois
 * (migration 20261231660100).
 *
 * Pour la société abonnée, la facture d'abonnement est une charge. « Vos factures » l'envoie
 * par le chemin ordinaire d'une pièce importée (`capture.enregistrer`, la clé d'idempotence) ;
 * `public.mes_factures()` dit où elle entre (la société facturée), sous quelle clé, et la pièce
 * déjà née de cette clé. La même facture envoyée deux fois ne fait qu'une pièce ; une personne
 * qui n'est pas le titulaire ne lit rien.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-facture-de-malica-entre-a-la-lecture.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

// Le registre d'abord : `capture.ts` et `rpc.ts` se citent l'un l'autre.
import "../rpc.ts";
import { capture } from "../depots/capture.ts";
import { facturation } from "../depots/facturation.ts";
import { personnesDEssai } from "../personne-d-essai.ts";
import { ADMIN, aBlanc, enPersonne, pool } from "./decor-d-avance.ts";
import { uneFactureEmise } from "./decor-d-un-avoir.ts";

type Ligne = Record<string, unknown>;

/** « Vos factures », lue par `qui`, puis retour au propriétaire de la base. */
async function mesFactures(db: pg.PoolClient, qui: string): Promise<Ligne[]> {
  await enPersonne(db, qui);
  try {
    return (await facturation.mesFactures(db)) as Ligne[];
  } finally {
    await db.query("reset role");
  }
}

/** Le geste « Envoyer à la lecture » : la pièce importée, sous la clé que la base a donnée. */
async function envoyer(db: pg.PoolClient, qui: string, ligne: Ligne): Promise<string> {
  await enPersonne(db, qui);
  try {
    const { id } = await capture.enregistrer(db, {
      tenantId: String(ligne["societe_id"]),
      source: "pdf",
      vis: "personnel",
      idempotencyKey: String(ligne["cle_de_lecture"]),
      contentType: "application/pdf",
      documentKind: null,
    });
    return id;
  } finally {
    await db.query("reset role");
  }
}

describe("une facture de Malica entre à la lecture", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("dit la société facturée, sa clé et son titre ; pas encore de pièce", async () => {
    await aBlanc(async (db) => {
      const { pme, facture } = await uneFactureEmise(db);
      const ligne = (await mesFactures(db, pme.titulaire)).find(
        (f) => f["facture_id"] === facture.id,
      );
      assert.ok(ligne, "la facture est dans « Vos factures »");
      assert.equal(ligne["societe_id"], pme.tenant);
      assert.equal(typeof ligne["cle_de_lecture"], "string");
      assert.ok(String(ligne["cle_de_lecture"]).includes(facture.id), "une clé par facture");
      assert.equal(ligne["piece_id"], null);
      // Le titre de sa carte : l'offre facturée, et la première ligne figée de la facture.
      assert.equal(typeof ligne["offre_code"], "string");
      assert.equal(ligne["objet"], facture.libelle.split(" | ")[0]);
    });
  });

  it("envoyée deux fois, elle ne fait qu'une pièce, que « Vos factures » retrouve", async () => {
    await aBlanc(async (db) => {
      const { pme, facture } = await uneFactureEmise(db);
      const avant = (await mesFactures(db, pme.titulaire)).find(
        (f) => f["facture_id"] === facture.id,
      )!;
      const premiere = await envoyer(db, pme.titulaire, avant);
      const seconde = await envoyer(db, pme.titulaire, avant);
      assert.equal(seconde, premiere, "même clé, même pièce");

      const { rows } = await db.query<{ n: string; tenant_id: string; vis: string }>(
        `select count(*) over () as n, tenant_id, vis::text
           from capture.pieces where idempotency_key = $1`,
        [avant["cle_de_lecture"]],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.tenant_id, pme.tenant, "la pièce entre dans la société facturée");
      // Comme toute pièce importée : chez son auteur, jusqu'à ce qu'il choisisse sa destination.
      assert.equal(rows[0]!.vis, "personnel");

      const apres = (await mesFactures(db, pme.titulaire)).find(
        (f) => f["facture_id"] === facture.id,
      )!;
      assert.equal(apres["piece_id"], premiere, "« Envoyée » vient de la base");
    });
  });

  it("une personne qui n'est pas le titulaire ne lit ni la facture ni sa pièce", async () => {
    await aBlanc(async (db) => {
      const { facture } = await uneFactureEmise(db);
      const autre = randomUUID();
      await personnesDEssai(db, autre);
      const lues = await mesFactures(db, autre);
      assert.equal(
        lues.some((f) => f["facture_id"] === facture.id),
        false,
      );
    });
  });
});
