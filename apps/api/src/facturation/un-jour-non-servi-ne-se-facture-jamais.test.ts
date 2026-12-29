/**
 * Un jour non servi ne se facture jamais ; une résiliation a sa porte ; une réactivation repart
 * d'une ancre neuve (recette du 28 novembre 2026, lot C, point 2).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Mesuré à la recette, licence Solo payée d'avance sur [1er décembre, 1er janvier) :
 *
 *   - résiliée le 2 décembre (écriture directe : aucune fonction ne posait `statut = 'resiliee'`),
 *     réactivée le 6 janvier : la base [1er janvier, 1er février) était facturée EN ENTIER à la
 *     réactivation, cinq jours de résiliation compris (+21,452 HT face aux jours servis, dont
 *     3,065 HT de jours non servis facturés après l'arrêt) ;
 *   - suspendue sept jours : l'échéance suivante se facturait comme si rien n'était arrivé.
 *
 * Règle (CEO, 28 novembre 2026) : un jour non servi — suspendu, résilié — n'est jamais facturé
 * APRÈS l'arrêt ; une réactivation repart d'une ancre neuve, sans jour double ni trou. Ce que la
 * licence avait déjà payé d'avance avant l'arrêt n'est ni remboursé ni avoiré ici : c'est une
 * décision commerciale (prolonger la période, créditer, rembourser), laissée au CEO. La
 * résiliation prend effet à la fin de la période payée (CGV, art. 8), si bien qu'elle ne laisse
 * aucun jour payé non servi.
 *
 * Les dates simulées (le robot passe un jour à venir) ne se posent pas par `statut` : le
 * journal du service (`facturation.service_de_licence`) reçoit les arrêts et reprises datés,
 * comme le fait le déclencheur du statut à la date du jour.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-jour-non-servi-ne-se-facture-jamais.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";

import { couvreDepuisLeDebutDuMois, decor, uneComptabilite } from "./decor-de-facture.ts";

import {
  ADMIN,
  pool,
  aBlanc,
  auJourDeLaPlateforme,
  demander,
  payer,
  socle,
  regler,
  unePme,
  prix,
  jourDe,
  enPersonne,
  passer,
  passerEtPayer,
  payerLesDus,
  facturesDuTitulaire,
  type Pme,
  type Socle,
} from "./decor-d-avance.ts";

const ANCRES = ["2026-12-01", "2027-01-31", "2026-12-20"];

const ajouter = async (db: pg.PoolClient, d: string, n: number) =>
  (await db.query<{ d: string }>("select ($1::date + $2::int)::text as d", [d, n])).rows[0]!.d;
const mois = async (db: pg.PoolClient, d: string, n: number) =>
  (
    await db.query<{ d: string }>(
      "select ($1::date + make_interval(months => $2::int))::date::text as d",
      [d, n],
    )
  ).rows[0]!.d;

/** Un arrêt ou une reprise, datés : ce que le déclencheur du statut inscrit à la date du jour. */
async function evenement(
  db: pg.PoolClient,
  licence: string,
  le: string,
  cause: "suspension" | "resiliation" | "reprise" | "reactivation",
) {
  await db.query("reset role");
  await db.query(
    `insert into facturation.service_de_licence (licence_id, le, servie, cause)
     values ($1, $2::date, $3, $4)`,
    [licence, le, cause === "reprise" || cause === "reactivation", cause],
  );
}

async function nbFactures(db: pg.PoolClient, licence: string): Promise<number> {
  await db.query("reset role");
  return Number(
    (
      await db.query<{ n: string }>(
        "select count(*)::text as n from facturation.factures where licence_id = $1",
        [licence],
      )
    ).rows[0]!.n,
  );
}

/** Le robot passe `jour` (rien ne naît avant le paiement), puis la PME paie ce jour-là ce qu'il rend dû. */
async function tour(db: pg.PoolClient, licence: string, jour: string): Promise<void> {
  const avant = await nbFactures(db, licence);
  await passer(db, jour);
  assert.equal(await nbFactures(db, licence), avant, `[${jour}] aucune facture avant le paiement`);
  await auJourDeLaPlateforme(db, jour, () => payerLesDus(db));
}

interface Couverture {
  /** Chaque jour couvert, avec le nombre de factures qui le couvrent. */
  parJour: Map<string, number>;
  /** Idem sans la première facture (celle d'avant l'arrêt, payée d'avance). */
  apresLArret: Map<string, number>;
  premiere: { couvre_du: string; couvre_au: string };
  fin: string;
}

async function couverture(db: pg.PoolClient, licence: string): Promise<Couverture> {
  await db.query("reset role");
  const f = await facturesDuTitulaire(db, licence);
  assert.ok(f.length >= 1, "au moins la première facture");
  const parJour = new Map<string, number>();
  const apresLArret = new Map<string, number>();
  for (const [i, x] of f.entries()) {
    const { rows } = await db.query<{ j: string }>(
      "select j::date::text as j from generate_series($1::date, $2::date - 1, interval '1 day') j",
      [x.couvre_du, x.couvre_au],
    );
    for (const { j } of rows) {
      parJour.set(j, (parJour.get(j) ?? 0) + 1);
      if (i > 0) apresLArret.set(j, (apresLArret.get(j) ?? 0) + 1);
    }
  }
  const fin = f.reduce((m, x) => (x.couvre_au > m ? x.couvre_au : m), f[0]!.couvre_au);
  return { parJour, apresLArret, premiere: f[0]!, fin };
}

/**
 * Les trois invariants : aucun jour couvert deux fois ; aucun jour servi sans facture entre
 * l'ancre et la fin de ce qui est facturé ; aucun jour non servi facturé par une facture
 * d'APRÈS l'arrêt.
 */
async function jugerLaCouverture(
  db: pg.PoolClient,
  licence: string,
  ancre: string,
  nonServis: Array<[string, string]>,
  etiquette: string,
) {
  const c = await couverture(db, licence);
  const nonServi = (j: string) => nonServis.some(([du, au]) => j >= du && j < au);
  for (const [j, n] of c.parJour) assert.equal(n, 1, `[${etiquette}] ${j} couvert ${n} fois`);
  for (const [j] of c.apresLArret) {
    assert.ok(!nonServi(j), `[${etiquette}] ${j} non servi, facturé après l'arrêt`);
  }
  let j = ancre;
  while (j < c.fin) {
    if (!nonServi(j)) assert.ok(c.parJour.has(j), `[${etiquette}] ${j} servi sans facture (trou)`);
    j = await ajouter(db, j, 1);
  }
}

async function unePmeSolo(
  db: pg.PoolClient,
  ancre?: string,
): Promise<{ s: Socle; p: Pme; jour: string }> {
  const s = await socle(db);
  const jour = await jourDe(db);
  const p = await unePme(db, ancre ?? jour, "solo");
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  await regler(db, s, "pme", true);
  return { s, p, jour };
}

describe("un jour non servi ne se facture jamais", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("résiliée puis réactivée, chaque jour d'arrêt de chaque échéance : la réactivation repart d'une ancre neuve", async () => {
    const echecs: string[] = [];
    for (const ancre of ANCRES) {
      for (let k = 1; k < 28; k++) {
        await aBlanc(async (db) => {
          try {
            const { p } = await unePmeSolo(db, ancre);
            const e1 = await mois(db, ancre, 1);
            const arret = await ajouter(db, ancre, k);
            const reprise = await ajouter(db, e1, 5);
            await tour(db, p.licence, ancre);
            await evenement(db, p.licence, arret, "resiliation");
            await tour(db, p.licence, arret);
            await tour(db, p.licence, e1);
            await evenement(db, p.licence, reprise, "reactivation");
            await tour(db, p.licence, reprise);

            const f = await facturesDuTitulaire(db, p.licence);
            assert.equal(f.length, 2, "deux factures : l'avance, puis la réactivation");
            assert.equal(
              f[1]!.couvre_du,
              reprise,
              "la facture de réactivation commence le jour de la réactivation",
            );
            assert.equal(f[1]!.couvre_au, await mois(db, reprise, 1), "elle couvre un mois entier");
            assert.equal(
              Number(f[1]!.montant_ht),
              await prix(db, "solo", ancre),
              "au prix de l'offre, sans prorata",
            );
            await jugerLaCouverture(db, p.licence, ancre, [[arret, reprise]], `${ancre} +${k}`);
          } catch (e) {
            echecs.push(`${ancre} +${k} : ${(e as Error).message.split("\n")[0]}`);
          }
        });
      }
    }
    assert.deepEqual(echecs, [], `${echecs.length} cas en défaut`);
  });

  it("suspendue sept jours, chaque jour d'arrêt de chaque échéance : jamais un jour suspendu facturé après l'arrêt", async () => {
    const echecs: string[] = [];
    for (const ancre of ANCRES) {
      for (let k = 1; k < 28; k++) {
        await aBlanc(async (db) => {
          try {
            const { p } = await unePmeSolo(db, ancre);
            const e1 = await mois(db, ancre, 1);
            const arret = await ajouter(db, ancre, k);
            const reprise = await ajouter(db, arret, 7);
            await tour(db, p.licence, ancre);
            await evenement(db, p.licence, arret, "suspension");
            await tour(db, p.licence, arret);
            // Le robot passe les jours dans l'ordre : l'échéance avant la reprise, ou après.
            if (e1 < reprise) await tour(db, p.licence, e1);
            await evenement(db, p.licence, reprise, "reprise");
            await tour(db, p.licence, reprise);
            if (e1 > reprise) await tour(db, p.licence, e1);

            const f = await facturesDuTitulaire(db, p.licence);
            assert.equal(f.length, 2, "l'avance, puis la période qui suit la reprise");
            if (reprise <= e1) {
              // La période payée court sur la reprise : l'échéance suivante garde l'ancre.
              assert.equal(f[1]!.couvre_du, e1, "le renouvellement garde son échéance");
            } else {
              // La suspension a enjambé l'échéance : la facture repart du jour de la reprise.
              assert.equal(f[1]!.couvre_du, reprise, "la facture repart de la reprise");
              assert.equal(f[1]!.couvre_au, await mois(db, reprise, 1));
            }
            await jugerLaCouverture(db, p.licence, ancre, [[arret, reprise]], `${ancre} +${k}`);
          } catch (e) {
            echecs.push(`${ancre} +${k} : ${(e as Error).message.split("\n")[0]}`);
          }
        });
      }
    }
    assert.deepEqual(echecs, [], `${echecs.length} cas en défaut`);
  });

  it("le statut inscrit lui-même l'arrêt et la reprise, à la date du jour (suspension de la tour)", async () => {
    await aBlanc(async (db) => {
      const { s, p, jour } = await unePmeSolo(db);
      await enPersonne(db, s.operateur);
      await db.query("select plateforme.suspendre($1, 'recette', 'x')", [p.licence]);
      await db.query("reset role");
      const { rows: a } = await db.query<{ le: string; servie: boolean; cause: string }>(
        "select le::text, servie, cause from facturation.service_de_licence where licence_id = $1 order by rang",
        [p.licence],
      );
      assert.deepEqual(a, [{ le: jour, servie: false, cause: "suspension" }]);
      await enPersonne(db, s.operateur);
      await db.query("select plateforme.reprendre($1, 'recette')", [p.licence]);
      await db.query("reset role");
      const { rows: b } = await db.query<{ le: string; servie: boolean; cause: string }>(
        "select le::text, servie, cause from facturation.service_de_licence where licence_id = $1 order by rang",
        [p.licence],
      );
      assert.deepEqual(b, [
        { le: jour, servie: false, cause: "suspension" },
        { le: jour, servie: true, cause: "reprise" },
      ]);
    });
  });

  it("la porte de résiliation : le titulaire seul ; effet à la fin de la période payée ; annulable ; rien n'est rendu", async () => {
    await aBlanc(async (db) => {
      const { p, jour } = await unePmeSolo(db);
      await passerEtPayer(db, jour);
      const fin = await mois(db, jour, 1);

      // Un autre que le titulaire n'y touche pas : ni à la résiliation, ni à son annulation.
      const intrus = randomUUID();
      await personnesDEssai(db, intrus);
      for (const porte of ["abonnement_resilier", "abonnement_resiliation_annuler"]) {
        await enPersonne(db, intrus);
        await db.query("savepoint refus");
        await assert.rejects(
          db.query(`select public.${porte}($1)`, [p.tenant]),
          /refus\.reserve\.proprietaire_principal/,
        );
        await db.query("rollback to savepoint refus");
      }

      await enPersonne(db, p.titulaire);
      const { rows } = await db.query<{ r: { effet_le: string; immediate: boolean } }>(
        "select public.abonnement_resilier($1) as r",
        [p.tenant],
      );
      assert.equal(rows[0]!.r.effet_le, fin, "effet à la fin de la période payée");
      assert.equal(rows[0]!.r.immediate, false);
      const { rows: encore } = await db.query<{ r: { effet_le: string } }>(
        "select public.abonnement_resilier($1) as r",
        [p.tenant],
      );
      assert.equal(encore[0]!.r.effet_le, fin, "la demander deux fois ne change rien");
      await db.query("reset role");
      const { rows: l } = await db.query<{ statut: string }>(
        "select statut from facturation.licences where id = $1",
        [p.licence],
      );
      assert.equal(l[0]!.statut, "active", "la licence sert jusqu'à la fin de ce qu'elle a payé");
      assert.equal(await nbFactures(db, p.licence), 1, "aucun avoir, aucune facture de plus");

      // Se raviser avant l'effet : le renouvellement redevient dû.
      await enPersonne(db, p.titulaire);
      await db.query("select public.abonnement_resiliation_annuler($1)", [p.tenant]);
      await db.query("reset role");
      const { rows: apres } = await db.query<{ n: string }>(
        `select count(*)::text as n from facturation.resiliations
          where licence_id = $1 and statut = 'programmee'`,
        [p.licence],
      );
      assert.equal(apres[0]!.n, "0", "plus de résiliation programmée");
      await tour(db, p.licence, fin);
      assert.equal((await facturesDuTitulaire(db, p.licence)).length, 2, "renouvelé à l'échéance");
    });
  });

  it("résiliation à effet : à l'échéance la licence se ferme, plus rien n'est demandé ; la réactivation repart d'ici", async () => {
    await aBlanc(async (db) => {
      const { p, jour } = await unePmeSolo(db);
      await passerEtPayer(db, jour);
      const fin = await mois(db, jour, 1);
      await enPersonne(db, p.titulaire);
      await db.query("select public.abonnement_resilier($1)", [p.tenant]);
      await db.query("reset role");

      await tour(db, p.licence, fin);
      const { rows: l } = await db.query<{ statut: string }>(
        "select statut from facturation.licences where id = $1",
        [p.licence],
      );
      assert.equal(l[0]!.statut, "resiliee", "fermée à l'échéance");
      const plus = await mois(db, fin, 2);
      await tour(db, p.licence, plus);
      const f = await facturesDuTitulaire(db, p.licence);
      assert.equal(f.length, 1, "aucune facture après la fin de la période payée");
      assert.equal(f[0]!.couvre_au, fin);
      await jugerLaCouverture(db, p.licence, jour, [[fin, plus]], "résiliée à l'échéance");
    });
  });

  it("résiliation sans période payée : effet le jour même ; la réactivation du jour pose une demande neuve", async () => {
    await aBlanc(async (db) => {
      const { p, jour } = await unePmeSolo(db);
      await enPersonne(db, p.titulaire);
      const { rows } = await db.query<{ r: { effet_le: string; immediate: boolean } }>(
        "select public.abonnement_resilier($1) as r",
        [p.tenant],
      );
      assert.equal(rows[0]!.r.effet_le, jour);
      assert.equal(rows[0]!.r.immediate, true);
      await db.query("reset role");
      const { rows: l } = await db.query<{ statut: string }>(
        "select statut from facturation.licences where id = $1",
        [p.licence],
      );
      assert.equal(l[0]!.statut, "resiliee");

      await enPersonne(db, p.titulaire);
      await db.query("select public.abonnement_reactiver($1)", [p.tenant]);
      await db.query("reset role");
      const { rows: apres } = await db.query<{ statut: string }>(
        "select statut from facturation.licences where id = $1",
        [p.licence],
      );
      assert.equal(apres[0]!.statut, "active");
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");
      await passerEtPayer(db, jour);
      const f = await facturesDuTitulaire(db, p.licence);
      assert.equal(f.length, 1);
      assert.equal(f[0]!.couvre_du, jour, "l'ancre est le jour de la réactivation");
    });
  });

  it("une résiliation à effet attend la fin de l'année engagée", async () => {
    await aBlanc(async (db) => {
      const { p, jour } = await unePmeSolo(db);
      await db.query(
        `insert into facturation.engagements_annuels
           (licence_id, offre_code, du, au, prix_mensuel_ht, mois_offerts, montant_ht, souscrit_par)
         select $1, 'solo', $2::date, ($2::date + interval '1 year - 1 day')::date,
                (ref.offre_a('solo', $2::date)).prix_mensuel_ht, 2,
                (ref.offre_a('solo', $2::date)).prix_mensuel_ht * 10, $3`,
        [p.licence, jour, p.titulaire],
      );
      await enPersonne(db, p.titulaire);
      const { rows } = await db.query<{ r: { effet_le: string; immediate: boolean } }>(
        "select public.abonnement_resilier($1) as r",
        [p.tenant],
      );
      await db.query("reset role");
      const { rows: fin } = await db.query<{ d: string }>(
        "select ($1::date + interval '1 year')::date::text as d",
        [jour],
      );
      assert.equal(rows[0]!.r.effet_le, fin[0]!.d, "le lendemain du dernier jour de l'année");
      assert.equal(rows[0]!.r.immediate, false);
    });
  });

  it("la comptabilité ne paie pas non plus les jours non servis : le relevé coupe la ligne", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const c = await uneComptabilite(db, d);
      await couvreDepuisLeDebutDuMois(db, d, c, "solo");
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");
      const arret = await ajouter(db, d.mois, 10);
      const reprise = await ajouter(db, d.mois, 15);
      const lignes = async () => {
        await db.query("reset role");
        return (
          await db.query<{ jours: number; du: string }>(
            `select jours, du::text as du
               from facturation.lignes_a_facturer_cabinet($1, $2::date) order by du`,
            [c.cabinet, d.mois],
          )
        ).rows;
      };
      const avant = await lignes();
      assert.equal(avant.length, 1, "un mois sans arrêt : une ligne");
      await evenement(db, d.licence, arret, "suspension");
      await evenement(db, d.licence, reprise, "reprise");
      const apres = await lignes();
      assert.deepEqual(
        apres.map((l) => [l.du, l.jours]),
        [
          [d.mois, 10],
          [reprise, d.joursDuMois - 15],
        ],
        "cinq jours suspendus ne sont pas facturés au cabinet",
      );
    });
  });

  it("une montée demandée avant une résiliation se refuse, ou chaque jour qu'elle fait payer est servi", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const ancre = await jourDe(db);
      const p = await unePme(db, ancre, "solo");
      await passerEtPayer(db, ancre);
      const jour = await jourDe(db, 10);
      await auJourDeLaPlateforme(db, jour, async () => {
        const montee = await demander(db, p, "premium");
        assert.ok(montee.paiement, "la montée se paie");
        await enPersonne(db, p.titulaire);
        await db.query("select public.abonnement_resilier($1)", [p.tenant]);
        await db.query("reset role");

        // L'ordre inverse est déjà refusé ; le lien resté ouvert ne doit pas dire autre chose.
        await db.query("savepoint payer_la_montee");
        try {
          await enPersonne(db, p.titulaire);
          await db.query("select public.paiement_encore_du($1)", [montee.paiement!.paiement_id]);
          await payer(db, p, montee.paiement!.paiement_id);
        } catch (e) {
          await db.query("rollback to savepoint payer_la_montee");
          await db.query("reset role");
          assert.match((e as Error).message, /^refus\./, "un refus nommé, avant l'argent");
        }
      });
      await db.query("reset role");
      const { rows } = await db.query<{ arret: string | null; paye: string; solde: string }>(
        `select (select min(r.effet_le) from facturation.resiliations r
                  where r.licence_id = $1 and r.statut in ('programmee', 'appliquee'))::text as arret,
                (select max(f.couvre_au) from facturation.factures f
                  where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.avoir_de is null)::text as paye,
                facturation.solde_crediteur($1)::text as solde`,
        [p.licence],
      );
      const { arret, paye, solde } = rows[0]!;
      assert.ok(
        arret === null || arret >= paye || Number(solde) > 0,
        `payé jusqu'au ${paye}, service arrêté le ${arret} : des jours payés ne sont ni servis ni rendus`,
      );
    });
  });
});
