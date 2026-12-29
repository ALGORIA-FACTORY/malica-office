/**
 * La fin de l'année payée se dit à l'avance, et le titulaire choisit de repartir pour un an.
 *
 * Deux avis, aux jours réglés dans `notif.preavis` ; la fenêtre du premier manquée, le second seul. Le
 * choix ne débite rien : au terme, la demande porte sur l'année au lieu du mois. Sans choix, le mois.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-fin-de-l-annee-se-dit-et-se-choisit.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { facturation } from "../depots/facturation.ts";

import { ADMIN, auJourDeLaPlateforme, pool } from "./decor-d-avance.ts";
import { due, passerLe, plus } from "./decor-des-avantages.ts";
import { aBlanc, enTour, refuser } from "./decor-des-silences.ts";
import {
  decor,
  ouvrirLePerimetrePme,
  passerEtPayer,
  souscrireLAnnee,
  type Decor,
} from "./decor-de-facture.ts";

async function uneAnnee(db: pg.PoolClient) {
  const d = await decor(db, "solo");
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, d.jour);
  await souscrireLAnnee(db, d);
  await db.query("reset role");
  const { rows } = await db.query<{ terme: string }>(
    "select max(au_exclu)::text as terme from facturation.periodes_payees where licence_id = $1 and annuelle",
    [d.licence],
  );
  return { d, terme: rows[0]!.terme };
}

const prevenir = async (db: pg.PoolClient, terme: string, jours: number) => {
  const jour = await plus(db, terme, `-${jours} days`);
  await auJourDeLaPlateforme(db, jour, () => db.query("select notif.prevenir_les_abonnements()"));
};

const lesAvis = async (db: pg.PoolClient, d: Decor) => {
  await db.query("reset role");
  const { rows } = await db.query<{ code: string; canal: string; corps: string | null }>(
    `select code, canal, donnees ->> 'corps' as corps from notif.envois
      where destinataire = $1 and code like 'abonnement.terme%' order by cree_le, id`,
    [d.titulaire],
  );
  return rows;
};

const codes = (l: { code: string; canal: string }[]) => l.map((x) => `${x.code} ${x.canal}`).sort();

/** Le mois et l'année TTC, lus dans la grille et la fiscalité du terme. */
const prix = async (db: pg.PoolClient, terme: string) => {
  const { rows } = await db.query<{ mois: string; annee: string }>(
    `select (o.prix_mensuel_ht + round(o.prix_mensuel_ht * f.taux, 3) + f.timbre)::text as mois,
            (a.ht + round(a.ht * f.taux, 3) + f.timbre)::text as annee
       from ref.offre_a('solo', $1::date) o
       cross join facturation.fiscalite_en_vigueur($1::date) f
       cross join lateral (select o.prix_mensuel_ht
         * (12 - (public.abonnement_reglage() ->> 'annuel_mois_offerts')::integer) as ht) a`,
    [terme],
  );
  return rows[0]!;
};

const choisir = (db: pg.PoolClient, d: Decor, terme: string, oui: boolean) =>
  plus(db, terme, "-5 days").then((jour) =>
    auJourDeLaPlateforme(db, jour, () =>
      enTour(db, d.titulaire, () => facturation.repartirPourUnAn(db, oui, d.tenant)),
    ),
  );

describe("la fin de l'année se dit et se choisit", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("un avis à trente jours, un rappel à sept, chacun une fois, avec les deux prix", async () => {
    await aBlanc(async (db) => {
      const { d, terme } = await uneAnnee(db);
      await prevenir(db, terme, 31);
      assert.deepEqual(await lesAvis(db, d), [], "rien avant le préavis");
      for (const n of [30, 29, 8, 7, 6, 1]) await prevenir(db, terme, n);
      const avis = await lesAvis(db, d);
      assert.deepEqual(codes(avis), [
        "abonnement.terme app",
        "abonnement.terme email",
        "abonnement.terme.rappel app",
        "abonnement.terme.rappel email",
      ]);
      const p = await prix(db, terme);
      const corps = avis.find((a) => a.canal === "app")!.corps!;
      const dernier = (await plus(db, terme, "-1 days")).split("-").reverse().join("/");
      for (const mot of ["Solo", dernier, Number(p.mois).toFixed(3), Number(p.annee).toFixed(3)])
        assert.ok(corps.includes(mot), `« ${mot} » dans « ${corps} »`);
    });
  });

  it("le premier avis manqué, le rappel part seul", async () => {
    await aBlanc(async (db) => {
      const { d, terme } = await uneAnnee(db);
      await prevenir(db, terme, 4);
      assert.deepEqual(codes(await lesAvis(db, d)), [
        "abonnement.terme.rappel app",
        "abonnement.terme.rappel email",
      ]);
    });
  });

  it("une résiliation programmée tait l'avis et ferme le choix", async () => {
    await aBlanc(async (db) => {
      const { d, terme } = await uneAnnee(db);
      await enTour(db, d.titulaire, () =>
        db.query("select public.abonnement_resilier($1)", [d.tenant]),
      );
      await prevenir(db, terme, 30);
      assert.deepEqual(await lesAvis(db, d), []);
      await refuser(
        db,
        d.titulaire,
        "select public.annuel_repartir($1, true) as r",
        [d.tenant],
        /refus\.annuel\.resiliation_programmee/,
      );
    });
  });

  it("sans préavis réglé en base, l'échec se nomme", async () => {
    await aBlanc(async (db) => {
      await db.query("delete from notif.preavis where code = 'abonnement.terme'");
      await assert.rejects(
        db.query("select notif.preavis_exige('abonnement.terme')"),
        /refus\.referentiel\.manquant/,
      );
    });
  });

  it("repartir pour un an : rien n'est dû avant le terme, puis l'année se demande", async () => {
    await aBlanc(async (db) => {
      const { d, terme } = await uneAnnee(db);
      assert.deepEqual(await choisir(db, d, terme, true), { choisi: true, le: terme });
      assert.equal(await due(db, d.licence), null, "aucun débit, aucune demande");
      await prevenir(db, terme, 5);
      assert.deepEqual(await lesAvis(db, d), [], "le choix est fait : rien à redire");
      await passerLe(db, terme);
      const demande = await due(db, d.licence);
      assert.equal(demande?.du, terme);
      assert.equal(Number(demande?.ttc), Number((await prix(db, terme)).annee));
    });
  });

  it("le choix annulé avant le terme, le mois se demande", async () => {
    await aBlanc(async (db) => {
      const { d, terme } = await uneAnnee(db);
      await choisir(db, d, terme, true);
      assert.deepEqual(await choisir(db, d, terme, false), { choisi: false, le: terme });
      await passerLe(db, terme);
      assert.equal(
        Number((await due(db, d.licence))?.ttc),
        Number((await prix(db, terme)).mois),
        "retour au mois",
      );
    });
  });

  it("un autre que le propriétaire principal ne lit pas cette fin, et ne choisit pas", async () => {
    await aBlanc(async (db) => {
      const { d } = await uneAnnee(db);
      assert.equal(
        await enTour(db, d.operateur, () => facturation.monTermeAnnuel(db, d.tenant)),
        null,
      );
      await refuser(
        db,
        d.operateur,
        "select public.annuel_repartir($1, true) as r",
        [d.tenant],
        /refus\.reserve\.proprietaire_principal/,
      );
    });
  });
});
