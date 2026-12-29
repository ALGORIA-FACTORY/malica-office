/**
 * Une facture mal établie se remplace dans le même geste : un avoir total et une facture neuve aux mêmes dates.
 *
 * L'argent de la première règle la seconde, et l'abonnement ne connaît aucun trou : la période, l'année, la
 * déduction d'une montée et le renouvellement suivent la facture neuve, jamais les deux. L'identité se relit
 * dans le dossier ; l'offre, les places et les sociétés se corrigent, et le montant s'ensuit. S'il manque de
 * l'argent, rien ne s'émet avant que le client l'ait réglé : la première facture vaut jusque-là.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-facture-mal-etablie-se-remplace.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { tour } from "../depots/tour.ts";

import {
  ADMIN,
  auJourDeLaPlateforme,
  demander,
  enPersonne,
  facturesDuTitulaire,
  offreEnCours,
  payer,
  payerLesDus,
  pool,
  type Pme,
} from "./decor-d-avance.ts";
import { souscrireLAnnee } from "./decor-de-facture.ts";
import { enTour, refus, unAvoir, type AvoirRendu, type Choix } from "./decor-d-un-avoir.ts";
import { due, passerLe, plus, unePmeAJour } from "./decor-des-avantages.ts";
import { aBlanc, laFamille } from "./decor-des-silences.ts";

const mm = (v: string | number) => Math.round(Number(v) * 1000);
const NOM = "Atelier Corrigé";

interface Facture {
  id: string;
  numero: string;
  ht: string;
  tva: string;
  taux: string;
  timbre: string;
  ttc: string;
  nom: string;
  matricule: string;
  nature: string;
  offre: string;
  etat: string;
  reste: string;
  encaisse: string;
  periode: string;
  cause: string;
  du: string;
  au_exclu: string;
  ancre: string;
  fin: string;
}

/** Une facture de période, avec sa période et ce qu'il en reste à payer. */
async function lire(db: pg.PoolClient, id: string): Promise<Facture> {
  await db.query("reset role");
  const { rows } = await db.query<Facture>(
    `select f.id, f.numero, f.montant_ht::text as ht, f.montant_tva::text as tva, f.taux_tva::text as taux,
            f.timbre::text as timbre, f.montant_ttc::text as ttc, f.client_nom as nom,
            f.destinataire_legal_id as matricule, f.nature, f.offre_code as offre, e.etat,
            e.reste_du::text as reste, e.encaisse::text as encaisse, p.id as periode, p.cause,
            p.du::text, p.au_exclu::text, p.ancre::text, p.fin_effective::text as fin
       from facturation.factures f
       join facturation.encours_v e on e.facture_id = f.id
       join facturation.periodes_effectives_v p on p.facture_id = f.id
      where f.id = $1`,
    [id],
  );
  return rows[0]!;
}

const dates = (f: Facture) => [f.du, f.au_exclu, f.ancre];

async function solde(db: pg.PoolClient, p: Pme): Promise<number> {
  await db.query("reset role");
  const { rows } = await db.query<{ s: string }>(
    "select facturation.solde_crediteur($1)::text as s",
    [p.licence],
  );
  return mm(rows[0]!.s);
}

/** Le dossier corrigé avant la facture : la société a son vrai nom. */
async function renommer(db: pg.PoolClient, p: Pme) {
  await db.query("reset role");
  await db.query("update identity.organizations set name = $2 where id = $1", [p.tenant, NOM]);
}

async function unMonde(db: pg.PoolClient, offre = "solo") {
  const { s, pme, jour, fin } = await unePmeAJour(db, offre);
  const facture = await lire(db, (await facturesDuTitulaire(db, pme.licence))[0]!.id);
  return { s, pme, jour, fin, facture };
}

/** Une PME qui a payé son année : douze mois au prix de dix. */
async function uneAnnee(db: pg.PoolClient) {
  const m = await unMonde(db);
  await souscrireLAnnee(db, m.pme);
  await db.query("reset role");
  const { rows } = await db.query<{ id: string }>(
    "select facture_id as id from facturation.periodes_payees where licence_id = $1 and annuelle",
    [m.pme.licence],
  );
  return { ...m, annee: await lire(db, rows[0]!.id) };
}

const remplacer = (db: pg.PoolClient, qui: string, facture: string, choix: Choix = {}) =>
  unAvoir(db, qui, facture, "Nom du client mal écrit", null, {
    erreur: true,
    ...choix,
    suite: "remplacee",
  });

const refuse = (db: pg.PoolClient, qui: string, facture: string, choix: Choix = {}) =>
  enTour(db, qui, async () => {
    const r = await refus(
      db,
      "select plateforme.avoir_emettre($1, 'Facture encore mal établie', null, $2, $3, null, $4::jsonb)",
      [
        facture,
        choix.erreur ?? true,
        choix.suite ?? "remplacee",
        choix.correction ? JSON.stringify(choix.correction) : null,
      ],
    );
    assert.ok(r, "le refus attendu n'a pas eu lieu");
    return r.message;
  });

const avis = async (db: pg.PoolClient, qui: string, code: string) => {
  await db.query("reset role");
  const { rows } = await db.query<{ canal: string; texte: string }>(
    `select canal, concat_ws(' ', donnees ->> 'titre', donnees ->> 'corps', titre_rendu, corps_rendu) as texte
       from notif.envois where destinataire = $1 and code = $2 order by canal`,
    [qui, code],
  );
  return rows;
};

async function monAnnuel(db: pg.PoolClient, p: Pme) {
  await enPersonne(db, p.titulaire);
  const { rows } = await db.query<{
    a: { en_cours: { du: string; montant_ht: number; ttc: number } | null };
  }>("select public.mon_annuel($1) as a", [p.tenant]);
  await db.query("reset role");
  return rows[0]!.a.en_cours;
}

/** La demande qui attend le reste à régler. */
async function laDemande(db: pg.PoolClient, p: Pme) {
  await db.query("reset role");
  const { rows } = await db.query<{
    demande_id: string;
    paiement_id: string;
    montant_ttc: string;
    due_depuis: string | null;
  }>(
    `select demande_id, paiement_id, montant_ttc::text, due_depuis::text
       from facturation.demande_ouverte($1)`,
    [p.licence],
  );
  return rows[0] ?? null;
}

/** L'avoir et la facture neuve : totaux, dates, règlement, et la première éteinte. */
async function verifier(db: pg.PoolClient, p: Pme, a: Facture, r: AvoirRendu): Promise<Facture> {
  assert.equal(mm(r.montant_ht), -mm(a.ht), "l'avoir est total");
  assert.equal(mm(r.montant_ttc), -mm(a.ttc) + mm(a.timbre));
  const n = await lire(db, r.nouvelle!.facture_id);
  assert.equal(n.numero, r.nouvelle!.numero);
  assert.deepEqual(dates(n), dates(a), "les mêmes dates");
  assert.equal(n.taux, a.taux, "le taux du premier encaissement");
  assert.equal(n.nature, a.nature);
  assert.deepEqual([n.etat, mm(n.reste)], ["payee", 0], "aucune facture impayée");
  assert.equal(mm(n.encaisse), mm(n.ttc));
  const avant = await lire(db, a.id);
  assert.equal(avant.etat, "annulee");
  assert.equal(avant.fin, avant.du, "la première ne couvre plus aucun jour");
  const { rows } = await db.query<{ id: string }>(
    "select id from facturation.periode_effective($1, facturation.jour_de_la_plateforme())",
    [p.licence],
  );
  assert.deepEqual(
    rows.map((x) => x.id),
    [n.periode],
    "une seule période court, la neuve",
  );
  assert.equal(await due(db, p.licence), null, "rien d'autre ne se demande");
  return n;
}

describe("une facture mal établie se remplace dans le même geste", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("au mois, l'erreur est la nôtre : la facture neuve porte le bon nom, entièrement réglée par la première", async () => {
    await aBlanc(async (db) => {
      const { s, pme, fin, facture } = await unMonde(db);
      await renommer(db, pme);
      const r = await remplacer(db, s.operateur, facture.id);
      const n = await verifier(db, pme, facture, r);
      assert.equal(n.nom, NOM);
      assert.notEqual(facture.nom, NOM);
      assert.equal(n.matricule, facture.matricule);
      assert.equal(n.ttc, facture.ttc);
      assert.equal(
        mm(r.timbre_rendu),
        mm(facture.timbre),
        "le timbre rendu paie celui de la neuve",
      );
      assert.equal(await solde(db, pme), 0);

      // Le renouvellement suit la facture neuve, à la même échéance.
      await passerLe(db, fin);
      assert.equal((await due(db, pme.licence))?.du, fin);
      await auJourDeLaPlateforme(db, fin, () => payerLesDus(db));
      const suite = (await facturesDuTitulaire(db, pme.licence)).filter(
        (f) => f.id !== facture.id && f.id !== n.id && f.id !== r.avoir_id,
      );
      assert.equal(suite.length, 1);
      assert.equal((await lire(db, suite[0]!.id)).du, fin);
    });
  });

  it("à l'année : 226,100 rendus, une seule année en cours, et le choix de repartir est gardé", async () => {
    await aBlanc(async (db) => {
      const { s, pme, annee } = await uneAnnee(db);
      // La facture de l'année, sans la part déduite du mois : douze mois au prix de dix.
      const cycle = await db.query<{ p: string }>(
        "select prix_cycle_ht::text as p from facturation.periodes_payees where id = $1",
        [annee.periode],
      );
      assert.equal(mm(cycle.rows[0]!.p), 190_000);
      const { rows: e } = await db.query<{ id: string }>(
        "select engagement_id as id from facturation.facture_annuels where facture_id = $1",
        [annee.id],
      );
      await db.query(
        "insert into facturation.annuels_a_repartir (licence_id, engagement_id, choisi_par) values ($1, $2, $3)",
        [pme.licence, e[0]!.id, pme.titulaire],
      );
      await renommer(db, pme);
      const r = await remplacer(db, s.operateur, annee.id);
      const n = await verifier(db, pme, annee, r);
      const a = await monAnnuel(db, pme);
      assert.equal(a?.du, n.du);
      assert.equal(mm(a!.montant_ht), mm(n.ht), "les montants de la facture neuve");
      assert.equal(mm(a!.ttc), mm(n.ttc));
      const { rows } = await db.query<{ facture: string; repart: boolean }>(
        `select fa.facture_id as facture,
                exists (select 1 from facturation.annuels_a_repartir x
                         where x.engagement_id = v.id and x.annule_le is null) as repart
           from facturation.engagements_en_vigueur_v v
           join facturation.facture_annuels fa on fa.engagement_id = v.id
          where v.licence_id = $1 and v.au >= facturation.jour_de_la_plateforme()`,
        [pme.licence],
      );
      assert.deepEqual(rows, [{ facture: n.id, repart: true }], "une seule année, la neuve");
    });
  });

  it("une année prise dès le premier jour : 227,100 payés, 226,100 d'avoir, 1,000 de timbre à régler si l'erreur n'est pas la nôtre", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, facture } = await unMonde(db);
      // La première année d'une société qui n'avait encore rien payé : la période annuelle au prix plein.
      const { rows: d } = await db.query<{ d: string }>(
        `select facturation.devis_de_periode($1, 'naissance', $2::date + 400, '{"annuel": true}'::jsonb)::text as d`,
        [pme.licence, jour],
      );
      const devis = JSON.parse(d[0]!.d) as { ttc: number; periode: { du: string } };
      assert.equal(mm(devis.ttc), 227_100);
      const { rows: p } = await db.query<{ id: string }>(
        `select facturation.montee_demandee_ouvrir($1, $2, $3::jsonb, 'Abonnement annuel', $4, null, 0)
                  -> 'paiement' ->> 'paiement_id' as id`,
        [pme.licence, pme.tenant, d[0]!.d, pme.titulaire],
      );
      await auJourDeLaPlateforme(db, devis.periode.du, async () => {
        await payer(db, pme, p[0]!.id);
        const { rows } = await db.query<{ id: string }>(
          "select facture_id as id from facturation.periodes_payees where paiement_id = $1",
          [p[0]!.id],
        );
        const annee = await lire(db, rows[0]!.id);
        assert.notEqual(annee.id, facture.id);
        await renommer(db, pme);
        const r = await remplacer(db, s.operateur, annee.id, { erreur: false });
        assert.equal(r.avoir_id, null, "rien ne s'émet avant le règlement");
        assert.equal(mm(r.a_regler!), 1_000);
        assert.equal((await lire(db, annee.id)).etat, "payee", "la première facture vaut encore");
        await payer(db, pme, (await laDemande(db, pme))!.paiement_id);
        const { rows: a } = await db.query<{ ttc: string }>(
          "select montant_ttc::text as ttc from facturation.factures where avoir_de = $1",
          [annee.id],
        );
        assert.equal(mm(a[0]!.ttc), -226_100);
        assert.equal(await solde(db, pme), 0);
        assert.equal((await monAnnuel(db, pme))?.du, annee.du);
      });
    });
  });

  it("l'erreur n'est pas la nôtre : le client règle le timbre, le dossier reste ouvert, puis tout naît ensemble", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      await renommer(db, pme);
      const lignes = async () =>
        (await laFamille(db, s.operateur, "facture_a_corriger")) as unknown as {
          objet_id: string;
          montant: string;
        }[];
      assert.equal((await lignes()).length, 0);
      const r = await remplacer(db, s.operateur, facture.id, { erreur: false });
      assert.deepEqual([r.avoir_id, mm(r.a_regler!)], [null, mm(facture.timbre)]);
      const o = (await laDemande(db, pme))!;
      assert.equal(o.due_depuis, null, "ce n'est pas une dette : rien ne ferme");
      assert.equal(mm(o.montant_ttc), mm(facture.timbre));
      assert.deepEqual(
        (await lignes()).map((l) => [l.objet_id, mm(l.montant)]),
        [[o.demande_id, mm(facture.timbre)]],
      );
      const dits = await avis(db, pme.titulaire, "facture.a_remplacer.pme");
      assert.deepEqual(
        dits.map((x) => x.canal),
        ["app", "email"],
      );
      for (const { texte } of dits) {
        assert.match(texte, new RegExp(facture.numero));
        assert.match(texte, /dossier reste ouvert/);
        assert.doesNotMatch(texte, /\{\{|virement/);
      }

      // Le même geste refait ne crée ni second lien, ni second avis ; un autre avoir attend son tour.
      await remplacer(db, s.operateur, facture.id, { erreur: false });
      assert.equal((await laDemande(db, pme))!.demande_id, o.demande_id);
      assert.equal((await avis(db, pme.titulaire, "facture.a_remplacer.pme")).length, 2);
      assert.equal(
        await refuse(db, s.operateur, facture.id, { suite: "geste" }),
        "refus.avoir.correction_en_attente",
      );
      // Une montée demandée maintenant ferait perdre la correction.
      await enPersonne(db, pme.titulaire);
      const m = await refus(db, "select public.forfait_demander('team', $1)", [pme.tenant]);
      await db.query("reset role");
      assert.equal(m?.message, "refus.forfait.facture_a_corriger");

      await payer(db, pme, o.paiement_id);
      const { rows } = await db.query<{ id: string }>(
        "select id from facturation.factures where avoir_de = $1",
        [facture.id],
      );
      assert.equal(rows.length, 1);
      const factures = (await facturesDuTitulaire(db, pme.licence)).filter(
        (f) => f.id !== facture.id && f.id !== rows[0]!.id,
      );
      assert.equal(factures.length, 1);
      const n = await lire(db, factures[0]!.id);
      assert.deepEqual([n.nom, n.etat, dates(n)], [NOM, "payee", dates(facture)]);
      assert.equal((await lignes()).length, 0, "plus rien n'attend");
      assert.equal(await solde(db, pme), 0);
    });
  });

  it("la tour retire la demande : la première facture reste, et rien n'attend plus", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      await renommer(db, pme);
      await remplacer(db, s.operateur, facture.id, { erreur: false });
      const o = (await laDemande(db, pme))!;
      await enTour(db, s.operateur, () =>
        tour.demandeRetirer(db, o.demande_id, "Le client garde sa facture"),
      );
      assert.equal((await laFamille(db, s.operateur, "facture_a_corriger")).length, 0);
      assert.equal((await lire(db, facture.id)).etat, "payee");
      // Reprise ensuite, l'erreur admise : tout naît tout de suite.
      const r = await remplacer(db, s.operateur, facture.id);
      await verifier(db, pme, facture, r);
    });
  });

  it("non réglée à l'échéance : le renouvellement passe d'abord, et la tour voit toujours la correction en attente", async () => {
    await aBlanc(async (db) => {
      const { s, pme, fin, facture } = await unMonde(db);
      await renommer(db, pme);
      await remplacer(db, s.operateur, facture.id, { erreur: false });
      const o = (await laDemande(db, pme))!;
      await passerLe(db, fin);
      assert.equal((await due(db, pme.licence))?.du, fin);
      const lignes = async () => (await laFamille(db, s.operateur, "facture_a_corriger")).length;
      assert.equal(await lignes(), 1);
      await enTour(db, s.operateur, () =>
        tour.demandeRetirer(db, o.demande_id, "Le client garde sa facture"),
      );
      assert.equal(await lignes(), 0);
      assert.equal((await due(db, pme.licence))?.du, fin, "le renouvellement reste demandé");
    });
  });

  it("la mauvaise offre : le montant vient de l'offre corrigée, et le client reçoit ses droits", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db, "team");
      const { rows } = await db.query<{ p: string }>(
        "select (ref.offre_a('solo', $1::date)).prix_mensuel_ht::text as p",
        [facture.du],
      );
      const vu = (await enTour(db, s.operateur, () =>
        tour.remplacementLire(db, facture.id, true, { offre: "solo" }),
      )) as { montant_ttc: string; reste: string; credit: string; change: boolean };
      const r = await remplacer(db, s.operateur, facture.id, { correction: { offre: "solo" } });
      const n = await verifier(db, pme, facture, r);
      assert.deepEqual([n.offre, mm(n.ht)], ["solo", mm(rows[0]!.p)]);
      assert.equal(await offreEnCours(db, pme), "solo");
      // Lu avant d'émettre : le même montant, et ce qui reste au client.
      assert.deepEqual([mm(vu.montant_ttc), mm(vu.reste), vu.change], [mm(n.ttc), 0, true]);
      assert.equal(mm(vu.credit), mm(facture.ttc) - mm(n.ttc));
      assert.equal(await solde(db, pme), mm(vu.credit));
    });
  });

  it("une offre plus chère : le client règle l'écart, et l'offre s'ouvre au paiement", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      const r = await remplacer(db, s.operateur, facture.id, { correction: { offre: "team" } });
      assert.equal(await offreEnCours(db, pme), "solo");
      const { rows } = await db.query<{ ttc: string }>(
        `select (devis ->> 'ttc') as ttc from facturation.demande_ouverte($1)`,
        [pme.licence],
      );
      assert.equal(mm(r.a_regler!), mm(rows[0]!.ttc) - mm(facture.ttc));
      await payer(db, pme, (await laDemande(db, pme))!.paiement_id);
      assert.equal(await offreEnCours(db, pme), "team");
      assert.equal(await solde(db, pme), 0);
      assert.equal(await laDemande(db, pme), null, "rien d'autre à payer");
    });
  });

  it("des places comptées à tort : le montant suit le bon nombre", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db, "team");
      const { rows } = await db.query<{ inclus: number; sup: string }>(
        "select o.sieges_inclus as inclus, o.prix_siege_sup::text as sup from ref.offre_a('team', $1::date) o",
        [facture.du],
      );
      const { inclus, sup } = rows[0]!;
      const r = await remplacer(db, s.operateur, facture.id, {
        correction: { places: inclus + 1 },
      });
      assert.ok(mm(r.a_regler!) > mm(sup), "la place en plus, et sa TVA");
      await payer(db, pme, (await laDemande(db, pme))!.paiement_id);
      const { rows: n } = await db.query<{ ht: string }>(
        `select f.montant_ht::text as ht from facturation.periodes_payees p
           join facturation.factures f on f.id = p.facture_id
          where p.licence_id = $1 and p.cause = 'remplacement'`,
        [pme.licence],
      );
      assert.equal(mm(n[0]!.ht), mm(facture.ht) + mm(sup));
      assert.match(
        await refuse(db, s.operateur, facture.id, { correction: { places: 1 } }),
        /^refus\.remplacement\.deja_fait\?numero=/,
      );
    });
  });

  it("une montée après le remplacement déduit la facture neuve, une seule fois", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      const deduit = async () => {
        const d = await demander(db, pme, "team");
        await payer(db, pme, d.paiement!.paiement_id);
        const { rows } = await db.query<{ deduit: string; ttc: string; remplace: string }>(
          `select p.deduction_ht::text as deduit, f.montant_ttc::text as ttc, p.remplace_id as remplace
             from facturation.periodes_payees p join facturation.factures f on f.id = p.facture_id
            where p.licence_id = $1 and p.cause = 'montee'`,
          [pme.licence],
        );
        assert.equal(rows.length, 1);
        return rows[0]!;
      };
      await db.query("savepoint sans");
      const sans = await deduit();
      await db.query("rollback to savepoint sans");
      await renommer(db, pme);
      const r = await remplacer(db, s.operateur, facture.id);
      const n = await lire(db, r.nouvelle!.facture_id);
      const avec = await deduit();
      assert.deepEqual([avec.deduit, avec.ttc], [sans.deduit, sans.ttc]);
      assert.equal(avec.remplace, n.periode);
      assert.match(
        await refuse(db, s.operateur, n.id),
        /^refus\.remplacement\.deja_montee\?numero=/,
      );
    });
  });

  it("la facture d'une montée se remplace aussi : la part déduite de la précédente reste prise une fois", async () => {
    await aBlanc(async (db) => {
      const { s, pme, jour, facture } = await unMonde(db);
      const d = await demander(db, pme, "team");
      await payer(db, pme, d.paiement!.paiement_id);
      const montee = await lire(
        db,
        (await facturesDuTitulaire(db, pme.licence)).find((f) => f.id !== facture.id)!.id,
      );
      const restant = async (id: string) => {
        await db.query("reset role");
        const { rows } = await db.query<{ r: string }>(
          "select facturation.credit_restant($1)::text as r",
          [id],
        );
        return mm(rows[0]!.r);
      };
      const avant = await restant(facture.id);
      await renommer(db, pme);
      const r = await remplacer(db, s.operateur, montee.id);
      const n = await verifier(db, pme, montee, r);
      assert.equal(n.ht, montee.ht);
      assert.equal(await restant(facture.id), avant, "rien ne se libère sur la première");
      assert.equal(await restant(montee.id), 0);
      // Arrêtée le jour même, la facture neuve rend aussi ce qu'elle devait à la première.
      const a = await unAvoir(db, s.operateur, n.id, "Montée faite par erreur", null, {
        erreur: true,
        suite: "arret",
        arretLe: jour,
      });
      assert.equal(mm(a.montant_ht), -mm(n.ht));
      assert.equal(a.a_crediter_aussi?.numero, facture.numero);
    });
  });

  it("un avoir après le remplacement porte sur la facture neuve, dans ses limites ; la première n'a plus rien", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      await renommer(db, pme);
      const r = await remplacer(db, s.operateur, facture.id);
      const n = r.nouvelle!.facture_id;
      const g = await unAvoir(db, s.operateur, n, "Remise accordée après coup", 5);
      assert.equal(mm(g.montant_ht), -5_000);
      assert.equal(await solde(db, pme), mm(-g.montant_ttc));
      assert.match(
        await refuse(db, s.operateur, facture.id, { suite: "geste" }),
        /^refus\.avoir\.depasse_le_reste/,
      );
      assert.equal(await refuse(db, s.operateur, n), "refus.remplacement.deja_credite");
    });
  });

  it("une facture neuve encore fausse se remplace à son tour", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      await renommer(db, pme);
      const r1 = await remplacer(db, s.operateur, facture.id);
      const n1 = await lire(db, r1.nouvelle!.facture_id);
      await db.query(
        "update identity.organizations set name = 'Atelier Bien Écrit' where id = $1",
        [pme.tenant],
      );
      const r2 = await remplacer(db, s.operateur, n1.id);
      const n2 = await verifier(db, pme, n1, r2);
      assert.equal(n2.nom, "Atelier Bien Écrit");
      assert.equal(await solde(db, pme), 0);
    });
  });

  it("le double clic ne remplace qu'une fois", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      await renommer(db, pme);
      const r = await remplacer(db, s.operateur, facture.id);
      assert.equal(
        await refuse(db, s.operateur, facture.id),
        `refus.remplacement.deja_fait?numero=${r.nouvelle!.numero}`,
      );
      const { rows } = await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.factures where licence_id = $1",
        [pme.licence],
      );
      assert.equal(rows[0]!.n, 3, "la première, son avoir, la neuve");
    });
  });

  it("les refus se disent avant d'émettre : rien à corriger, période finie, déjà crédité, hors de l'offre, réservé à la tour", async () => {
    await aBlanc(async (db) => {
      const { s, pme, fin, facture } = await unMonde(db);
      const non = (choix: Choix = {}) => refuse(db, s.operateur, facture.id, choix);
      assert.equal(await non(), "refus.remplacement.rien_a_corriger");
      assert.equal(await non({ correction: { places: -1 } }), "refus.remplacement.hors_offre");
      assert.match(await non({ correction: { offre: "inconnue" } }), /^refus\./);
      await renommer(db, pme);
      assert.equal(
        await auJourDeLaPlateforme(db, fin, () => non()),
        "refus.remplacement.periode_terminee",
      );
      await enPersonne(db, pme.titulaire);
      for (const [sql, valeurs] of [
        [
          "select plateforme.avoir_emettre($1, 'Nom mal écrit', null, true, 'remplacee')",
          [facture.id],
        ],
        ["select plateforme.remplacement_lire($1, true, null)", [facture.id]],
      ] as const)
        assert.equal((await refus(db, sql, [...valeurs]))?.message, "refus.reserve.plateforme");
      await db.query("reset role");
      await db.query("savepoint credite");
      await unAvoir(db, s.operateur, facture.id, "Remise accordée après coup", 1);
      assert.equal(await non(), "refus.remplacement.deja_credite");
      await db.query("rollback to savepoint credite");
    });
  });

  it("le client reçoit un seul avis, qui nomme l'avoir et la facture neuve et dit que l'abonnement continue", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      await renommer(db, pme);
      await db.query("reset role");
      const { rows: avant } = await db.query<{ n: number }>(
        "select count(*)::int as n from notif.envois where destinataire = $1",
        [pme.titulaire],
      );
      const r = await remplacer(db, s.operateur, facture.id);
      const dits = await avis(db, pme.titulaire, "facture.remplacee.pme");
      assert.deepEqual(
        dits.map((x) => x.canal),
        ["app", "email"],
      );
      for (const { texte } of dits) {
        for (const numero of [r.numero, r.nouvelle!.numero, facture.numero])
          assert.match(texte, new RegExp(numero));
        assert.match(texte, /Votre abonnement continue\./);
        assert.doesNotMatch(texte, /\{\{|à régler/);
      }
      const { rows: apres } = await db.query<{ n: number }>(
        "select count(*)::int as n from notif.envois where destinataire = $1",
        [pme.titulaire],
      );
      assert.equal(apres[0]!.n - avant[0]!.n, 2, "aucun autre message");
      assert.equal((await laFamille(db, s.operateur, "periode_creditee")).length, 0);
    });
  });

  it("un avoir laisse l'abonnement courir sans facture neuve tant que personne ne la demande", async () => {
    await aBlanc(async (db) => {
      const { s, pme, fin, facture } = await unMonde(db);
      await unAvoir(db, s.operateur, facture.id, "Geste envers le client");
      const milieu = await plus(db, facture.du, "3 days");
      await passerLe(db, milieu);
      assert.equal(await due(db, pme.licence), null);
      assert.equal((await lire(db, facture.id)).fin, fin);
      const { rows } = await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.periodes_payees where licence_id = $1",
        [pme.licence],
      );
      assert.equal(rows[0]!.n, 1, "aucun robot ne refacture la période");
    });
  });
});
