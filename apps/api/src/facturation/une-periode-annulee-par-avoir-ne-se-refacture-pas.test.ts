/**
 * Une facture annulée par un avoir ne rend pas sa période refacturable (S22, règle R7).
 *
 * L'index `factures_une_par_payeur_nature_et_debut` compte une facture dont l'avoir a soldé le montant :
 * on pourrait craindre qu'une période « annulée » refacturée lève une violation d'unicité sans clé de
 * refus. Le cas est IMPOSSIBLE, et l'épreuve le prouve au lieu de s'en remettre à la mémoire :
 *   1. aucune fonction qui écrit une facture ne lui donne un statut « annulée » ou « irrecouvrable » : le
 *      statut d'une facture née est `emise`, et une facture ne se réécrit jamais ; « annulée » n'est
 *      qu'une lecture de `encours_v` quand un avoir a tout soldé ;
 *   2. un avoir ne délie pas la période payée : elle reste la période en vigueur de sa licence, rien ne
 *      redevient dû pour ces jours (`periode_due` ne rend rien), et ouvrir une seconde période sur la
 *      même fenêtre est refusé AVANT d'atteindre l'index, par la clé nommée `refus.periode.devis_obsolete` ;
 *   3. la correction d'une période déjà facturée est donc l'avoir : aucune voie automatique, ni aucun avoir
 *      qui laisse l'abonnement continuer ou l'arrête, ne refacture les mêmes jours. Une seule exception,
 *      choisie par une personne de la tour : remplacer une facture mal établie, où l'avoir et la facture
 *      neuve naissent dans la même transaction (`une-facture-mal-etablie-se-remplace.test.ts`). L'index
 *      reste la garde ultime contre une écriture hors des portes.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-periode-annulee-par-avoir-ne-se-refacture-pas.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, enPersonne, pool } from "./decor-d-avance.ts";
import { aBlanc, compter, refuser } from "./decor-des-silences.ts";
import { uneFactureEmise } from "./decor-d-un-avoir.ts";

describe("une période annulée par avoir ne se refacture pas", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("aucune fonction n'écrit une facture avec un statut annulé : le statut vient de l'avoir, par lecture", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ fonction: string }>(
        `select p.oid::regprocedure::text as fonction
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema', 'extensions')
            and p.prosrc ~* 'insert\\s+into\\s+facturation\\.factures'
            and p.prosrc ~* 'annulee|irrecouvrable'`,
      );
      assert.deepEqual(rows, [], "une écriture de facture ne dit jamais « annulée »");
      const { rows: d } = await db.query<{ defaut: string }>(
        `select column_default as defaut from information_schema.columns
          where table_schema = 'facturation' and table_name = 'factures' and column_name = 'statut'`,
      );
      assert.match(d[0]!.defaut, /'emise'/);
    });
  });

  it("après l'avoir, la période reste en vigueur, rien n'est dû, et une seconde période est refusée par sa clé", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await uneFactureEmise(db);
      const { rows: p } = await db.query<{
        id: string;
        du: string;
        au_exclu: string;
        ancre: string;
      }>(
        `select id, du::text, au_exclu::text, ancre::text from facturation.periodes_payees
          where facture_id = $1`,
        [facture.id],
      );
      assert.equal(p.length, 1, "la facture est celle d'une période payée");

      await enPersonne(db, s.operateur);
      await db.query("select plateforme.avoir_emettre($1, $2, null, true, 'geste')", [
        facture.id,
        "Erreur de facturation : la période n'a pas été servie",
      ]);
      await db.query("reset role");
      const { rows: e } = await db.query<{ etat: string }>(
        "select etat from facturation.encours_v where facture_id = $1",
        [facture.id],
      );
      assert.equal(e[0]!.etat, "annulee", "la facture se lit annulée");
      assert.equal(
        await compter(db, "select count(*) as n from facturation.periodes_payees where id = $1", [
          p[0]!.id,
        ]),
        1,
        "l'avoir ne retire pas la période payée",
      );
      const { rows: v } = await db.query<{ id: string | null }>(
        "select (select c.id from facturation.periode_effective($1, $2::date) c) as id",
        [pme.licence, p[0]!.du],
      );
      assert.equal(v[0]!.id, p[0]!.id, "la période reste la période en vigueur de sa licence");
      const { rows: due } = await db.query<{ due: unknown }>(
        "select facturation.periode_due($1, $2::date) as due",
        [pme.licence, p[0]!.du],
      );
      assert.equal(due[0]!.due, null, "rien ne redevient dû pour les jours de la période annulée");

      const devis = JSON.stringify({
        periode: { du: p[0]!.du, au_exclu: p[0]!.au_exclu, ancre: p[0]!.ancre },
      });
      await refuser(
        db,
        null,
        "select facturation.periode_ouvrir($1, $2::jsonb, null, $3::date, null)",
        [pme.licence, devis, p[0]!.du],
        /refus\.periode\.devis_obsolete/,
      );
    });
  });
});
