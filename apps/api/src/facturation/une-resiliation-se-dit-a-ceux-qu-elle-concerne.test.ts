/**
 * Une résiliation demandée, annulée ou appliquée se dit, une fois, dans l'acte même.
 *
 * Au titulaire, dans l'application et par courriel, même quand le geste est le sien ; aux experts de la
 * comptabilité sous mandat, dans l'application seulement.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-resiliation-se-dit-a-ceux-qu-elle-concerne.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, auJourDeLaPlateforme, passer, pool } from "./decor-d-avance.ts";
import { plus } from "./decor-des-avantages.ts";
import { aBlanc, enTour, porte } from "./decor-des-silences.ts";
import {
  decor,
  ouvrirLePerimetrePme,
  passerEtPayer,
  uneComptabilite,
  type Decor,
} from "./decor-de-facture.ts";

const lesAvis = async (db: pg.PoolClient, qui: string) => {
  await db.query("reset role");
  const { rows } = await db.query<{ code: string; canal: string; corps: string | null }>(
    `select code, canal, donnees ->> 'corps' as corps from notif.envois
      where destinataire = $1 and code like 'abonnement.resili%' order by cree_le, id`,
    [qui],
  );
  return rows;
};
const codes = async (db: pg.PoolClient, qui: string) =>
  (await lesAvis(db, qui)).map((a) => `${a.code} ${a.canal}`).sort();

const resilier = (db: pg.PoolClient, d: Decor) =>
  porte<{ effet_le: string }>(db, d.titulaire, "select public.abonnement_resilier($1) as r", [
    d.tenant,
  ]);

const enClair = (jour: string) => jour.split("-").reverse().join("/");

async function uneSocietePayee(db: pg.PoolClient) {
  const d = await decor(db, "solo");
  const c = await uneComptabilite(db, d);
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, d.jour);
  return { d, expert: c.expert };
}

describe("une résiliation se dit à ceux qu'elle concerne", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("demandée : la date d'effet, le dernier jour, aucun remboursement ; redemander ne redit rien", async () => {
    await aBlanc(async (db) => {
      const { d, expert } = await uneSocietePayee(db);
      const { effet_le: effet } = await resilier(db, d);
      await resilier(db, d);
      const avis = await lesAvis(db, d.titulaire);
      assert.deepEqual(await codes(db, d.titulaire), [
        "abonnement.resiliation_programmee app",
        "abonnement.resiliation_programmee email",
      ]);
      const corps = avis.find((a) => a.canal === "app")!.corps!;
      for (const mot of [enClair(effet), enClair(await plus(db, effet, "-1 days")), "remboursé"])
        assert.ok(corps.includes(mot), `« ${mot} » dans « ${corps} »`);
      assert.deepEqual(await codes(db, expert), ["abonnement.resiliation_programmee.cabinet app"]);
    });
  });

  it("annulée : l'abonnement continue, avec la prochaine échéance", async () => {
    await aBlanc(async (db) => {
      const { d, expert } = await uneSocietePayee(db);
      const { effet_le: effet } = await resilier(db, d);
      await enTour(db, d.titulaire, () =>
        db.query("select public.abonnement_resiliation_annuler($1)", [d.tenant]),
      );
      const annulee = (await lesAvis(db, d.titulaire)).filter((a) => a.code.endsWith("annulee"));
      assert.deepEqual(annulee.map((a) => a.canal).sort(), ["app", "email"]);
      assert.ok(annulee.find((a) => a.canal === "app")!.corps!.includes(enClair(effet)));
      assert.ok((await codes(db, expert)).includes("abonnement.resiliation_annulee.cabinet app"));
    });
  });

  it("appliquée au terme par le passage du jour : fermé depuis, avec le solde à rendre", async () => {
    await aBlanc(async (db) => {
      const { d, expert } = await uneSocietePayee(db);
      const { effet_le: effet } = await resilier(db, d);
      await auJourDeLaPlateforme(db, effet, async () => {
        await passer(db, effet);
        await passer(db, effet);
      });
      const appliquee = (await lesAvis(db, d.titulaire)).filter(
        (a) => a.code === "abonnement.resilie",
      );
      assert.deepEqual(appliquee.map((a) => a.canal).sort(), ["app", "email"]);
      const corps = appliquee.find((a) => a.canal === "app")!.corps!;
      assert.ok(corps.includes(enClair(effet)) && corps.includes("0.000 TND"), corps);
      assert.ok((await codes(db, expert)).includes("abonnement.resilie.cabinet app"));
    });
  });

  it("immédiate, sans rien de payé : un seul avis, celui de la fin", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await resilier(db, d);
      assert.deepEqual(await codes(db, d.titulaire), [
        "abonnement.resilie app",
        "abonnement.resilie email",
      ]);
    });
  });
});
