/**
 * L'arrivée se souvient du compte (UX-06 / ONB-30).
 *
 * Le fait « la présentation a été vue » est un réglage du COMPTE, côté serveur :
 * il ne se rejoue ni à la reconnexion ni sur un autre appareil. Il ne s'écrit
 * que par sa porte, pour soi seul, et une seule fois (la date du premier
 * passage est gardée).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { fermerLePool, sousIdentite } from "./db.ts";
import { executerRpc } from "./rpc.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && ADMIN);

describe("l'arrivée se souvient du compte", { skip: !BASE_CONFIGUREE }, () => {
  const admin = new pg.Pool({ connectionString: ADMIN, max: 2 });
  const amel = randomUUID();
  const bilel = randomUUID();

  const rpc = (qui: string, methode: string, ...args: unknown[]) =>
    sousIdentite(qui, (db) => executerRpc(db, { depot: "identite", methode, args }));
  const profil = async (qui: string) =>
    (await rpc(qui, "monProfil")) as { arrivee_vue: boolean } | null;

  before(async () => {
    await personnesDEssai(admin, amel, bilel);
  });

  after(async () => {
    await admin.end();
    await fermerLePool();
  });

  it("jamais vue tant que la personne ne l'a pas écartée, profil ou non", async () => {
    assert.equal(await profil(amel), null);
    await rpc(amel, "ecrireMonProfil", "Amel", null);
    assert.equal((await profil(amel))?.arrivee_vue, false);
  });

  it("vue sur le compte : relue partout, et rendue avec le nom", async () => {
    assert.equal(await rpc(amel, "marquerMonArriveeVue"), true);
    assert.equal((await profil(amel))?.arrivee_vue, true);
    const avecLeNom = (await rpc(amel, "ecrireMonProfil", "Amel", "Ben Salah")) as {
      arrivee_vue: boolean;
    };
    assert.equal(avecLeNom.arrivee_vue, true);
  });

  it("une seule fois : un second passage garde la date du premier", async () => {
    const lire = async () =>
      (
        await admin.query<{ arrivee_vue_le: Date }>(
          `select arrivee_vue_le from identity.profiles where user_id = $1`,
          [amel],
        )
      ).rows[0]?.arrivee_vue_le;
    const premiere = await lire();
    assert.ok(premiere);
    assert.equal(await rpc(amel, "marquerMonArriveeVue"), true);
    assert.deepEqual(await lire(), premiere);
  });

  it("pour soi seul, même sans profil : Bilel ne la voit pas vue", async () => {
    assert.equal(await profil(bilel), null);
    assert.equal(await rpc(bilel, "marquerMonArriveeVue"), true);
    assert.equal((await profil(bilel))?.arrivee_vue, true);
    assert.equal((await profil(amel))?.arrivee_vue, true);
  });

  it("une personne non identifiée est refusée", async () => {
    const client = await admin.connect();
    try {
      await client.query("begin");
      await client.query("set local role authenticated");
      await assert.rejects(client.query(`select public.mon_arrivee_marquer_vue()`), /refus\./);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});
