/**
 * Les questions à Malica se comptent (décision du dirigeant, 31 décembre 2026).
 *
 * Chaque question se réserve avant l'appel payant, sur ce que son payeur a : le nombre de son offre, les
 * questions données par la tour, puis ses lots. Les nombres se lisent dans le réglage que l'épreuve pose
 * elle-même. Tout se passe dans une transaction annulée.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-questions-a-malica-se-comptent.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type { EtatDesQuestions, QuestionsDeLaTour } from "@malica/socle/ports/repositories";
import pg from "pg";

import { ClientEnFile } from "./client-en-file.ts";
import {
  decor,
  enPersonne,
  payerEnLigne,
  uneComptabilite,
  type Decor,
} from "./facturation/decor-de-facture.ts";
import { personnesDEssai } from "./personne-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ Client: ClientEnFile, connectionString: ADMIN, max: 1 }) : null;

type Solde = Exclude<EtatDesQuestions, { payeur: "plateforme" }>;

/** Ce que la tour règle dans l'épreuve : des nombres petits, tous différents. */
const REGLAGE = {
  parOffre: { basic: 0, solo: 2, team: 4, premium: 6 },
  essai: 1,
  comptabilite: 0,
  lots: [
    { questions: 3, prix_ht: "9.000" },
    { questions: 5, prix_ht: "12.500" },
  ],
};

async function dansUneTransaction(corps: (db: pg.PoolClient) => Promise<void>): Promise<void> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

const appeler = <T = unknown>(
  db: pg.PoolClient,
  qui: string,
  depot: string,
  methode: string,
  args: unknown[] = [],
): Promise<T> =>
  enPersonne(db, qui, async () => {
    await db.query("select set_config('malica.origine', 'serveur', true)");
    return (await executerRpc(db, { depot, methode, args }, "serveur")) as T;
  });

const regler = (db: pg.PoolClient, d: Decor, de: Partial<typeof REGLAGE> = {}) =>
  appeler(db, d.operateur, "tour", "reglerQuestions", [{ ...REGLAGE, ...de }, "Essai"]);
const solde = (db: pg.PoolClient, qui: string, tenant: string) =>
  appeler<Solde>(db, qui, "conseil", "questions", [tenant]);
const reserver = (db: pg.PoolClient, qui: string, tenant: string) =>
  appeler<string>(db, qui, "conseil", "reserverQuestion", [tenant]);
const clore = (db: pg.PoolClient, qui: string, question: string, issue: string) =>
  appeler(db, qui, "conseil", "cloreQuestion", [question, issue]);

async function poser(db: pg.PoolClient, qui: string, tenant: string, issue = "repondue") {
  await clore(db, qui, await reserver(db, qui, tenant), issue);
}

const origines = async (db: pg.PoolClient) =>
  (
    await db.query<{ origine: string }>(
      "select origine from facturation.questions order by posee_le, id",
    )
  ).rows.map((l) => l.origine);

describe("les questions à Malica se comptent", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("sont livrées avec les nombres et les prix décidés", async () => {
    await dansUneTransaction(async (db) => {
      const { rows } = await db.query<{ r: Record<string, unknown> }>(
        `select jsonb_build_object('par_offre', par_offre, 'essai', essai, 'comptabilite', comptabilite,
                                   'lots', lots) as r
           from plateforme.reglages_questions order by rang limit 1`,
      );
      assert.deepEqual(rows[0]!.r, {
        par_offre: { basic: 0, solo: 5, team: 10, premium: 15 },
        essai: 3,
        comptabilite: 0,
        lots: [
          { questions: 5, prix_ht: "12.000" },
          { questions: 10, prix_ht: "20.000" },
          { questions: 25, prix_ht: "45.000" },
          { questions: 50, prix_ht: "80.000" },
        ],
      });
    });
  });

  it("s'arrêtent au nombre de l'offre, et l'offre supérieure n'ajoute que la différence", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      await regler(db, d);
      await poser(db, d.titulaire, d.tenant);
      const s = await solde(db, d.titulaire, d.tenant);
      assert.equal(s.payeur, "societe");
      assert.deepEqual([s.restantes, s.sur, s.parMois, s.essai, s.lots], [1, 2, 2, false, true]);
      assert.ok(s.reprise?.endsWith("-01"));
      assert.deepEqual(
        s.offres?.map((o) => o.questions),
        [2, 4, 6],
      );
      await poser(db, d.titulaire, d.tenant);
      await assert.rejects(reserver(db, d.titulaire, d.tenant), /refus\.questions\.epuisees/);

      // La tour monte le nombre : effet immédiat, sans rendre ce qui est déjà utilisé.
      await regler(db, d, { parOffre: { ...REGLAGE.parOffre, solo: 3 } });
      assert.equal((await solde(db, d.titulaire, d.tenant)).restantes, 1);
    });
  });

  it("sont fermées à une offre dont le nombre est zéro, sans lot à vendre", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "basic");
      await regler(db, d);
      const s = await solde(db, d.titulaire, d.tenant);
      assert.deepEqual([s.restantes, s.sur, s.reprise, s.lots], [0, 0, null, false]);
      await assert.rejects(reserver(db, d.titulaire, d.tenant), /refus\.questions\.fermees_offre/);
      await assert.rejects(
        appeler(db, d.titulaire, "facturation", "acheterLotDeQuestions", [3, d.tenant]),
        /refus\.questions\.lots_fermes/,
      );
    });
  });

  it("une panne rend la question, une coupure aussi ; une précision est gratuite, avec une limite", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      await regler(db, d);
      await poser(db, d.titulaire, d.tenant, "rendue");
      assert.equal((await solde(db, d.titulaire, d.tenant)).restantes, 2);

      // Réservée, elle est prise ; un quart d'heure sans fin, elle se rend d'elle-même.
      await reserver(db, d.titulaire, d.tenant);
      assert.equal((await solde(db, d.titulaire, d.tenant)).restantes, 1);
      await db.query(
        `insert into facturation.questions (tenant_id, licence_id, personne, periode, origine, posee_le)
         select tenant_id, licence_id, personne, periode, origine, now() - interval '16 minutes'
           from facturation.questions limit 1`,
      );
      assert.equal((await solde(db, d.titulaire, d.tenant)).restantes, 1);

      await poser(db, d.titulaire, d.tenant, "precision");
      await poser(db, d.titulaire, d.tenant, "precision");
      assert.equal((await solde(db, d.titulaire, d.tenant)).restantes, 1);
      // Autant de précisions que de questions ce mois : la suivante compte.
      await poser(db, d.titulaire, d.tenant, "precision");
      assert.equal((await solde(db, d.titulaire, d.tenant)).restantes, 0);
    });
  });

  it("l'essai donne son nombre en tout, et l'offre donnée passe avant lui", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "basic");
      await regler(db, d);
      await db.query(
        `insert into facturation.essais (licence_id, debut, jours, reglage_id)
         select $1, current_date - 40, 60, r.id from plateforme.reglages_abonnement r limit 1`,
        [d.licence],
      );
      let s = await solde(db, d.titulaire, d.tenant);
      assert.deepEqual([s.restantes, s.sur, s.essai, s.reprise, s.lots], [1, 1, true, null, false]);
      // Posée le mois dernier : elle compte toujours.
      await db.query(
        `insert into facturation.questions (tenant_id, licence_id, personne, periode, origine)
         values ($1, $2, $3, (date_trunc('month', current_date) - interval '1 month')::date, 'essai')`,
        [d.tenant, d.licence, d.titulaire],
      );
      s = await solde(db, d.titulaire, d.tenant);
      assert.deepEqual([s.restantes, s.sur], [0, 1]);
      await assert.rejects(reserver(db, d.titulaire, d.tenant), /refus\.questions\.epuisees/);

      await db.query(
        `insert into facturation.periodes_offertes
           (licence_id, du, au_exclu, offre_code, motif, accorde_par, nature)
         values ($1, current_date, current_date + 30, 'team', 'Essai', $2, 'package')`,
        [d.licence, d.operateur],
      );
      s = await solde(db, d.titulaire, d.tenant);
      assert.deepEqual([s.restantes, s.sur, s.essai], [4, 4, false]);
    });
  });

  it("la tour donne le nombre qu'elle veut, une fois ou chaque mois, et l'arrête", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "basic");
      await regler(db, d);
      const donner = (nombre: number, chaqueMois: boolean) =>
        appeler(db, d.operateur, "tour", "donnerQuestions", [
          d.tenant,
          nombre,
          chaqueMois,
          "Geste",
        ]);
      await donner(1, false);
      await donner(2, true);
      let s = await solde(db, d.titulaire, d.tenant);
      assert.deepEqual([s.restantes, s.sur, s.parMois], [3, 3, 2]);
      await poser(db, d.titulaire, d.tenant);

      const tour = await appeler<QuestionsDeLaTour>(db, d.operateur, "tour", "questions");
      const mensuel = tour.dons.find((x) => x.chaque_mois)!;
      // Ce qui revient chaque mois se prend avant ce qui est donné une fois.
      assert.equal(mensuel.utilisees, 1);
      await appeler(db, d.operateur, "tour", "arreterDonDeQuestions", [mensuel.id, "Fini"]);
      s = await solde(db, d.titulaire, d.tenant);
      assert.deepEqual([s.restantes, s.sur, s.parMois], [1, 2, 0]);

      await assert.rejects(donner(0, false), /refus\.saisie\.incomplete/);
      for (const geste of [
        ["donnerQuestions", [d.tenant, 5, false, "x"]],
        ["reglerQuestions", [REGLAGE, "x"]],
        ["questions", []],
        ["arreterDonDeQuestions", [mensuel.id, "x"]],
      ] as const) {
        await assert.rejects(
          appeler(db, d.titulaire, "tour", geste[0], [...geste[1]]),
          /refus\.reserve\.plateforme/,
          geste[0],
        );
      }
    });
  });

  it("une comptabilité paie les siennes, même sur le dossier d'un client", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      const c = await uneComptabilite(db, d);
      await regler(db, d);
      for (const dossier of [c.cabinet, d.tenant]) {
        assert.equal((await solde(db, c.expert, dossier)).payeur, "comptabilite");
        await assert.rejects(
          reserver(db, c.expert, dossier),
          /refus\.questions\.fermees_comptabilite/,
        );
      }
      await regler(db, d, { comptabilite: 2 });
      await poser(db, c.expert, d.tenant);
      await poser(db, c.expert, c.cabinet);
      await assert.rejects(reserver(db, c.expert, c.cabinet), /refus\.questions\.epuisees/);
      assert.equal((await solde(db, d.titulaire, d.tenant)).restantes, 2);

      await appeler(db, d.operateur, "tour", "donnerQuestions", [c.cabinet, 1, false, "Geste"]);
      assert.equal((await solde(db, c.expert, d.tenant)).restantes, 1);
    });
  });

  it("un lot s'achète, se paie, se facture et se prend en dernier, sans devenir des lectures", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      await regler(db, d);
      const lots = () =>
        appeler<{ lots: unknown[]; miens: { payee: boolean; restantes: number }[] }>(
          db,
          d.titulaire,
          "facturation",
          "lotsDeQuestions",
          [d.tenant],
        );
      assert.deepEqual((await lots()).lots, REGLAGE.lots);
      const achat = await appeler<{
        paiement: { paiement_id: string; montant_ht: string; libelle: string };
      }>(db, d.titulaire, "facturation", "acheterLotDeQuestions", [3, d.tenant]);
      assert.equal(Number(achat.paiement.montant_ht), 9);
      assert.match(achat.paiement.libelle, /3 questions à Malica/);
      // Pas encore payé : il ne sert pas.
      assert.equal((await solde(db, d.titulaire, d.tenant)).restantes, 2);
      assert.equal((await lots()).miens[0]?.payee, false);

      await payerEnLigne(db, d.titulaire, achat.paiement.paiement_id);
      const { rows: paye } = await db.query<{ detail: { unite: string }; ligne: string }>(
        `select facturation.detail_du_paiement($1) as detail,
                (select l.libelle from facturation.facture_lignes l
                   join facturation.facture_recharges fr on fr.facture_id = l.facture_id limit 1) as ligne`,
        [achat.paiement.paiement_id],
      );
      assert.equal(paye[0]!.detail.unite, "questions");
      assert.match(paye[0]!.ligne, /3 questions à Malica/);
      const { rows: avis } = await db.query<{ code: string }>(
        "select code from notif.envois where destinataire = $1 and code like 'facture.%' and canal = 'app'",
        [d.titulaire],
      );
      assert.deepEqual(avis, [{ code: "facture.questions.pme" }]);
      const { rows: lectures } = await db.query<{ n: number }>(
        "select facturation.recharge_disponible($1) as n",
        [d.licence],
      );
      assert.equal(lectures[0]!.n, 0);
      assert.deepEqual(
        await appeler(db, d.titulaire, "facturation", "mesRecharges", [d.tenant]),
        [],
      );

      for (let i = 0; i < 5; i += 1) await poser(db, d.titulaire, d.tenant);
      assert.deepEqual(await origines(db), ["offre", "offre", "recharge", "recharge", "recharge"]);
      await assert.rejects(reserver(db, d.titulaire, d.tenant), /refus\.questions\.epuisees/);
      assert.equal((await solde(db, d.titulaire, d.tenant)).sur, 5);
      await assert.rejects(
        appeler(db, d.titulaire, "facturation", "acheterLotDeQuestions", [4, d.tenant]),
        /refus\.recharge\.palier_inconnu/,
      );
    });
  });

  it("un lot jamais payé se retire", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      await regler(db, d);
      await appeler(db, d.titulaire, "facturation", "acheterLotDeQuestions", [3, d.tenant]);
      const { rows } = await db.query<{ id: string }>(
        "select id from facturation.recharges where nature = 'questions'",
      );
      await appeler(db, d.titulaire, "facturation", "retirerRecharge", [rows[0]!.id]);
      const r = await appeler<{ miens: unknown[] }>(
        db,
        d.titulaire,
        "facturation",
        "lotsDeQuestions",
        [d.tenant],
      );
      assert.deepEqual(r.miens, []);
    });
  });

  it("une licence suspendue ne pose plus de question, un étranger non plus", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      await regler(db, d);
      const intrus = randomUUID();
      await personnesDEssai(db, intrus);
      await assert.rejects(reserver(db, intrus, d.tenant), /refus\.introuvable\.organisation/);
      await assert.rejects(solde(db, intrus, d.tenant), /refus\.introuvable\.organisation/);
      await db.query(
        `update facturation.licences set statut = 'suspendue', suspendue_le = now(), motif_suspension = 'impaye'
          where id = $1`,
        [d.licence],
      );
      await assert.rejects(reserver(db, d.titulaire, d.tenant), /refus\.questions\.licence_fermee/);
    });
  });

  it("ne se réservent que par le serveur, et une question ne se clôt que par sa personne", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      await regler(db, d);
      await assert.rejects(
        enPersonne(db, d.titulaire, async () => {
          await db.query("select set_config('malica.origine', 'client', true)");
          await db.query("select public.question_reserver($1)", [d.tenant]);
        }),
        /refus\.reserve\.serveur/,
      );
      const q = await reserver(db, d.titulaire, d.tenant);
      await assert.rejects(clore(db, d.operateur, q, "rendue"), /refus\.introuvable\.question/);
    });
  });

  it("l'opérateur pose sans décompte ; la tour voit les questions du mois et leur coût", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      await regler(db, d);
      assert.deepEqual(await solde(db, d.operateur, d.tenant), { payeur: "plateforme" });
      await poser(db, d.operateur, d.tenant);
      const q = await reserver(db, d.titulaire, d.tenant);
      const cout = (agent: string, prix: number) =>
        db.query(
          `insert into agents.agent_runs (tenant_id, agent, model, sovereign, cost, status, created_by, created_at)
           values ($1, $2, 'essai', false, $3, 'ok', $4, clock_timestamp())`,
          [d.tenant, agent, prix, d.titulaire],
        );
      await cout("malica.assistant", 0.2);
      await cout("malica.assistant.conseil", 0.05);
      // La lecture d'une pièce n'est pas une question.
      await cout("malica.lecture.releve", 9);
      await clore(db, d.titulaire, q, "repondue");

      const t = await appeler<QuestionsDeLaTour>(db, d.operateur, "tour", "questions");
      const ligne = (o: string) => t.mois.find((x) => x.origine === o);
      assert.ok((ligne("offre")?.questions ?? 0) >= 1);
      assert.ok(Number(ligne("offre")?.cout) >= 0.25 && Number(ligne("offre")?.cout) < 9);
      assert.ok((ligne("plateforme")?.questions ?? 0) >= 1);
      assert.ok(Number(t.cout_par_question) > 0);
      assert.deepEqual(
        t.reglage.offres.map((o) => o.questions),
        [0, 2, 4, 6],
      );
    });
  });

  it("la tour refuse un réglage qui ne se tient pas", async () => {
    await dansUneTransaction(async (db) => {
      const d = await decor(db, "solo");
      for (const [de, refus] of [
        [{ parOffre: { basic: 0, solo: 2 } }, /refus\.questions\.reglage/],
        [{ parOffre: { ...REGLAGE.parOffre, solo: -1 } }, /refus\.questions\.reglage/],
        [{ essai: -1 }, /refus\.questions\.reglage/],
        [{ lots: [{ questions: 3, prix_ht: "0" }] }, /refus\.questions\.reglage/],
        [{ lots: [REGLAGE.lots[0]!, REGLAGE.lots[0]!] }, /refus\.questions\.reglage/],
      ] as const) {
        await assert.rejects(regler(db, d, de as Partial<typeof REGLAGE>), refus);
      }
      await regler(db, d, { lots: [] });
      assert.equal((await solde(db, d.titulaire, d.tenant)).lots, false);
    });
  });
});
