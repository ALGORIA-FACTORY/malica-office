/**
 * Donner depuis la tour un package du… au…, ou l'essai d'une offre (26 décembre 2026).
 *
 * ================================================= LA RÈGLE
 *
 * Payer reste la règle. Un package donné a ses dates exactes :
 *   - ce qui est payé dans ces dates ne change pas, le temps d'avant et d'après reste à payer ;
 *   - il donne les lectures, les places et les sociétés comprises dans son offre ;
 *   - ce qui a été pris au-delà de l'offre du client ne se facture ni pendant, ni après ;
 *   - à son terme, ce qui dépasse est en pause, rien n'est effacé, et reprend dès que l'offre du
 *     client le comprend.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-package-donne-a-ses-dates-et-ses-places.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";

import { ADMIN, auJourDeLaPlateforme, demander, payer, pool, prix } from "./decor-d-avance.ts";
import {
  accorder,
  droits,
  due,
  enPlus,
  etatPaye,
  offrir,
  ouvertLe,
  passerLe,
  plus,
  unePmeAJour,
} from "./decor-des-avantages.ts";
import { payerLesDus } from "./decor-de-facture.ts";
import {
  aBlanc,
  compter,
  enTour,
  jourDe,
  porte,
  refuser,
  unePmeFermeePourImpaye,
} from "./decor-des-silences.ts";

type Valeurs = Record<string, unknown>;

const donner = (
  db: pg.PoolClient,
  qui: string,
  licence: string,
  valeurs: Valeurs,
  geste = "package",
) => offrir(db, qui, licence, valeurs, geste);

const refusDe = async (
  db: pg.PoolClient,
  qui: string,
  licence: string,
  valeurs: Valeurs,
  geste = "package",
) => (await accorder(db, qui, [licence], geste, valeurs))[0]!.refus;

/** Une personne entre dans la société, comme une invitation acceptée la fait entrer. */
async function entrer(db: pg.PoolClient, tenant: string, qui: string = randomUUID()) {
  await personnesDEssai(db, qui);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
    [tenant, qui],
  );
  return qui;
}

const OUVRIR_UNE_SOCIETE = `select public.create_organization('pme', 'Seconde société', 'mandate',
  null, (select o.jurisdiction from identity.organizations o where o.id = $1)) as r`;

const places = async (db: pg.PoolClient, licence: string) =>
  (
    await db.query<Record<string, number>>(
      "select organisations, sieges_occupes, organisations_payees, sieges_payes from facturation.places_v where licence_id = $1",
      [licence],
    )
  ).rows[0]!;

const enAttente = (db: pg.PoolClient, licence: string) =>
  compter(db, "select sieges_en_attente as n from facturation.places_v where licence_id = $1", [
    licence,
  ]);

/** Cette personne peut-elle écrire dans ce dossier ? */
const ecrit = async (db: pg.PoolClient, qui: string, tenant: string) =>
  (
    await enTour(db, qui, () =>
      db.query<{ a: boolean; p: string | null }>(
        "select app.licence_active($1) as a, public.ma_pause($1) as p",
        [tenant],
      ),
    )
  ).rows[0]!;

const tout = async (db: pg.PoolClient) => {
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
};

describe("un package donné par la tour", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("par-dessus une période payée : rien de payé ne bouge, les dates sont exactes, payer reprend après", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, fin } = await unePmeAJour(db, "basic");
      const avant = await etatPaye(db, pme.licence);
      const propre = await droits(db, pme);
      const au = await plus(db, jour, "3 months");
      const e = await donner(db, s.operateur, pme.licence, {
        offre: "premium",
        du: jour,
        jusqu_au: au,
      });
      const terme = await plus(db, au, "1 day");
      assert.deepEqual(
        [e.du, e.au, e.couvert_par, e.couvert_au, e.a_payer_le],
        [jour, au, "paye", await plus(db, fin, "-1 day"), terme],
      );
      assert.equal(await droits(db, pme), e.lectures);
      await passerLe(db, fin);
      assert.equal(await due(db, pme.licence), null, "l'échéance tombe dans le package");
      assert.equal(await etatPaye(db, pme.licence), avant);
      await passerLe(db, au);
      assert.equal(await due(db, pme.licence), null);
      await passerLe(db, terme);
      const d = await due(db, pme.licence);
      assert.deepEqual([d?.du, d?.offre], [terme, "basic"]);
      assert.equal(await auJourDeLaPlateforme(db, terme, () => droits(db, pme)), propre);
    });
  });

  it("plus court que la période payée : l'échéance du client ne bouge pas", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, fin } = await unePmeAJour(db);
      const au = await plus(db, jour, "6 days");
      const e = await donner(db, s.operateur, pme.licence, {
        offre: "premium",
        du: jour,
        jusqu_au: au,
      });
      assert.equal(e.a_payer_le, fin);
      await passerLe(db, fin);
      assert.equal((await due(db, pme.licence))?.du, fin);
    });
  });

  it("plus tard : le temps d'avant reste à payer, et la demande due reste due", async () => {
    await aBlanc(async (db) => {
      const { s, pme, fin } = await unePmeAJour(db);
      const du = await plus(db, fin, "2 months");
      const au = await plus(db, du, "29 days");
      const e = await donner(db, s.operateur, pme.licence, { offre: "team", du, jusqu_au: au });
      assert.equal(e.a_payer_le, await plus(db, au, "1 day"));
      await passerLe(db, fin);
      assert.equal((await due(db, pme.licence))?.du, fin, "avant le package, payer reste la règle");
      // Le package commence : le dossier ne reste pas fermé pour une période jamais payée.
      await passerLe(db, du);
      assert.equal(await due(db, pme.licence), null);
      assert.equal(await ouvertLe(db, pme.tenant, du), true);
      await passerLe(db, e.a_payer_le);
      assert.equal((await due(db, pme.licence))?.du, e.a_payer_le);
    });
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const du = await jourDe(db, 10);
      const e = await donner(db, f.s.operateur, f.pme.licence, {
        offre: "premium",
        du,
        jusqu_au: await jourDe(db, 40),
      });
      assert.equal(e.retiree, null, "la somme due avant le package reste due");
      assert.equal(Number((await due(db, f.pme.licence))?.ttc), Number(f.ttc));
      const mois = await donner(db, f.s.operateur, f.pme.licence, { mois: 1, du }, "offrir");
      assert.equal(mois.du, await jourDe(db, 41), "les mois gratuits suivent ce qui est donné");
    });
  });

  it("payer pendant le package : ses dates restent, ses jours recouverts suivent, une seule fois", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const jour = await jourDe(db);
      const au = await plus(db, jour, "2 months");
      const terme = await plus(db, au, "1 day");
      await donner(db, f.s.operateur, f.pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      const jours = async () =>
        compter(
          db,
          `select coalesce(sum(fin - du), 0) as n from facturation.periodes_offertes_v
            where licence_id = $1 and nature = 'duree'`,
          [f.pme.licence],
        );
      const m1 = await demander(db, f.pme, "team");
      await payer(db, f.pme, m1.paiement!.paiement_id);
      const paye = await plus(db, jour, "1 month");
      const { rows } = await db.query<{ n: number }>("select $1::date - $2::date as n", [
        paye,
        jour,
      ]);
      assert.equal(await jours(), rows[0]!.n, "le mois payé rend ses jours offerts");
      assert.equal(
        await compter(
          db,
          `select count(*) as n from facturation.periodes_offertes_v
            where licence_id = $1 and nature = 'package' and du = $2 and fin = $3`,
          [f.pme.licence, jour, terme],
        ),
        1,
      );
      // Une montée le même jour remplace la période : rien ne se compte deux fois.
      const m2 = await demander(db, f.pme, "premium");
      if (m2.paiement) await payer(db, f.pme, m2.paiement.paiement_id);
      assert.equal(await jours(), rows[0]!.n);
      const reprise = await plus(db, terme, `${rows[0]!.n} days`);
      await passerLe(db, await plus(db, reprise, "-1 day"));
      assert.equal(await due(db, f.pme.licence), null);
      await passerLe(db, reprise);
      assert.equal((await due(db, f.pme.licence))?.du, reprise);
    });
  });

  it("ses places : gratuites pendant, en pause après, jamais facturées, reprises par une offre qui les comprend", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, fin } = await unePmeAJour(db);
      await assert.rejects(async () => {
        await db.query("savepoint s");
        await entrer(db, pme.tenant);
      }, /refus\.place\.offre_pleine/);
      await db.query("rollback to s");
      const au = await plus(db, jour, "3 months");
      const terme = await plus(db, au, "1 day");
      await donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      const gens: string[] = [];
      for (let i = 0; i < 4; i++) gens.push(await entrer(db, pme.tenant));
      await tout(db);
      assert.deepEqual(await places(db, pme.licence), {
        organisations: 1,
        sieges_occupes: 4,
        organisations_payees: 1,
        sieges_payes: 0,
      });
      await db.query("savepoint p");
      await assert.rejects(entrer(db, pme.tenant), /refus\.place\.offre_pleine/);
      await db.query("rollback to p");
      assert.equal(await due(db, pme.licence), null, "aucune place ne se facture");
      assert.deepEqual(await ecrit(db, gens[0]!, pme.tenant), { a: true, p: null });
      await passerLe(db, fin);
      assert.equal(await due(db, pme.licence), null);

      await passerLe(db, terme);
      assert.equal(Number((await due(db, pme.licence))?.ttc) > 0, true);
      const m = await db.query<{ ht: string }>(
        `select m.devis ->> 'ht' as ht from facturation.demande_due_ouverte($1) d
           join facturation.montees_demandees m on m.id = d.demande_id`,
        [pme.licence],
      );
      assert.equal(Number(m.rows[0]!.ht), await prix(db, "solo", terme), "son offre, rien de plus");
      await auJourDeLaPlateforme(db, terme, async () => {
        assert.deepEqual(await ecrit(db, gens[0]!, pme.tenant), { a: false, p: "place" });
        assert.deepEqual(await ecrit(db, pme.titulaire, pme.tenant), { a: true, p: null });
        assert.equal((await places(db, pme.licence))["sieges_occupes"], 0);
        assert.equal(
          await compter(db, "select count(*) as n from identity.memberships where tenant_id = $1", [
            pme.tenant,
          ]),
          5,
          "personne n'est effacé",
        );
        // Team comprend deux places : les deux premières reprennent, au prix de l'offre seule.
        const montee = await demander(db, pme, "team");
        await payer(db, pme, montee.paiement!.paiement_id);
        await tout(db);
        const etats = [];
        for (const g of gens) etats.push((await ecrit(db, g, pme.tenant)).p);
        assert.deepEqual(etats.filter((p) => p === null).length, 2);
        assert.equal((await places(db, pme.licence))["sieges_payes"], 2);
        const { rows } = await db.query<{ p: string }>(
          "select prix_cycle_ht::text as p from facturation.periodes_payees where licence_id = $1 order by du desc, cree_le desc limit 1",
          [pme.licence],
        );
        assert.equal(Number(rows[0]!.p), await prix(db, "team", terme));
        assert.equal(await due(db, pme.licence), null, "les places reprises ne relancent rien");
        // Une place se libère : la suivante reprend d'elle-même.
        const repris = gens[etats.indexOf(null)]!;
        await db.query("delete from identity.memberships where user_id = $1", [repris]);
        assert.equal((await places(db, pme.licence))["sieges_payes"], 2);
      });
    });
  });

  it("un package plus petit à la suite : il garde ce qu'il comprend, le reste est en pause", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour } = await unePmeAJour(db);
      const au = await plus(db, jour, "1 month");
      const suite = await plus(db, au, "1 day");
      const fin = await plus(db, suite, "1 month");
      await donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      await donner(db, s.operateur, pme.licence, { offre: "team", du: suite, jusqu_au: fin });
      const gens: string[] = [];
      for (let i = 0; i < 4; i++) gens.push(await entrer(db, pme.tenant));
      const seconde = await porte<string>(db, pme.titulaire, OUVRIR_UNE_SOCIETE, [pme.tenant]);
      await tout(db);
      const enPause = async () => {
        const etats = [];
        for (const g of gens) etats.push((await ecrit(db, g, pme.tenant)).p);
        return etats.filter((p) => p === "place").length;
      };
      assert.equal(await enPause(), 0);
      await passerLe(db, suite);
      await auJourDeLaPlateforme(db, suite, async () => {
        assert.equal(await enPause(), 2, "Team comprend deux places");
        assert.deepEqual(await ecrit(db, pme.titulaire, seconde), { a: false, p: "societe" });
        assert.deepEqual(await places(db, pme.licence), {
          organisations: 1,
          sieges_occupes: 2,
          organisations_payees: 1,
          sieges_payes: 0,
        });
        await db.query("savepoint p");
        await assert.rejects(entrer(db, pme.tenant), /refus\.place\.offre_pleine/);
        await db.query("rollback to p");
        const etats = [];
        for (const g of gens) etats.push((await ecrit(db, g, pme.tenant)).p);
        await db.query("delete from identity.memberships where user_id = $1", [
          gens[etats.indexOf(null)],
        ]);
        gens.splice(etats.indexOf(null), 1);
        assert.equal(await enPause(), 1, "une place libérée sert à la suivante");
        assert.equal(await due(db, pme.licence), null);
      });
    });
  });

  it("invité pendant le package, entré après : en pause, jamais refusé ni facturé", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour } = await unePmeAJour(db);
      const au = await plus(db, jour, "2 days");
      const terme = await plus(db, au, "1 day");
      await donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      const qui = randomUUID();
      await personnesDEssai(db, qui);
      await db.query(
        `insert into identity.invitations (tenant_id, email, role, token_hash, expires_at)
         select $1, u.email, 'collaborateur', $3, now() + interval '7 days' from auth.users u where u.id = $2`,
        [pme.tenant, qui, randomUUID()],
      );
      await auJourDeLaPlateforme(db, terme, async () => {
        await db.query("savepoint p");
        await assert.rejects(entrer(db, pme.tenant), /refus\.place\.offre_pleine/);
        await db.query("rollback to p");
        await entrer(db, pme.tenant, qui);
        await tout(db);
        assert.deepEqual(await ecrit(db, qui, pme.tenant), { a: false, p: "place" });
        const p = await places(db, pme.licence);
        assert.deepEqual([p["sieges_occupes"], p["sieges_payes"]], [0, 0]);
      });
    });
  });

  it("dans une société donnée aussi, les places au-delà du package sont celles du client", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour } = await unePmeAJour(db, "team");
      const au = await plus(db, jour, "3 months");
      await donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      const seconde = await porte<string>(db, pme.titulaire, OUVRIR_UNE_SOCIETE, [pme.tenant]);
      for (let i = 0; i < 4; i++) await entrer(db, seconde);
      await tout(db);
      assert.equal((await places(db, pme.licence))["sieges_payes"], 2);
      assert.equal(await due(db, pme.licence), null);
      await entrer(db, seconde);
      await tout(db);
      assert.equal((await places(db, pme.licence))["sieges_payes"], 2);
      assert.equal(await enAttente(db, pme.licence), 1);
      assert.equal(await due(db, pme.licence), null, "ce n'est pas une dette");
      assert.ok(await enPlus(db, pme.licence), "la cinquième se paie");
    });
  });

  it("au-delà des places données, un client dont l'offre vend des places paie comme avant", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour } = await unePmeAJour(db, "team");
      const au = await plus(db, jour, "3 months");
      await donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      for (let i = 0; i < 4; i++) await entrer(db, pme.tenant);
      await tout(db);
      assert.equal((await places(db, pme.licence))["sieges_payes"], 2);
      assert.equal(await due(db, pme.licence), null);
      await entrer(db, pme.tenant);
      await tout(db);
      assert.equal((await places(db, pme.licence))["sieges_payes"], 2);
      assert.equal(
        await enAttente(db, pme.licence),
        1,
        "la cinquième est la sienne, et attend d'être payée",
      );
      assert.equal(await due(db, pme.licence), null, "ce n'est pas une dette");
      assert.ok(await enPlus(db, pme.licence), "et se paie, comme sans package");
    });
  });

  it("ses sociétés : comprises pendant, en pause après, lisibles, jamais facturées", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour } = await unePmeAJour(db);
      await refuser(
        db,
        pme.titulaire,
        OUVRIR_UNE_SOCIETE,
        [pme.tenant],
        /refus\.organisation\.offre_multisociete_requise/,
      );
      const au = await plus(db, jour, "3 months");
      const terme = await plus(db, au, "1 day");
      await donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      const seconde = await porte<string>(db, pme.titulaire, OUVRIR_UNE_SOCIETE, [pme.tenant]);
      await db.query(
        "update facturation.licence_organisations set rattachee_le = rattachee_le - interval '1 day' where tenant_id = $1",
        [pme.tenant],
      );
      await tout(db);
      const p = await places(db, pme.licence);
      assert.deepEqual([p["organisations"], p["organisations_payees"]], [2, 1]);
      assert.equal(await due(db, pme.licence), null);
      assert.equal(await ouvertLe(db, seconde, au), true);
      await passerLe(db, terme);
      const m = await due(db, pme.licence);
      assert.equal(m?.offre, "solo");
      await auJourDeLaPlateforme(db, terme, async () => {
        assert.deepEqual(await ecrit(db, pme.titulaire, seconde), { a: false, p: "societe" });
        assert.deepEqual(await ecrit(db, pme.titulaire, pme.tenant), { a: true, p: null });
        // Le propriétaire choisit l'offre depuis la société en pause elle-même.
        const montee = await demander(db, { ...pme, tenant: seconde }, "premium");
        await payer(db, pme, montee.paiement!.paiement_id);
        assert.deepEqual(await ecrit(db, pme.titulaire, seconde), { a: true, p: null });
      });
    });
  });

  it("l'essai d'une offre par un client déjà abonné : quelques jours, puis son offre, sans rien devoir", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, fin } = await unePmeAJour(db);
      const avant = await etatPaye(db, pme.licence);
      const e = await donner(
        db,
        s.operateur,
        pme.licence,
        { offre: "premium", jours: 15, du: jour },
        "essai",
      );
      assert.deepEqual([e.du, e.au, e.a_payer_le], [jour, await plus(db, jour, "14 days"), fin]);
      assert.equal(await etatPaye(db, pme.licence), avant);
      assert.equal(
        await refusDe(db, s.operateur, pme.licence, { offre: "solo", jours: 7, du: jour }, "essai"),
        "refus.avantage.deja_cette_offre",
      );
    });
  });

  it("arrêté par la tour : les places données se mettent en pause ce jour-là", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, fin } = await unePmeAJour(db);
      await donner(db, s.operateur, pme.licence, {
        offre: "premium",
        du: jour,
        jusqu_au: await plus(db, jour, "3 months"),
      });
      const qui = await entrer(db, pme.tenant);
      await porte(db, s.operateur, "select plateforme.offert_arreter($1, 'm') as r", [pme.licence]);
      await db.query("reset role");
      assert.equal((await ecrit(db, qui, pme.tenant)).p, "place");
      await passerLe(db, fin);
      assert.equal((await due(db, pme.licence))?.du, fin);
    });
  });

  it("les refus se nomment, et deux packages se valent ou se complètent", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, fin } = await unePmeAJour(db, "team");
      const non = (v: Valeurs) => refusDe(db, s.operateur, pme.licence, v);
      const au = await plus(db, jour, "2 months");
      assert.equal(
        await non({ offre: "solo", du: jour, jusqu_au: au }),
        "refus.avantage.offre_plus_haute",
      );
      assert.equal(
        await non({ offre: "team", du: jour, jusqu_au: await plus(db, fin, "-1 day") }),
        "refus.avantage.deja_couvert",
      );
      assert.equal(
        await non({ offre: "premium", du: await plus(db, jour, "-1 day"), jusqu_au: au }),
        "refus.avantage.debut_passe",
      );
      assert.equal(
        await non({ offre: "premium", du: au, jusqu_au: jour }),
        "refus.avantage.fin_avant_debut",
      );
      assert.equal(await non({ du: jour, jusqu_au: au }), "refus.saisie.mal_formee");
      assert.equal(await non({ offre: "premium", jusqu_au: au }), "refus.saisie.mal_formee");
      assert.equal(
        await non({ offre: "premium", du: jour, jusqu_au: await plus(db, jour, "13 months") }),
        "refus.avantage.duree",
      );
      const sien = await donner(db, s.operateur, pme.licence, {
        offre: "team",
        du: jour,
        jusqu_au: au,
      });
      assert.equal(sien.du, fin, "sa propre offre commence après ce qu'il a payé");
      await donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      assert.equal(
        await non({ offre: "premium", du: jour, jusqu_au: au }),
        "refus.avantage.deja_couvert",
      );
      await payerLesDus(db);
    });
  });

  it("une offre donnée en entier se lit et ouvre les recharges ; une durée offerte, non", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour } = await unePmeAJour(db, "basic");
      const lue = async (qui: string) =>
        (
          await enTour(db, qui, () =>
            db.query("select offre, offre_servie from public.mon_forfait($1)", [pme.tenant]),
          )
        ).rows[0];
      const ACHETER = `select public.recharge_acheter((select code from ref.recharges where prix_ht > 0
             order by rang, effective_from desc limit 1), $1) as r`;
      const gelee = async (id: string) =>
        (
          await enTour(db, pme.titulaire, () =>
            db.query<{ gelee: boolean }>(
              "select gelee from facturation.recharges_v where recharge_id = $1",
              [id],
            ),
          )
        ).rows[0]?.gelee;
      await donner(db, s.operateur, pme.licence, { mois: 1, du: jour }, "offrir");
      assert.deepEqual(await lue(pme.titulaire), { offre: "basic", offre_servie: "basic" });
      await refuser(db, pme.titulaire, ACHETER, [pme.tenant], /offre_sans_recharge/);

      const au = await plus(db, jour, "3 months");
      await donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });
      const membre = await entrer(db, pme.tenant);
      for (const qui of [pme.titulaire, membre])
        assert.deepEqual(await lue(qui), { offre: "basic", offre_servie: "premium" });
      const { recharge_id: id } = await porte<{ recharge_id: string }>(db, pme.titulaire, ACHETER, [
        pme.tenant,
      ]);
      assert.equal(await gelee(id), false);

      await porte(db, s.operateur, "select plateforme.offert_arreter($1, 'm') as r", [pme.licence]);
      assert.deepEqual(await lue(pme.titulaire), { offre: "basic", offre_servie: "basic" });
      assert.equal(await gelee(id), true, "le don fini, la recharge dort");
    });
  });

  it("garder l'offre donnée : rien à payer pendant le don, puis elle se règle ; un don arrêté l'efface", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, fin } = await unePmeAJour(db, "basic");
      const au = await plus(db, fin, "2 months");
      const programmee = async () =>
        (
          await enTour(db, pme.titulaire, () =>
            db.query<{ r: unknown }>("select public.ma_descente($1) as r", [pme.tenant]),
          )
        ).rows[0]?.r ?? null;
      const donnerPremium = () =>
        donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au: au });

      const offrir = (jusqu_au: string) =>
        donner(db, s.operateur, pme.licence, { offre: "premium", du: jour, jusqu_au });
      const lireLeDevis = () =>
        porte<{ rien_a_regler: boolean; continue_le?: string }>(
          db,
          pme.titulaire,
          "select public.montee_devis('premium', $1) as r",
          [pme.tenant],
        );
      await offrir(await plus(db, fin, "-5 days"));
      assert.equal(
        (await lireLeDevis()).continue_le,
        undefined,
        "un don plus court que la période payée ne se garde pas",
      );
      await donnerPremium();
      const le = await plus(db, au, "1 day");
      const devis = await lireLeDevis();
      assert.deepEqual([devis.rien_a_regler, devis.continue_le], [true, le]);
      const garde = await demander(db, pme, "premium");
      assert.equal(garde.paiement, null);
      assert.deepEqual(await programmee(), { offre: "premium", le });
      const plusTard = await plus(db, le, "1 month");
      await offrir(plusTard);
      assert.deepEqual(
        await programmee(),
        { offre: "premium", le: await plus(db, plusTard, "1 day") },
        "le don prolongé repousse le choix",
      );

      await porte(db, s.operateur, "select plateforme.offert_arreter($1, 'm') as r", [pme.licence]);
      await db.query("reset role");
      assert.equal(await programmee(), null, "sans don, le choix tombe");

      await donnerPremium();
      await demander(db, pme, "premium");
      await passerLe(db, await plus(db, le, "-1 day"));
      assert.equal(await due(db, pme.licence), null, "rien n'est dû tant que le don court");
      await passerLe(db, le);
      const { rows } = await db.query(
        `select d.devis ->> 'offre' as offre, d.devis ->> 'cause' as cause,
                d.devis -> 'periode' ->> 'du' as du
           from facturation.demande_due_ouverte($1) o
           join facturation.montees_demandees d on d.id = o.demande_id`,
        [pme.licence],
      );
      assert.deepEqual(rows, [{ offre: "premium", cause: "renouvellement", du: le }]);
    });
  });
});
