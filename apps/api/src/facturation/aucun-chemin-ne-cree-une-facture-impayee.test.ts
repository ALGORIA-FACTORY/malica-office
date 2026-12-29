/**
 * La facture impayée n'existe plus (décision du CEO du 1er décembre 2026 : I4, règle R1). Une facture naît au
 * paiement, réglée ; une facture fausse se corrige par un avoir manuel (R7).
 *
 *  1. Les deux portes qui en émettaient une avant l'encaissement (`facturation.emettre`,
 *     `facturation.emission_de_la_licence`) n'existent plus, ni l'ordonnanceur des relances qui n'avait de
 *     sens que pour elle.
 *  2. Les seules fonctions qui écrivent une facture sont celles qu'on a relues, une à une : toute nouvelle
 *     écriture dans `facturation.factures` fait échouer cette épreuve jusqu'à ce qu'on la juge.
 *  3. Le robot passe, rien n'est payé : une demande à payer est posée, aucune facture ne naît. Le paiement fait
 *     naître la facture, réglée au centime.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/aucun-chemin-ne-cree-une-facture-impayee.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import {
  aBlanc,
  pool,
  passer,
  passerEtPayer,
  regler,
  resteDu,
  socle,
  unePme,
} from "./decor-d-avance.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];

/** Les fonctions qui écrivent une facture, chacune relue : la base naît au paiement ou corrige par avoir. */
const ECRIVAINS_RELUS = [
  "facturation.avoir_creer(uuid,text,numeric,uuid,uuid,uuid,boolean,text,date)", // l'avoir manuel (R7)
  // Des recharges payées par UN paiement (seule, ou un règlement) : leur facture, encaissée dans le
  // même geste par ce paiement (20261231650600).
  "facturation.facture_des_recharges(uuid,uuid[],date,text,uuid)",
  "facturation.facture_du_releve(uuid,date,date,text,text,uuid,uuid)", // le relevé de la comptabilité, au paiement
  "facturation.periode_ouvrir(uuid,jsonb,uuid,date,uuid)", // la période payée d'avance, réglée dans le geste
];

describe("aucun chemin ne crée une facture impayée", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("les portes de l'émission avant paiement et l'ordonnanceur des relances n'existent plus", async () => {
    await aBlanc(async (db) => {
      for (const f of [
        "facturation.emettre(uuid,date,integer)",
        "facturation.emission_de_la_licence(uuid,date,integer)",
        "notif.relancer_les_impayes()",
        "plateforme.relances_regler(boolean,boolean,text)",
        "plateforme.relances_reglage()",
        "plateforme.relance_reprendre(uuid,text)",
      ]) {
        const { rows } = await db.query<{ oid: string | null }>(
          "select to_regprocedure($1) as oid",
          [f],
        );
        assert.equal(rows[0]!.oid, null, `${f} existe encore`);
      }
      const { rows } = await db.query<{ vue: string | null }>(
        "select to_regclass('facturation.a_relancer_v') as vue",
      );
      assert.equal(rows[0]!.vue, null, "la vue des paliers de relance existe encore");
    });
  });

  it("aucune diffusion d'un courriel d'impayé ou de facture émise sans paiement ne reste ouverte", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ code: string; canal: string }>(
        `select code, canal from notif.diffusions
          where (code like 'impaye.%' or code in ('facture.emise.pme', 'facture.emise.cabinet'))
            and (valid_to is null or valid_to > current_date)`,
      );
      assert.deepEqual(rows, []);
    });
  });

  it("seules les fonctions relues écrivent une facture", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ f: string }>(
        `select p.oid::regprocedure::text as f
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema', 'extensions')
            and p.prokind in ('f', 'p')
            and pg_get_functiondef(p.oid) ~* 'insert\\s+into\\s+facturation\\.factures\\M'
          order by 1`,
      );
      assert.deepEqual(
        rows.map((r) => r.f),
        [...ECRIVAINS_RELUS].sort(),
      );
    });
  });

  it("le robot passe sans paiement : une demande est posée, aucune facture ; le paiement la fait naître, réglée", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const p = await unePme(db, "2026-11-01", "team");
      const factures = async () =>
        (
          await db.query<{ id: string }>(
            "select id from facturation.factures where licence_id = $1 and avoir_de is null",
            [p.licence],
          )
        ).rows;
      // Trois passages, un par jour, dans le délai de renouvellement : rien n'est payé.
      for (const jour of ["2026-11-02", "2026-11-03", "2026-11-04"]) await passer(db, jour);
      assert.deepEqual(await factures(), [], "une facture est née avant le paiement");
      const { rows: dues } = await db.query(
        "select 1 from facturation.demande_due_ouverte($1) where demande_id is not null",
        [p.licence],
      );
      assert.equal(dues.length, 1, "la demande à payer est posée");
      // Le paiement fait naître la facture, réglée.
      await passerEtPayer(db, "2026-11-05");
      const nees = await factures();
      assert.ok(nees.length >= 1, "le paiement fait naître la facture");
      for (const f of nees)
        assert.equal(await resteDu(db, f.id), 0, "une facture née du paiement est réglée");
    });
  });
});
