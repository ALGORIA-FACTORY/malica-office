/**
 * Une notification de paiement rejetée se compte et s'alerte (lot S1b, audit des silences S25, R8).
 *
 * Avant : clé absente (503), signature invalide ou horodatage hors fenêtre (401), corps illisible (400)
 * ne laissaient qu'un `console.error` (ou rien) : une clé tournée par erreur côté Flouci ou une horloge
 * dérivée rejetait TOUS les paiements sans alerte. Après : chaque rejet est compté par raison et par
 * heure (`facturation.notification_rejet_noter`) ; au-delà d'un seuil daté en table, sur une fenêtre
 * datée en table, la tour liste une ligne par raison (famille « notification_paiement_rejetee »).
 * La porte est hors de Malica (la clé ou l'horloge se corrigent chez l'exploitant) : pas de porte.
 *
 * INCERTAIN : le comportement exact de relance de Flouci (nouvelle signature à chaque essai ?) : à
 * vérifier dans sa documentation datée avant de durcir le seuil.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { creerLeRecepteur } from "../paiement/recevoir-notification.ts";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne } from "./decor-de-facture.ts";

const laTour = (db: pg.PoolClient, operateur: string) =>
  enPersonne(
    db,
    operateur,
    async () =>
      (
        await db.query<{
          famille: string;
          cle_du_refus: string;
          porte: string | null;
          detail: string;
        }>(
          `select famille, cle_du_refus, porte from plateforme.a_traiter()
            where famille = 'notification_paiement_rejetee'`,
        )
      ).rows,
  );

const seuil = async (db: pg.PoolClient) =>
  Number(
    (
      await db.query<{ v: string }>(
        `select value_num::text as v from ref.socle_params
          where code = 'paiement.rejets_notification_seuil'
            and valid_from <= current_date and (valid_to is null or valid_to >= current_date)
          order by valid_from desc limit 1`,
      )
    ).rows[0]!.v,
  );

describe("des notifications de paiement rejetées", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("sous le seuil : rien à traiter ; au seuil : une ligne par raison, sans porte", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const n = await seuil(db);
      assert.ok(n >= 2, "le seuil est un paramètre daté, pas un 1 en dur");
      for (let i = 0; i < n - 1; i++) {
        await db.query("select facturation.notification_rejet_noter('signature_invalide')");
      }
      assert.equal((await laTour(db, d.operateur)).length, 0, "sous le seuil, pas d'alerte");
      await db.query("select facturation.notification_rejet_noter('signature_invalide')");
      await db.query("select facturation.notification_rejet_noter('corps_illisible')");
      const tour = await laTour(db, d.operateur);
      assert.equal(tour.length, 1, "une raison au seuil, l'autre dessous");
      assert.equal(tour[0]!.cle_du_refus, "refus.paiement.notifications_rejetees");
      assert.equal(tour[0]!.porte, null, "la porte est chez l'exploitant (clé, horloge)");
    });
  });

  it("le serveur compte un rejet sous son propre rôle, et n'atteint la table que par là", async () => {
    const serveur = new pg.Client({ connectionString: process.env["DATABASE_URL"] });
    await serveur.connect();
    try {
      await serveur.query("begin");
      await serveur.query("select facturation.notification_rejet_noter('signature_invalide')");
      await assert.rejects(
        serveur.query("select 1 from facturation.notifications_rejetees"),
        /permission denied for table/,
      );
    } finally {
      await serveur.query("rollback");
      await serveur.end();
    }
  });

  it("une raison inconnue est refusée : le compteur ne s'ouvre pas à n'importe quoi", async () => {
    await aBlanc(async (db) => {
      await db.query("savepoint s");
      await assert.rejects(db.query("select facturation.notification_rejet_noter('autre')"));
      await db.query("rollback to savepoint s");
    });
  });

  it("le récepteur note chaque rejet avec sa raison (503, 401, 400) et répond comme avant", async () => {
    const notes: string[] = [];
    const recepteur = creerLeRecepteur({ noter: async (raison) => void notes.push(raison) });
    const reponse = () => {
      const r = {
        code: 0,
        status(c: number) {
          r.code = c;
          return r;
        },
        end() {
          return r;
        },
      };
      return r;
    };
    const requete = (corps: Buffer, signature?: string) =>
      ({ body: corps, get: () => signature }) as never;

    const avant = process.env["FLOUCI_CLE_PRIVEE"];
    try {
      delete process.env["FLOUCI_CLE_PRIVEE"];
      const r1 = reponse();
      await recepteur(requete(Buffer.from("{}")), r1 as never);
      assert.equal(r1.code, 503);

      process.env["FLOUCI_CLE_PRIVEE"] = "cle-d-essai";
      const r2 = reponse();
      await recepteur(requete(Buffer.from("{}"), "t=1,v1=" + "0".repeat(64)), r2 as never);
      assert.equal(r2.code, 401);

      const corps = Buffer.from("pas du json");
      const t = String(Math.floor(Date.now() / 1000));
      const v1 = createHmac("sha256", "cle-d-essai").update(`${t}.`).update(corps).digest("hex");
      const r3 = reponse();
      await recepteur(requete(corps, `t=${t},v1=${v1}`), r3 as never);
      assert.equal(r3.code, 400);
    } finally {
      if (avant === undefined) delete process.env["FLOUCI_CLE_PRIVEE"];
      else process.env["FLOUCI_CLE_PRIVEE"] = avant;
    }
    assert.deepEqual(notes, ["cle_absente", "signature_invalide", "corps_illisible"]);
  });
});
