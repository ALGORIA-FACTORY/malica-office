/**
 * Les familles de la tour ajoutées par le lot S1b sont toutes lues par `plateforme.a_traiter()` et
 * comptées par `a_traiter_resume()` (garde de la migration 20261231397970).
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne, uneOrganisation } from "./decor-de-facture.ts";

describe("les familles de la tour de S1b", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("a_traiter() en vigueur appelle a_traiter_s1b() : aucune famille de S1b n'est perdue", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ def: string }>(
        "select pg_get_functiondef('plateforme.a_traiter()'::regprocedure) as def",
      );
      assert.ok(rows[0]!.def.includes("plateforme.a_traiter_s1b()"));
      const { rows: s } = await db.query<{ def: string }>(
        "select pg_get_functiondef('plateforme.a_traiter_s1b()'::regprocedure) as def",
      );
      for (const f of [
        "notification_sans_destinataire",
        "echeance_sans_fuseau",
        "courriel_bloque",
        "recharge_automatique_inoperante",
        "notification_paiement_rejetee",
      ]) {
        assert.ok(s[0]!.def.includes(f), f);
      }
    });
  });

  it("le résumé compte une audience vide et des notifications de paiement rejetées", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const vide = await uneOrganisation(db, "pme", "Société sans membre");
      await db.query("select notif.emettre($1, 'abonnement.a_payer', '{}'::jsonb, null, 's')", [
        vide,
      ]);
      const { rows: seuil } = await db.query<{ v: string }>(
        `select value_num::text as v from ref.socle_params
          where code = 'paiement.rejets_notification_seuil' order by valid_from desc limit 1`,
      );
      for (let i = 0; i < Number(seuil[0]!.v); i++) {
        await db.query("select facturation.notification_rejet_noter('cle_absente')");
      }
      const par = await enPersonne(
        db,
        d.operateur,
        async () =>
          (
            await db.query<{ r: { par_famille: Record<string, number> } }>(
              "select plateforme.a_traiter_resume() as r",
            )
          ).rows[0]!.r.par_famille,
      );
      assert.ok((par["notification_sans_destinataire"] ?? 0) >= 1);
      assert.ok((par["notification_paiement_rejetee"] ?? 0) >= 1);
    });
  });
});
