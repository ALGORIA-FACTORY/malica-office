/**
 * La montée se paie avant de s'ouvrir (décision du 22 novembre 2026 ; règle simple du 28 novembre 2026).
 *
 * Une montée remplace la période payée en cours (R2) : il faut donc une période payée. Chaque épreuve
 * part d'un abonné qui a payé sa période (`unAbonne`). La descente, elle, attend le renouvellement (R3).
 *
 * L'oracle est écrit à partir de la décision, pas de la fonction :
 *
 *   - une montée que la société paie elle-même ne change pas l'offre : elle
 *     rend un paiement à régler, et l'offre reste celle d'avant ;
 *   - le paiement confirmé ouvre l'offre demandée, et ne se repaie pas ;
 *   - sans paiement possible (aucun émetteur), la montée est refusée ;
 *   - une descente ne s'applique qu'au prochain renouvellement, sans facture ni avoir (R3).
 *
 * Tout se passe dans une transaction annulée.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  decor,
  enPersonne,
  millimes,
  ouvrirLePerimetrePme,
  passerEtPayer,
  prix,
  regler,
  souscrireLAnnee,
  type Decor,
} from "./decor-de-facture.ts";

/** Un abonné qui a payé sa période en cours : le périmètre « PME » ouvert, le robot passé, l'argent entré. */
async function unAbonne(db: pg.PoolClient, offre = "solo"): Promise<Decor> {
  const d = await decor(db, offre);
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, d.jour);
  return d;
}

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Demande {
  change: boolean;
  paiement: { paiement_id: string; objet: string; etat: string; montant_ttc: string } | null;
}

const demander = (db: pg.PoolClient, d: Decor, offre: string) =>
  enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ r: Demande }>("select public.forfait_demander($1, $2) as r", [
      offre,
      d.tenant,
    ]);
    return rows[0]!.r;
  });

const offreCourante = async (db: pg.PoolClient, d: Decor) =>
  (
    await db.query<{ offre_code: string }>(
      "select offre_code from facturation.forfait_courant_v where licence_id = $1",
      [d.licence],
    )
  ).rows[0]!.offre_code;

describe("la montée se paie avant de s'ouvrir", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>) {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      await corps(db);
    } finally {
      await db.query("rollback");
      db.release();
    }
  }

  it("la montée rend un paiement à régler, et l'offre ne bouge pas", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db);
      const r = await demander(db, d, "team");
      assert.equal(r.change, false);
      assert.equal(r.paiement?.objet, "montee_demandee");
      assert.equal(r.paiement?.etat, "a_payer");
      assert.ok(Number(r.paiement?.montant_ttc) > 0);
      assert.equal(await offreCourante(db, d), "solo", "rien ne s'ouvre avant le paiement");
    });
  });

  it("la même demande, encore à payer, rend le même paiement", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db);
      const a = await demander(db, d, "team");
      const b = await demander(db, d, "team");
      assert.equal(b.paiement?.paiement_id, a.paiement?.paiement_id);
    });
  });

  it("le paiement confirmé ouvre l'offre, et elle ne se repaie pas", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db);
      const r = await demander(db, d, "team");
      await regler(db, d, r.paiement!.paiement_id);
      assert.equal(await offreCourante(db, d), "team");
      const { rows: ouverte } = await db.query<{ forfait_id: string | null; refus: string | null }>(
        `select o.forfait_id, o.refus from facturation.montees_ouvertes o
           join facturation.paiements_en_ligne p on p.montee_demandee_id = o.montee_id
          where p.id = $1`,
        [r.paiement!.paiement_id],
      );
      assert.equal(ouverte[0]?.refus, null);
      assert.ok(ouverte[0]?.forfait_id);
      // Relue par la préparation d'une montée, plus rien n'est à payer : elle ne se repaie pas (R1).
      const relue = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ p: { paiement_id: string; etat: string } | null }>(
          "select public.paiement_montee_preparer($1) as p",
          [d.tenant],
        );
        return rows[0]!.p;
      });
      assert.equal(relue, null, "plus rien à payer");
      const { rows: n } = await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.paiements_en_ligne where licence_id = $1 and objet = 'montee_demandee' and montee_demandee_id = (select montee_demandee_id from facturation.paiements_en_ligne where id = $2)",
        [d.licence, r.paiement!.paiement_id],
      );
      assert.equal(n[0]!.n, 1, "un seul paiement pour la montée");
    });
  });

  it("une demande remplacée par une autre ne se paie plus", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db);
      const a = await demander(db, d, "team");
      await demander(db, d, "premium");
      const { rows } = await db.query<{ etat: string }>(
        "select etat from facturation.paiements_en_ligne_v where paiement_id = $1",
        [a.paiement!.paiement_id],
      );
      assert.equal(rows[0]!.etat, "remplace");
    });
  });

  it("sans paiement possible, la montée est refusée et l'offre reste", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await db.query("set local session_replication_role = replica");
      await db.query("delete from facturation.emetteurs");
      await db.query("set local session_replication_role = origin");
      await assert.rejects(demander(db, d, "team"), /refus\.forfait\.paiement_indisponible/);
      assert.equal(await offreCourante(db, d), "solo");
    });
  });

  // Pilote, 22 novembre 2026, v0.2.113 : sous la facturation immédiate, la montée passait sans paiement.
  it("sous la facturation immédiate, sans paiement possible, la montée est refusée aussi", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      await db.query("set local session_replication_role = replica");
      await db.query("delete from facturation.emetteurs");
      await db.query("set local session_replication_role = origin");
      await assert.rejects(demander(db, d, "team"), /refus\.forfait\.paiement_indisponible/);
      assert.equal(await offreCourante(db, d), "solo");
    });
  });

  // Payer d'abord, partout (22 novembre 2026) : pendant l'année, la montée repart d'une année neuve (R2, D4).
  it("pendant l'année, la montée paie l'année neuve moins la valeur de l'année payée, puis s'ouvre", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db);
      await souscrireLAnnee(db, d);
      const { rows: o } = await db.query<{ n: number }>(
        "select (public.abonnement_reglage() ->> 'annuel_mois_offerts')::int as n",
      );
      const { rows: payee } = await db.query<{ cycle: string }>(
        `select prix_cycle_ht::text as cycle from facturation.periode_effective($1, current_date)`,
        [d.licence],
      );
      const premium = (await prix(db, "premium")) * (12 - o[0]!.n);
      const r = await demander(db, d, "premium");
      assert.equal(r.change, false);
      assert.equal(r.paiement?.objet, "montee_demandee");
      const { rows: ht } = await db.query<{ ht: string }>(
        "select montant_ht::text as ht from facturation.paiements_en_ligne where id = $1",
        [r.paiement!.paiement_id],
      );
      // Le jour même, r = n : la valeur non utilisée est toute l'année payée (BRUT).
      assert.equal(Number(ht[0]!.ht), millimes(premium - Number(payee[0]!.cycle)));
      assert.equal(await offreCourante(db, d), "solo", "rien ne s'ouvre avant le paiement");

      await regler(db, d, r.paiement!.paiement_id);
      assert.equal(await offreCourante(db, d), "premium");
      const annee = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ r: { en_cours: { offre: string } } }>(
          "select public.mon_annuel($1) as r",
          [d.tenant],
        );
        return rows[0]!.r.en_cours.offre;
      });
      assert.equal(annee, "premium", "l'année passe en Premium");
      const relue = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ p: { paiement_id: string } | null }>(
          "select public.paiement_montee_preparer($1) as p",
          [d.tenant],
        );
        return rows[0]!.p;
      });
      assert.equal(relue, null, "elle ne se repaie pas : plus rien n'est à payer");
    });
  });

  it("une descente attend le prochain renouvellement : ni facture, ni avoir, ni paiement (R3)", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db);
      const { rows: avant } = await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.factures where licence_id = $1",
        [d.licence],
      );
      const r = await demander(db, d, "basic");
      assert.equal(r.change, false);
      assert.equal(r.paiement, null);
      assert.equal(await offreCourante(db, d), "solo", "la période payée reste à son offre");
      const { rows: apres } = await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.factures where licence_id = $1",
        [d.licence],
      );
      assert.equal(apres[0]!.n, avant[0]!.n, "aucune facture, aucun avoir");
    });
  });
});
