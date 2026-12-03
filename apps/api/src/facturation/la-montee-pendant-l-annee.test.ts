/**
 * La montée reste ouverte pendant l'année (décision du 12 novembre 2026, 7.5 ; recette du 11 novembre,
 * 3.6) — sous la règle simple du 28 novembre 2026 (R2, D4, D5).
 *
 * Une montée pendant l'année est une période NEUVE de douze mois : elle repart le jour de la demande,
 * au prix annuel de l'offre neuve, moins la valeur non utilisée de l'année en cours (floor((2·P·r+n)/(2·n))
 * sur le prix BRUT P de l'année qu'elle remplace). UNE facture, UN timbre ; la facture précédente reste
 * intacte ; la déduction est une LIGNE. La descente attend la fin de l'année. Les gestes passent par les
 * vraies portes, sous le dirigeant titulaire ; les prix viennent de la grille ; la valeur non utilisée est
 * recalculée ici sans le SQL (BigInt).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-montee-pendant-l-annee.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  changerDOffre,
  decor,
  enPersonne,
  millimes,
  monterLe,
  ouvrirLePerimetrePme,
  passerEtPayer,
  prix,
  souscrireLAnnee,
  type Decor,
} from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin isolation level repeatable read");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

const moisOfferts = async (db: pg.PoolClient) =>
  (
    await db.query<{ n: number }>(
      "select (public.abonnement_reglage() ->> 'annuel_mois_offerts')::int as n",
    )
  ).rows[0]!.n;

/** Le prix annuel HT d'une offre : (12 − offerts) mois au prix du jour, lus dans la grille. */
const prixAnnuel = async (db: pg.PoolClient, offre: string) =>
  (await prix(db, offre)) * (12 - (await moisOfferts(db)));

/** La valeur non utilisée (R2), en millièmes, recalculée sans le SQL : floor((2·P·r + n) / (2·n)). */
const vnu = (brut: number, restants: number, jours: number) => {
  const p = BigInt(Math.round(brut * 1000));
  return Number((2n * p * BigInt(restants) + BigInt(jours)) / (2n * BigInt(jours))) / 1000;
};

interface Periode {
  id: string;
  offre_code: string;
  du: string;
  au_exclu: string;
  annuelle: boolean;
  prix_cycle_ht: string;
  remplace_id: string | null;
  jours_restants: number | null;
  jours_du_cycle: number | null;
  deduction_ht: string;
  montant_ht: string;
  nb_lignes: number;
}

/** Les périodes payées de la licence, avec leur facture, dans l'ordre où elles ont été payées. */
async function periodes(db: pg.PoolClient, d: Decor): Promise<Periode[]> {
  const { rows } = await db.query<Periode>(
    `select p.id, p.offre_code, p.du::text, p.au_exclu::text, p.annuelle, p.prix_cycle_ht::text,
            p.remplace_id, p.jours_restants, p.jours_du_cycle, p.deduction_ht::text,
            f.montant_ht::text,
            (select count(*)::int from facturation.facture_lignes l where l.facture_id = f.id) as nb_lignes
       from facturation.periodes_payees p
       join facturation.factures f on f.id = p.facture_id
      where p.licence_id = $1
      order by p.cree_le`,
    [d.licence],
  );
  return rows;
}

/**
 * Une descente demandée pendant l'année n'est pas refusée : elle est programmée à la fin EFFECTIVE de
 * la période payée qui court aujourd'hui (règle 3), sans rien facturer ; la montée suivante l'annule.
 */
const descenteALaFinDeLAnnee = async (db: pg.PoolClient, d: Decor, offre: string) => {
  const { rows } = await db.query<{ fin: string }>(
    `select (facturation.periode_effective($1, plateforme.jour_de_la_plateforme())).fin_effective::text as fin`,
    [d.licence],
  );
  const avant = (await periodes(db, d)).length;
  await changerDOffre(db, d, offre);
  const { rows: prog } = await db.query<{ offre_code: string; effet_le: string }>(
    `select offre_code, effet_le::text from facturation.descentes_programmees
      where licence_id = $1 and statut = 'programmee'`,
    [d.licence],
  );
  assert.deepEqual(
    prog,
    [{ offre_code: offre, effet_le: rows[0]!.fin }],
    `${offre} : la descente attend la fin de l'année`,
  );
  assert.equal((await periodes(db, d)).length, avant, "ni période ni facture");
};

/** Une année payée aujourd'hui (la première période mensuelle, puis l'année par-dessus, D5). */
async function uneAnnee(db: pg.PoolClient, d: Decor) {
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, d.jour);
  await souscrireLAnnee(db, d);
}

describe("la montée pendant l'année", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le jour de l'année : la montée relance douze mois, au prix annuel de Premium, moins la valeur non utilisée", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await uneAnnee(db, d);
      const [annee0] = (await periodes(db, d)).slice(-1);
      assert.ok(annee0!.annuelle, "l'année est payée");

      await descenteALaFinDeLAnnee(db, d, "basic");
      await monterLe(db, d, "premium", d.jour);
      await descenteALaFinDeLAnnee(db, d, "team");

      const toutes = await periodes(db, d);
      const montee = toutes[toutes.length - 1]!;
      assert.equal(montee.annuelle, true, "la montée relance une année");
      assert.equal(montee.offre_code, "premium");
      assert.equal(montee.remplace_id, annee0!.id, "elle remplace l'année en cours (R2)");
      assert.equal(montee.du, d.jour, "elle repart le jour de la demande");
      // Le jour même : r = n, la valeur non utilisée est l'année entière déjà payée (BRUT).
      const n = montee.jours_du_cycle!;
      assert.equal(montee.jours_restants, n);
      const deduit = vnu(Number(annee0!.prix_cycle_ht), n, n);
      assert.equal(Number(montee.deduction_ht), deduit);
      assert.equal(
        Number(montee.montant_ht),
        millimes((await prixAnnuel(db, "premium")) - deduit),
        "un cycle annuel de Premium moins la valeur non utilisée de l'année Solo",
      );
      assert.ok(montee.nb_lignes >= 2, "la déduction est une ligne de la facture");
      // L'année précédente reste intacte (R7) : même facture, même montant.
      assert.equal(toutes.length, 3, "mensuel, année, montée : une facture par paiement");
      assert.equal(toutes[1]!.montant_ht, annee0!.montant_ht);

      const etat = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ r: { en_cours: { offre: string } } }>(
          "select public.mon_annuel($1) as r",
          [d.tenant],
        );
        return rows[0]!.r.en_cours;
      });
      assert.equal(etat.offre, "premium", "l'année est en Premium");
    });
  });

  it("pendant l'année : la montée le 92e jour repart d'une année neuve ; l'écart se déduit sur les jours qui restent", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await uneAnnee(db, d);
      const [annee0] = (await periodes(db, d)).slice(-1);
      const { rows: j } = await db.query<{ le: string }>("select ($1::date + 92)::text as le", [
        d.jour,
      ]);
      await monterLe(db, d, "premium", j[0]!.le);

      const toutes = await periodes(db, d);
      const montee = toutes[toutes.length - 1]!;
      assert.equal(montee.du, j[0]!.le, "l'année neuve repart ce jour-là");
      assert.equal(montee.remplace_id, annee0!.id);
      const n = montee.jours_du_cycle!;
      assert.equal(montee.jours_restants, n - 92, "92 jours consommés, le reste se déduit");
      const deduit = vnu(Number(annee0!.prix_cycle_ht), n - 92, n);
      assert.equal(Number(montee.deduction_ht), deduit);
      assert.equal(Number(montee.montant_ht), millimes((await prixAnnuel(db, "premium")) - deduit));
      // Aucun jour n'est couvert deux fois : l'année de départ s'arrête le jour de la montée.
      const { rows: eff } = await db.query<{ fin: string }>(
        "select fin_effective::text as fin from facturation.periodes_effectives_v where id = $1",
        [annee0!.id],
      );
      assert.equal(eff[0]!.fin, j[0]!.le);
      await descenteALaFinDeLAnnee(db, d, "team");
    });
  });

  it("pendant l'année, deux montées avant d'avoir réglé la première : « À régler » ne porte que la seconde, calculée sur l'année payée", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await uneAnnee(db, d);
      const [annee0] = (await periodes(db, d)).slice(-1);

      const premiere = await changerDOffre(db, d, "team");
      assert.ok(premiere);
      const seconde = await changerDOffre(db, d, "premium");
      assert.ok(seconde);

      // « À régler », tel que la page le lit : ni payé, ni remplacé. La première est remplacée (T08) ;
      // la seconde se chiffre sur l'année PAYÉE, jamais sur la première montée qui n'a rien payé.
      const ouverts = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ montant_ht: string; paiement_id: string }>(
          `select montant_ht::text, paiement_id::text from facturation.paiements_en_ligne_v
            where licence_id = $1 and etat not in ('paye', 'remplace')`,
          [d.licence],
        );
        return rows;
      });
      assert.equal(ouverts.length, 1, "aucun écart caché, aucun compté deux fois");
      assert.equal(ouverts[0]!.paiement_id, seconde.paiement_id);
      const n = Number(annee0!.jours_du_cycle ?? 0) || 365;
      assert.ok(n > 0);
      const { rows: devis } = await db.query<{ ht: string }>(
        "select (devis ->> 'ht') as ht from facturation.montees_demandees where id = (select montee_demandee_id from facturation.paiements_en_ligne where id = $1)",
        [seconde.paiement_id],
      );
      assert.equal(Number(ouverts[0]!.montant_ht), Number(devis[0]!.ht));
      assert.ok(
        Number(ouverts[0]!.montant_ht) > 0 &&
          Number(ouverts[0]!.montant_ht) < (await prixAnnuel(db, "premium")),
        "l'année Premium moins la valeur de l'année payée",
      );
    });
  });

  it("pendant l'année, la première montée déjà réglée : la seconde le même jour ne porte que son écart", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await uneAnnee(db, d);
      await monterLe(db, d, "team", d.jour);
      await monterLe(db, d, "premium", d.jour);

      const toutes = await periodes(db, d);
      const [equipe, premium] = toutes.slice(-2) as [Periode, Periode];
      assert.equal(premium.remplace_id, equipe.id, "la seconde remplace la première, payée");
      // Le jour même, r = n : la déduction est l'année Équipe entière (BRUT), donc l'écart seul.
      assert.equal(Number(premium.deduction_ht), Number(equipe.prix_cycle_ht));
      assert.equal(
        Number(premium.montant_ht),
        millimes((await prixAnnuel(db, "premium")) - Number(equipe.prix_cycle_ht)),
      );
    });
  });
});
