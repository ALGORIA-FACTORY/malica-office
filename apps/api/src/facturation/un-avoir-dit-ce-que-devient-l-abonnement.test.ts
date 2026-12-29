/**
 * Un avoir sur une période en cours dit ce que devient l'abonnement.
 *
 * La tour répond à deux questions en émettant l'avoir : l'erreur est-elle la nôtre, et, si la période
 * court encore, l'abonnement continue-t-il ? S'il s'arrête, l'avoir ne rend que les jours qui ne seront
 * pas servis, la période finit ce jour-là et rien d'autre ne se demande. Le timbre de l'avoir est à la
 * charge de l'émetteur ; celui de la facture annulée revient au client quand l'erreur est la nôtre.
 * Le client est prévenu une fois, avec ce qui lui revient et la date de fin.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-avoir-dit-ce-que-devient-l-abonnement.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { tour } from "../depots/tour.ts";

import {
  ADMIN,
  auJourDeLaPlateforme,
  demander,
  enPersonne,
  facturesDuTitulaire,
  jourDe,
  payer,
  pool,
} from "./decor-d-avance.ts";
import { enTour, refus, unAvoir, type Choix } from "./decor-d-un-avoir.ts";
import { due, passerLe, plus, unePmeAJour } from "./decor-des-avantages.ts";
import { aBlanc, laFamille } from "./decor-des-silences.ts";

const mm = (v: string | number) => Math.round(Number(v) * 1000);

interface Periode {
  id: string;
  du: string;
  fin: string;
  jours: number;
  prix: string;
}

async function laPeriode(db: pg.PoolClient, facture: string): Promise<Periode> {
  await db.query("reset role");
  const { rows } = await db.query<Periode>(
    `select id, du::text, fin_effective::text as fin, au_exclu - du as jours, prix_cycle_ht::text as prix
       from facturation.periodes_effectives_v where facture_id = $1`,
    [facture],
  );
  return rows[0]!;
}

/** Une PME qui a payé sa période, sa facture et sa période. */
async function unMonde(db: pg.PoolClient) {
  const { s, pme, fin } = await unePmeAJour(db);
  const facture = (await facturesDuTitulaire(db, pme.licence))[0]!;
  const { rows } = await db.query<{ ht: string; timbre: string; tarif: string; statut: string }>(
    `select f.montant_ht::text as ht, f.timbre::text as timbre,
            (select x.timbre::text from facturation.fiscalite_en_vigueur(facturation.jour_de_la_plateforme()) x) as tarif
       from facturation.factures f where f.id = $1`,
    [facture.id],
  );
  return {
    s,
    pme,
    fin,
    facture,
    ...rows[0]!,
    periode: await laPeriode(db, facture.id),
    jour: await jourDe(db),
  };
}

const refuse = async (
  db: pg.PoolClient,
  qui: string,
  facture: string,
  montant: number | null,
  choix: Choix,
) =>
  enTour(db, qui, async () => {
    const r = await refus(
      db,
      "select plateforme.avoir_emettre($1, 'Remise accordée après coup', $2::numeric, $3, $4, $5::date)",
      [facture, montant, choix.erreur ?? null, choix.suite ?? null, choix.arretLe ?? null],
    );
    assert.ok(r, "le refus attendu n'a pas eu lieu");
    return r.message;
  });

const statut = async (db: pg.PoolClient, licence: string) => {
  await db.query("reset role");
  return (
    await db.query<{ s: string }>("select statut as s from facturation.licences where id = $1", [
      licence,
    ])
  ).rows[0]!.s;
};

async function avis(db: pg.PoolClient, qui: string, code: string) {
  await db.query("reset role");
  const { rows } = await db.query<{ canal: string; texte: string }>(
    `select canal, concat_ws(' ', donnees ->> 'titre', donnees ->> 'corps', titre_rendu, corps_rendu) as texte
       from notif.envois where destinataire = $1 and code = $2 order by canal`,
    [qui, code],
  );
  return rows;
}

const jj = (iso: string) => iso.split("-").reverse().join("/");

describe("un avoir dit ce que devient l'abonnement", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("sans les deux réponses, ou avec un jour hors de la période, rien n'est émis", async () => {
    await aBlanc(async (db) => {
      const { s, facture, periode, jour, ht } = await unMonde(db);
      const non = (montant: number | null, choix: Choix) =>
        refuse(db, s.operateur, facture.id, montant, choix);
      assert.equal(await non(1, { suite: "geste" }), "refus.avoir.erreur_non_dite");
      assert.equal(await non(1, { erreur: false }), "refus.avoir.suite_non_choisie");
      assert.equal(
        await non(1, { erreur: false, suite: "autre" }),
        "refus.avoir.suite_non_choisie",
      );
      const hors = /^refus\.avoir\.arret_hors_periode\?du=[\dF%]+&au=[\dF%]+$/;
      for (const arretLe of [null, await plus(db, jour, "-1 day"), periode.fin])
        assert.match(
          await non(1, { erreur: false, suite: "arret", arretLe }),
          hors,
          String(arretLe),
        );
      const apres = await plus(db, periode.du, "9 days");
      const trop = await auJourDeLaPlateforme(db, apres, () =>
        non(Number(ht), { erreur: true, suite: "arret", arretLe: apres }),
      );
      assert.match(
        trop,
        /^refus\.avoir\.depasse_les_jours_non_servis\?max=[\d.]+&devise=\w+$/,
        "les jours servis restent facturés",
      );
    });
  });

  it("arrêté le jour même, l'avoir rend les jours non servis, le dossier se ferme et rien n'est plus dû", async () => {
    await aBlanc(async (db) => {
      const { s, pme, fin, facture, periode } = await unMonde(db);
      const servis = 9;
      const jour = await plus(db, periode.du, `${servis} days`);
      const prevu = Math.round((mm(periode.prix) * (periode.jours - servis)) / periode.jours);
      const a = await auJourDeLaPlateforme(db, jour, async () => {
        const lu = await enTour(db, s.operateur, () => tour.creditALArret(db, facture.id, jour));
        assert.equal(mm(lu), prevu, "la tour lit le montant avant d'émettre");
        return unAvoir(db, s.operateur, facture.id, "Contrat rompu d'un accord", null, {
          suite: "arret",
          arretLe: jour,
        });
      });
      assert.equal(mm(a.montant_ht), -prevu);
      assert.equal((await laPeriode(db, facture.id)).fin, jour, "la période finit ce jour");
      assert.equal(await statut(db, pme.licence), "resiliee");
      await passerLe(db, fin);
      assert.equal(await due(db, pme.licence), null, "aucun renouvellement");

      const lus = await avis(db, pme.titulaire, "facture.avoir.pme");
      assert.deepEqual(
        lus.map((x) => x.canal),
        ["app", "email"],
      );
      for (const { texte } of lus) {
        assert.match(texte, new RegExp(a.numero));
        assert.match(texte, new RegExp(`s'arrête le ${jj(jour)}`));
        assert.doesNotMatch(texte, /\{\{|à régler|à payer/);
      }
      assert.match(lus[1]!.texte, new RegExp(facture.numero), "le courriel nomme la facture");
    });
  });

  it("arrêté plus tard, l'abonnement sert jusque-là ; gardé par son titulaire, il se paie dès ce jour", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture, periode, jour } = await unMonde(db);
      const arretLe = await plus(db, jour, "5 days");
      await unAvoir(db, s.operateur, facture.id, "Contrat rompu d'un accord", null, {
        suite: "arret",
        arretLe,
      });
      assert.equal(await statut(db, pme.licence), "active");
      // Ce qui reste vaut les jours d'ici à l'arrêt, pas jusqu'au terme d'origine.
      const { rows } = await db.query<{ vnu: string; reste: string; r: number; n: number }>(
        `select v.vnu::text as vnu, facturation.credit_restant($2)::text as reste,
                v.jours_restants as r, v.jours_du_cycle as n
           from facturation.valeur_non_utilisee($1, $3::date) v`,
        [periode.id, facture.id, jour],
      );
      assert.equal(rows[0]!.r, 5);
      assert.equal(mm(rows[0]!.vnu), Math.round((mm(rows[0]!.reste) * rows[0]!.r) / rows[0]!.n));

      await db.query("savepoint fin");
      await passerLe(db, arretLe);
      assert.equal(await statut(db, pme.licence), "resiliee");
      await db.query("rollback to savepoint fin");

      await enPersonne(db, pme.titulaire);
      await db.query("select public.abonnement_resiliation_annuler($1)", [pme.tenant]);
      await db.query("reset role");
      await passerLe(db, arretLe);
      assert.equal(await statut(db, pme.licence), "active");
      assert.equal((await due(db, pme.licence))?.du, arretLe, "la suite se paie dès l'arrêt");
    });
  });

  it("arrêté avant d'avoir servi, puis repris le même jour : la nouvelle facture naît au paiement", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture, periode, jour, ht, tarif } = await unMonde(db);
      assert.equal(periode.du, jour, "la période commence aujourd'hui");
      const a = await unAvoir(db, s.operateur, facture.id, "Facture établie par erreur", null, {
        erreur: true,
        suite: "arret",
        arretLe: jour,
      });
      assert.equal(mm(a.montant_ht), -mm(ht), "aucun jour servi : toute la facture");
      await enPersonne(db, pme.titulaire);
      await db.query("select public.abonnement_reactiver($1)", [pme.tenant]);
      await db.query("reset role");
      const { rows } = await db.query<{ id: string }>(
        `select p.id from facturation.paiements_en_ligne p
           join facturation.demande_due_ouverte($1) o on o.demande_id = p.montee_demandee_id`,
        [pme.licence],
      );
      // Le solde couvre tout le prix quand le timbre d'origine est rendu : rien à payer en plus.
      if (rows[0]) await payer(db, pme, rows[0].id);
      const factures = (await facturesDuTitulaire(db, pme.licence)).filter(
        (f) => f.id !== facture.id && f.id !== a.avoir_id,
      );
      assert.equal(factures.length, 1, `une facture neuve (timbre ${tarif})`);
      assert.equal((await laPeriode(db, factures[0]!.id)).du, jour);
      assert.equal(await statut(db, pme.licence), "active");
    });
  });

  it("un geste laisse l'abonnement courir, et l'avis le dit", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture, periode } = await unMonde(db);
      await unAvoir(db, s.operateur, facture.id, "Remise accordée après coup", 5);
      assert.equal(await statut(db, pme.licence), "active");
      assert.equal((await laPeriode(db, facture.id)).fin, periode.fin);
      for (const { texte } of await avis(db, pme.titulaire, "facture.avoir.pme"))
        assert.match(texte, /Votre abonnement continue\./);
    });
  });

  it("chaque avoir, même partiel, déclare un timbre au tarif du jour, sans toucher son total", async () => {
    await aBlanc(async (db) => {
      const { s, facture, tarif } = await unMonde(db);
      for (const raison of ["Première remise accordée", "Seconde remise accordée"])
        await unAvoir(db, s.operateur, facture.id, raison, 1);
      const { rows } = await db.query<{ declare: string; timbre: string; ecart: string }>(
        `select m.timbre_declare::text as declare, f.timbre::text as timbre,
                (f.montant_ttc::numeric - f.montant_ht::numeric - f.montant_tva::numeric)::text as ecart
           from facturation.avoirs_manuels m join facturation.factures f on f.id = m.avoir_id
          where m.origine_id = $1`,
        [facture.id],
      );
      assert.equal(rows.length, 2);
      assert.ok(mm(tarif) > 0);
      for (const r of rows)
        assert.deepEqual([mm(r.declare), mm(r.timbre), mm(r.ecart)], [mm(tarif), 0, 0]);
      const { rows: e } = await enTour(db, s.operateur, () =>
        db.query<{ a: Record<string, unknown> }>(
          `select facturation.entete_de_facture(avoir_id) -> 'avoir' as a
             from facturation.avoirs_manuels where origine_id = $1 limit 1`,
          [facture.id],
        ),
      );
      assert.equal(e[0]!.a["origine_numero"], facture.numero);
      assert.match(String(e[0]!.a["origine_le"]), /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(mm(e[0]!.a["timbre_declare"] as string), mm(tarif));
    });
  });

  it("le timbre de la facture annulée revient au client quand l'erreur est la nôtre, une fois, à la fin", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture, timbre } = await unMonde(db);
      const solde = async () => {
        await db.query("reset role");
        const { rows } = await db.query<{ s: string }>(
          "select facturation.solde_crediteur($1)::text as s",
          [pme.licence],
        );
        return mm(rows[0]!.s);
      };
      assert.ok(mm(timbre) > 0);
      await db.query("savepoint essai");
      const sans = await unAvoir(db, s.operateur, facture.id, "Le client a changé d'avis");
      assert.equal(await solde(), mm(-sans.montant_ttc), "l'erreur n'est pas la nôtre");
      await db.query("rollback to savepoint essai");

      const a1 = await unAvoir(db, s.operateur, facture.id, "Prix mal établi par nous", 5, {
        erreur: true,
      });
      assert.equal(await solde(), mm(-a1.montant_ttc), "la facture vaut encore quelque chose");
      const a2 = await unAvoir(db, s.operateur, facture.id, "Facture établie par erreur");
      assert.equal(await solde(), mm(-a1.montant_ttc) + mm(-a2.montant_ttc) + mm(timbre));
    });
  });

  it("une période montée puis arrêtée rend aussi ce qu'elle devait à la facture d'avant", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture, jour } = await unMonde(db);
      const d = await demander(db, pme, "team");
      await payer(db, pme, d.paiement!.paiement_id);
      const montee = (await facturesDuTitulaire(db, pme.licence)).find((f) => f.id !== facture.id)!;
      const { rows } = await db.query<{ ht: string; deduit: string; prix: string }>(
        `select f.montant_ht::text as ht, p.deduction_ht::text as deduit, p.prix_cycle_ht::text as prix
           from facturation.periodes_payees p join facturation.factures f on f.id = p.facture_id
          where p.facture_id = $1`,
        [montee.id],
      );
      const r = rows[0]!;
      assert.ok(mm(r.deduit) > 0, "le mois déjà payé s'est déduit");
      const a = await unAvoir(db, s.operateur, montee.id, "Montée faite par erreur", null, {
        erreur: true,
        suite: "arret",
        arretLe: jour,
      });
      assert.equal(mm(a.montant_ht), -mm(r.ht), "aucun jour servi : toute la facture");
      assert.equal(a.a_crediter_aussi?.numero, facture.numero);
      assert.equal(mm(a.a_crediter_aussi!.montant_ht), mm(r.deduit));
      const b = await unAvoir(
        db,
        s.operateur,
        facture.id,
        "Montée faite par erreur",
        Number(a.a_crediter_aussi!.montant_ht),
        { erreur: true, suite: null },
      );
      assert.equal(mm(b.montant_ht) + mm(a.montant_ht), -mm(r.prix), "tout le prix du cycle");
    });
  });

  it("un avoir total émis sans ce choix attend la tour, qui garde ou arrête l'abonnement", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture, periode, jour } = await unMonde(db);
      const a = await unAvoir(db, s.operateur, facture.id, "Facture établie par erreur");
      const lignes = async () =>
        (await laFamille(db, s.operateur, "periode_creditee")).filter(
          (l) => l.objet_id === a.avoir_id,
        );
      assert.equal((await lignes()).length, 0, "le choix est dit : rien n'attend");
      // Les avoirs d'avant n'ont pas dit leur suite : aucune porte n'écrit cet état.
      await db.query(
        "alter table facturation.avoirs_suites disable trigger avoirs_suites_ne_se_reecrivent_pas",
      );
      await db.query("delete from facturation.avoirs_suites where avoir_id = $1", [a.avoir_id]);
      await db.query(
        "alter table facturation.avoirs_suites enable trigger avoirs_suites_ne_se_reecrivent_pas",
      );
      assert.equal((await lignes()).length, 1);

      await db.query("savepoint choix");
      await enTour(db, s.operateur, () =>
        tour.avoirSuiteDire(db, a.avoir_id, "geste", null, "Le client garde son dossier"),
      );
      assert.equal((await lignes()).length, 0);
      assert.equal((await laPeriode(db, facture.id)).fin, periode.fin);
      await db.query("rollback to savepoint choix");

      await enTour(db, s.operateur, () =>
        tour.avoirSuiteDire(db, a.avoir_id, "arret", jour, "Le contrat a pris fin"),
      );
      assert.equal((await lignes()).length, 0);
      assert.equal((await laPeriode(db, facture.id)).fin, jour);
      assert.equal(await statut(db, pme.licence), "resiliee");
    });
  });

  it("l'écran de la tour sait quelle facture court encore, et jusqu'à quand", async () => {
    await aBlanc(async (db) => {
      const { s, facture, periode, jour } = await unMonde(db);
      const lire = async () =>
        (await enTour(db, s.operateur, () => tour.facturesEmises(db))).find(
          (f) => f["facture_id"] === facture.id,
        )!;
      const f = await lire();
      assert.equal(f["en_cours_du"], jour);
      assert.equal(f["en_cours_au"], await plus(db, periode.fin, "-1 day"));
      await auJourDeLaPlateforme(db, periode.fin, async () => {
        assert.equal((await lire())["en_cours_du"], null);
      });
      await enPersonne(db, s.intrus);
      const r = await refus(db, "select plateforme.credit_a_l_arret($1, $2::date)", [
        facture.id,
        jour,
      ]);
      await db.query("reset role");
      assert.equal(r!.message, "refus.reserve.plateforme");
      assert.ok(await enTour(db, s.operateur, () => facturation.mesFactures(db)));
    });
  });
});
