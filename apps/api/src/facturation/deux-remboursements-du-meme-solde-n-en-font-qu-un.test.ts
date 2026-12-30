/**
 * Deux remboursements du même solde, envoyés ensemble, n'en font qu'un.
 *
 * Deux personnes de la tour ouvrent le même solde créditeur et l'inscrivent au même instant, chacune
 * avec sa référence de virement. Le premier geste rend le solde ; le second, qui attend ou qui relit,
 * ne trouve plus rien à rendre. Le client ne reçoit jamais plus que ce qu'on lui doit.
 *
 * Deux connexions se jouent ici : la PME et son solde sont donc validés en base. Le double paiement est
 * posé directement, comme le constat du prestataire l'écrirait ; la société est archivée à la fin.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/deux-remboursements-du-meme-solde-n-en-font-qu-un.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";

import { ADMIN, enPersonne, prix, unePme, type Pme } from "./decor-d-avance.ts";

describe("deux remboursements du même solde n'en font qu'un", { skip: !ADMIN }, () => {
  const pool = new pg.Pool({ connectionString: ADMIN, max: 3 });
  const operateur = randomUUID();
  let pme: Pme;

  before(async () => {
    const db = await pool.connect();
    try {
      await db.query("begin");
      await personnesDEssai(db, operateur);
      await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
      const { rows: j } = await db.query<{ jour: string }>("select current_date::text as jour");
      const jour = j[0]!.jour;
      pme = await unePme(db, jour);
      const { rows } = await db.query<{ id: string }>(
        `insert into facturation.paiements_en_ligne
           (licence_id, objet, libelle, montant_ht, taux_tva, montant_tva, montant_ttc, devise,
            cree_par)
         select $1, 'reglement', 'Règlement d''essai', $2, 0, 0, $2, o.currency, $3
           from identity.organizations o where o.id = $4
         returning id`,
        [pme.licence, await prix(db, "solo", jour), pme.titulaire, pme.tenant],
      );
      await db.query(
        `insert into facturation.paiements_en_double
           (paiement_id, licence_id, prestataire, reference, montant, devise)
         select p.id, p.licence_id, 'clictopay', $2, p.montant_ttc, p.devise
           from facturation.paiements_en_ligne p where p.id = $1`,
        [rows[0]!.id, `DOUBLE-${rows[0]!.id}`],
      );
      await db.query("commit");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  after(async () => {
    try {
      await pool.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = $1 and archived_at is null`,
        [pme.tenant],
      );
      await pool.query("delete from app.platform_operators where user_id = $1", [operateur]);
    } finally {
      await pool.end();
    }
  });

  it("le second trouve le solde déjà rendu : une seule somme sort", async () => {
    const solde = async () =>
      Number(
        (
          await pool.query<{ s: string }>("select facturation.solde_crediteur($1)::text as s", [
            pme.licence,
          ])
        ).rows[0]!.s,
      );
    const du = await solde();
    assert.ok(du > 0, "un solde attend");

    const [a, b] = [await pool.connect(), await pool.connect()];
    const rembourser = (db: pg.PoolClient, reference: string) =>
      db.query("select plateforme.solde_rembourser($1, null, $2, 'Double paiement rendu')", [
        pme.licence,
        reference,
      ]);
    try {
      const { rows: pid } = await b.query<{ pid: number }>("select pg_backend_pid() as pid");
      for (const db of [a, b]) {
        await db.query("begin");
        await enPersonne(db, operateur);
      }
      await rembourser(a, "VIR-A");
      // Le second part pendant que le premier n'est pas fini : il passe, ou il attend son tour.
      let fini = false;
      const second = rembourser(b, "VIR-B").then(
        () => null,
        (e: Error) => e.message,
      );
      void second.then(() => (fini = true));
      for (let i = 0; i < 500 && !fini; i += 1) {
        const { rows } = await pool.query<{ attend: boolean }>(
          `select coalesce(bool_or(wait_event_type = 'Lock'), false) as attend
             from pg_stat_activity where pid = $1`,
          [pid[0]!.pid],
        );
        if (rows[0]!.attend) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      await a.query("commit");
      const refus = await second;
      await b.query(refus === null ? "commit" : "rollback");

      const { rows } = await pool.query<{ rendu: string; lignes: number }>(
        `select coalesce(sum(r.montant::numeric), 0)::text as rendu, count(*)::int as lignes
           from facturation.remboursements r
           join facturation.paiements_en_double d on d.id = r.double_id
          where d.licence_id = $1`,
        [pme.licence],
      );
      assert.deepEqual(
        { rendu: Number(rows[0]!.rendu), lignes: rows[0]!.lignes },
        { rendu: du, lignes: 1 },
        "le solde n'est rendu qu'une fois",
      );
      assert.match(refus ?? "", /^refus\./, "le second geste est refusé, par une clé");
      assert.equal(await solde(), 0);
    } finally {
      await a.query("rollback").catch(() => undefined);
      await b.query("rollback").catch(() => undefined);
      a.release();
      b.release();
    }
  });
});
