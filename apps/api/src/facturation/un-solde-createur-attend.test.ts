/**
 * Un solde créditeur attend la période suivante, ou la tour le rend (décision du CEO du 25 novembre
 * 2026 : « solde créditeur à la manière d'Anthropic » ; règles R1 et R8).
 *
 * ================================================= LA RÈGLE JOUÉE ICI
 *
 * Le surplus d'un second paiement du titulaire (un second lien payé pour une même demande, un
 * paiement rejoué sous une autre référence) :
 *   - ne fait naître AUCUNE facture au moment où il arrive (R1 : un paiement, une facture, et ce
 *     paiement-là a déjà la sienne) ;
 *   - ne ré-ouvre jamais la période déjà ouverte : il va au solde créditeur ;
 *   - attend, visible à la tour (`plateforme.a_traiter`, famille « solde_crediteur ») et chez le
 *     titulaire (`public.mon_solde`) ;
 *   - s'impute à l'OUVERTURE de la période suivante : elle naît réglée par lui (ou pour le reste, si
 *     le solde n'en couvre qu'une part), une seule facture, un seul timbre ;
 *   - ou la tour le rend (`plateforme.solde_rembourser`) : remboursement manuel, trace nominative.
 *
 * Les dates sont le jour de la plateforme lu en base et des jours futurs du robot : le temps de la
 * base ne recule pas.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-solde-createur-attend.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import {
  ADMIN,
  aBlanc,
  demander,
  enPersonne,
  facturesDuTitulaire,
  jourDe,
  passer,
  payer,
  pool,
  regler,
  socle,
  unePme,
  type Pme,
  type Socle,
} from "./decor-d-avance.ts";
import { payerLesDus } from "./decor-de-facture.ts";
import { payerUneSecondeFois } from "./les-invariants-de-facturation/decor.ts";
import { ajouterJours, ajouterMois } from "./les-invariants-de-facturation/reference.ts";

interface Monde {
  s: Socle;
  p: Pme;
  jour: string;
}

/** Une PME née aujourd'hui, sa première période payée le jour même (une facture). */
async function unePmeAyantPaye(db: pg.PoolClient, offre = "basic"): Promise<Monde> {
  const s = await socle(db);
  const jour = await jourDe(db);
  const p = await unePme(db, jour, offre);
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  await regler(db, s, "pme", true);
  await passer(db, jour);
  await payerLesDus(db);
  return { s, p, jour };
}

async function lePremierPaiement(db: pg.PoolClient, licence: string): Promise<string> {
  await db.query("reset role");
  const { rows } = await db.query<{ id: string }>(
    `select id from facturation.paiements_en_ligne
      where licence_id = $1 order by cree_le, id limit 1`,
    [licence],
  );
  return rows[0]!.id;
}

async function leSolde(db: pg.PoolClient, licence: string): Promise<number> {
  await db.query("reset role");
  const { rows } = await db.query<{ s: string }>(
    "select facturation.solde_crediteur($1)::text as s",
    [licence],
  );
  return Number(rows[0]!.s);
}

async function aTraiter(db: pg.PoolClient, s: Socle, licence: string) {
  await enPersonne(db, s.operateur);
  const { rows } = await db.query<{
    famille: string;
    objet_id: string;
    montant: string;
    devise: string;
    cle_du_refus: string;
    porte: string;
  }>(
    `select famille, objet_id, montant::text, devise, cle_du_refus, porte
       from plateforme.a_traiter() where famille = 'solde_crediteur' and objet_id = $1`,
    [licence],
  );
  await db.query("reset role");
  return rows;
}

async function monSolde(db: pg.PoolClient, qui: string) {
  await enPersonne(db, qui);
  const { rows } = await db.query<{ r: { solde: string; devise: string } | null }>(
    "select public.mon_solde() as r",
  );
  await db.query("reset role");
  return rows[0]!.r;
}

async function lesPeriodes(db: pg.PoolClient, licence: string) {
  await db.query("reset role");
  const { rows } = await db.query<{
    du: string;
    cause: string;
    couvert_par_solde: boolean;
    paiement: boolean;
  }>(
    `select du::text, cause, couvert_par_solde, paiement_id is not null as paiement
       from facturation.periodes_payees where licence_id = $1 order by du, cree_le`,
    [licence],
  );
  return rows;
}

async function ttcDe(db: pg.PoolClient, facture: string): Promise<number> {
  const { rows } = await db.query<{ t: string }>(
    "select montant_ttc::text as t from facturation.factures where id = $1",
    [facture],
  );
  return Number(rows[0]!.t);
}

async function lesEncaissements(db: pg.PoolClient, facture: string) {
  const { rows } = await db.query<{ montant: string; reference: string }>(
    "select montant::text, reference from facturation.encaissements where facture_id = $1 order by encaisse_le, id",
    [facture],
  );
  return rows.map((r) => ({ montant: Number(r.montant), reference: r.reference }));
}

describe(
  "un solde créditeur attend la période suivante, ou la tour le rend",
  { skip: !ADMIN },
  () => {
    after(async () => {
      await pool?.end();
    });

    it("un second paiement ne fait naître aucune facture et ne ré-ouvre rien : il va au solde, visible", async () => {
      await aBlanc(async (db) => {
        const { s, p } = await unePmeAyantPaye(db);
        const avant = await facturesDuTitulaire(db, p.licence);
        assert.equal(avant.length, 1, "la première période a sa facture");
        const periodesAvant = await lesPeriodes(db, p.licence);
        const id = await lePremierPaiement(db, p.licence);

        assert.equal(await payerUneSecondeFois(db, p.titulaire, id), "recu");

        const apres = await facturesDuTitulaire(db, p.licence);
        assert.equal(apres.length, 1, "aucune facture au moment du second paiement");
        assert.deepEqual(
          await lesPeriodes(db, p.licence),
          periodesAvant,
          "la période n'est pas ré-ouverte",
        );
        const ttc = await ttcDe(db, avant[0]!.id);
        assert.equal(await leSolde(db, p.licence), ttc, "tout le second paiement est un solde");

        // Visible à la tour, avec sa porte de sortie, et chez le titulaire.
        const lignes = await aTraiter(db, s, p.licence);
        assert.equal(lignes.length, 1, "le solde est un objet à traiter");
        assert.equal(Number(lignes[0]!.montant), ttc);
        assert.equal(lignes[0]!.cle_du_refus, "solde.en_attente");
        assert.equal(lignes[0]!.porte, "plateforme.solde_rembourser");
        const chezLeTitulaire = await monSolde(db, p.titulaire);
        assert.equal(Number(chezLeTitulaire?.solde), ttc);

        // Un tiers ne voit rien de ce solde.
        assert.equal(await monSolde(db, s.intrus), null);
        // Et il n'a rien de dû : rien ne se redemande tant que la période suivante n'est pas due.
        await db.query("reset role");
        const due = await db.query("select * from facturation.demande_due_ouverte($1::uuid)", [
          p.licence,
        ]);
        assert.equal(due.rows.length, 0);
      });
    });

    it("à l'ouverture de la période suivante, elle naît réglée par le solde : une seule facture, ni avant ni en plus", async () => {
      await aBlanc(async (db) => {
        const { s, p, jour } = await unePmeAyantPaye(db);
        const id = await lePremierPaiement(db, p.licence);
        await payerUneSecondeFois(db, p.titulaire, id);
        const solde = await leSolde(db, p.licence);

        // Un jour avant l'échéance : rien n'est dû, rien n'est facturé, le solde attend toujours.
        const echeance = ajouterMois(jour, 1);
        await passer(db, ajouterJours(echeance, -1));
        assert.equal(
          (await facturesDuTitulaire(db, p.licence)).length,
          1,
          "pas de facture avant l'échéance",
        );
        assert.equal(await leSolde(db, p.licence), solde);

        // Le jour de l'échéance : la période naît, réglée par le solde, sans rien demander.
        await passer(db, echeance);
        const factures = await facturesDuTitulaire(db, p.licence);
        assert.equal(factures.length, 2, "une facture de plus, celle de la période qui s'ouvre");
        const periodes = await lesPeriodes(db, p.licence);
        assert.equal(periodes.length, 2);
        assert.equal(periodes[1]!.du, echeance);
        assert.equal(periodes[1]!.couvert_par_solde, true, "née réglée par le solde");
        assert.equal(periodes[1]!.paiement, false, "aucun paiement neuf ne l'a ouverte");
        const ttc = await ttcDe(db, factures[1]!.id);
        assert.equal(ttc, solde, "le solde couvre exactement l'échéance (même offre, même prix)");
        assert.equal(await leSolde(db, p.licence), 0, "le solde est imputé, entier");
        assert.equal((await aTraiter(db, s, p.licence)).length, 0, "plus rien à traiter");
        assert.equal(await monSolde(db, p.titulaire), null);

        // Ni reste dû ni demande à payer.
        await db.query("reset role");
        const reste = await db.query<{ r: string }>(
          "select reste_du::text as r from facturation.encours_v where facture_id = $1",
          [factures[1]!.id],
        );
        assert.equal(Number(reste.rows[0]!.r), 0);
        const due = await db.query("select * from facturation.demande_due_ouverte($1::uuid)", [
          p.licence,
        ]);
        assert.equal(due.rows.length, 0, "aucune demande à payer");

        // Rejouer le passage ne change rien (une seule facture par période).
        await passer(db, echeance);
        assert.equal((await facturesDuTitulaire(db, p.licence)).length, 2);
      });
    });

    it("un solde qui ne couvre qu'une part de l'échéance se déduit : on ne paie que le reste, une seule facture", async () => {
      await aBlanc(async (db) => {
        const { p, jour } = await unePmeAyantPaye(db);
        const id = await lePremierPaiement(db, p.licence);
        await payerUneSecondeFois(db, p.titulaire, id);
        const solde = await leSolde(db, p.licence);

        // Elle monte d'offre aujourd'hui (période relancée, payée) : l'échéance suivante coûte plus que le solde.
        const d = await demander(db, p, "team");
        await payer(db, p, d.paiement!.paiement_id);
        assert.equal(
          await leSolde(db, p.licence),
          solde,
          "la montée se paie sans toucher au solde ici",
        );
        const avant = (await facturesDuTitulaire(db, p.licence)).length;

        const echeance = ajouterMois(jour, 1);
        await passer(db, echeance);
        await db.query("reset role");
        const due = await db.query<{ paiement_id: string; montant_ttc: string }>(
          "select paiement_id, montant_ttc::text from facturation.demande_due_ouverte($1::uuid)",
          [p.licence],
        );
        assert.equal(due.rows.length, 1, "le reste se demande");
        const factureTtc = Number(
          (
            await db.query<{ t: string }>(
              `select (devis ->> 'ttc') as t from facturation.montees_demandees
              where licence_id = $1 order by cree_le desc limit 1`,
              [p.licence],
            )
          ).rows[0]!.t,
        );
        assert.equal(
          Number(due.rows[0]!.montant_ttc),
          Math.round((factureTtc - solde) * 1000) / 1000,
          "on ne demande que le TTC moins le solde",
        );
        assert.equal(
          (await facturesDuTitulaire(db, p.licence)).length,
          avant,
          "rien n'est facturé avant le paiement",
        );

        await payerLesDusDe(db, p);
        const factures = await facturesDuTitulaire(db, p.licence);
        assert.equal(factures.length, avant + 1, "une seule facture pour l'échéance");
        const derniere = factures[factures.length - 1]!;
        const enc = await lesEncaissements(db, derniere.id);
        assert.equal(enc.length, 2, "le paiement du reste, puis le solde");
        assert.equal(
          Math.round(enc.reduce((n, e) => n + e.montant, 0) * 1000) / 1000,
          factureTtc,
          "réglée au millime",
        );
        assert.equal(await leSolde(db, p.licence), 0);
      });
    });

    it("la tour rend le solde : trace nominative, plus rien à traiter, l'échéance revient à son plein montant", async () => {
      await aBlanc(async (db) => {
        const { s, p, jour } = await unePmeAyantPaye(db);
        const id = await lePremierPaiement(db, p.licence);
        await payerUneSecondeFois(db, p.titulaire, id);
        const solde = await leSolde(db, p.licence);
        assert.ok(solde > 0);

        await enPersonne(db, s.operateur);
        const r = await db.query<{ r: { montant: number } }>(
          "select plateforme.solde_rembourser($1, null, 'VIR-0001', 'second paiement') as r",
          [p.licence],
        );
        assert.equal(Number(r.rows[0]!.r.montant), solde);
        await db.query("reset role");

        assert.equal(await leSolde(db, p.licence), 0);
        assert.equal((await aTraiter(db, s, p.licence)).length, 0);
        assert.equal(await monSolde(db, p.titulaire), null);
        const rembourse = await db.query<{ saisi_par: string; montant: string; motif: string }>(
          `select saisi_par, montant::text, motif from facturation.remboursements
          where double_id in (select id from facturation.paiements_en_double where licence_id = $1)`,
          [p.licence],
        );
        assert.equal(rembourse.rows.length, 1);
        assert.equal(rembourse.rows[0]!.saisi_par, s.operateur, "au nom de l'opérateur de la tour");
        const audit = await db.query<{ actor: string }>(
          "select actor from audit.event_log where action = 'solde.rembourse' and object_id = $1",
          [p.licence],
        );
        assert.equal(audit.rows.length, 1);
        assert.equal(audit.rows[0]!.actor, s.operateur);
        // Aucune facture, aucun avoir : un remboursement manuel n'écrit rien sur une facture.
        assert.equal((await facturesDuTitulaire(db, p.licence)).length, 1);

        // L'échéance revient à son plein montant : le solde rendu ne se déduit plus.
        await passer(db, ajouterMois(jour, 1));
        await db.query("reset role");
        const due = await db.query<{ credit: string | null }>(
          `select p.credit_deduit::text as credit from facturation.demande_due_ouverte($1::uuid) d
           join facturation.paiements_en_ligne p on p.id = d.paiement_id`,
          [p.licence],
        );
        assert.equal(due.rows.length, 1);
        assert.equal(Number(due.rows[0]!.credit ?? 0), 0);
      });
    });

    it("un second lien payé pour une même montée ne la ré-ouvre pas : il va au solde", async () => {
      await aBlanc(async (db) => {
        const { s, p } = await unePmeAyantPaye(db);
        const d = await demander(db, p, "team");
        const idMontee = d.paiement!.paiement_id;
        await payer(db, p, idMontee);
        const factures = await facturesDuTitulaire(db, p.licence);
        const periodes = await lesPeriodes(db, p.licence);
        assert.equal(periodes.length, 2, "la première période, puis la montée");

        assert.equal(await payerUneSecondeFois(db, p.titulaire, idMontee), "recu");

        assert.equal((await facturesDuTitulaire(db, p.licence)).length, factures.length);
        assert.deepEqual(
          await lesPeriodes(db, p.licence),
          periodes,
          "la montée n'est pas ré-ouverte",
        );
        const montant = (
          await db.query<{ m: string }>(
            "select montant_ttc::text as m from facturation.paiements_en_ligne where id = $1",
            [idMontee],
          )
        ).rows[0]!.m;
        assert.equal(await leSolde(db, p.licence), Number(montant));
        assert.equal((await aTraiter(db, s, p.licence)).length, 1);
      });
    });
  },
);

/** Le titulaire paie le reste que le robot a demandé. */
async function payerLesDusDe(db: pg.PoolClient, p: Pme): Promise<void> {
  await db.query("reset role");
  const { rows } = await db.query<{ paiement_id: string }>(
    "select paiement_id from facturation.demande_due_ouverte($1::uuid)",
    [p.licence],
  );
  for (const r of rows) await payer(db, p, r.paiement_id);
}
