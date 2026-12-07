/**
 * La préparation du paiement d'une montée lit l'émetteur en vigueur au jour de la PLATEFORME, pas au
 * `current_date` de la session (INCERTAIN signalé à l'intégration, corrigé par 20261231398150).
 *
 * L'épreuve choisit deux fuseaux de session aux extrémités (UTC−12, UTC+14) : l'un des deux a toujours un jour
 * différent de celui de la plateforme. Elle désigne l'émetteur à une date qui sépare les deux lectures :
 *   - session en retard sur la plateforme : émetteur désigné le jour de la plateforme → en vigueur (l'ancien
 *     contrôle refusait à tort `emetteur_absent`) ;
 *   - session en avance : émetteur désigné le jour de cette session, donc APRÈS la plateforme → pas en vigueur
 *     (l'ancien contrôle laissait passer).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-montee-se-prepare-au-jour-de-la-plateforme.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, aBlanc, pool } from "./decor-d-avance.ts";
import { decor, enPersonne, ouvrirLePerimetrePme } from "./decor-de-facture.ts";

const FUSEAUX = ["Etc/GMT+12", "Etc/GMT-14"] as const;

describe("la montée se prépare au jour de la plateforme", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le corps de la porte ne lit plus le jour de la session", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ def: string }>(
        "select pg_get_functiondef('public.paiement_montee_preparer(uuid)'::regprocedure) as def",
      );
      assert.ok(!rows[0]!.def.includes("current_date"), "aucune lecture du jour de la session");
      assert.ok(rows[0]!.def.includes("facturation.emetteur_en_vigueur()"));
    });
  });

  for (const fuseau of FUSEAUX) {
    it(`session en ${fuseau} : l'émetteur se lit au jour de la plateforme`, async () => {
      await aBlanc(async (db) => {
        // La licence naît le jour de la plateforme : l'émetteur désigné ce jour-là est en vigueur à son premier
        // jour (la fiscalité se lit au début de la période). Née le 1er du mois, elle précéderait la désignation
        // dès que le jour n'est pas un 1er. Ce jour n'est pas le `current_date` de la session (UTC en CI : entre
        // 23 h et minuit UTC, Tunis est déjà au lendemain), et sans émetteur il n'a pas de fuseau : un premier
        // décor, défait aussitôt, le lit comme la facturation le lira.
        await db.query("savepoint jour");
        const { jour } = await decor(db, "solo");
        await db.query("rollback to savepoint jour");
        const d = await decor(db, "solo", jour);
        await ouvrirLePerimetrePme(db, d);
        const { rows } = await db.query<{ plateforme: string; session: string }>(
          `select (now() at time zone plateforme.fuseau_de_la_plateforme())::date::text as plateforme,
                  (now() at time zone $1)::date::text as session`,
          [fuseau],
        );
        const { plateforme, session } = rows[0]!;
        if (plateforme === session) return; // l'autre fuseau sépare les deux jours (un des deux le fait toujours)
        const enVigueur = session < plateforme; // session en retard : désigné le jour de la plateforme
        await db.query("set local session_replication_role = replica");
        await db.query("update facturation.emetteurs set valide_des = $1::date", [
          enVigueur ? plateforme : session,
        ]);
        await db.query("set local session_replication_role = origin");
        await db.query("select set_config('TimeZone', $1, true)", [fuseau]);
        const appel = (
          enPersonne as (
            db: pg.PoolClient,
            qui: string,
            f: () => Promise<unknown>,
          ) => Promise<unknown>
        )(db, d.titulaire, () =>
          db.query("select public.paiement_montee_preparer($1)", [d.tenant]),
        );
        if (enVigueur) await appel;
        else await assert.rejects(() => appel, /refus\.facturation\.emetteur_absent/);
      });
    });
  }
});
