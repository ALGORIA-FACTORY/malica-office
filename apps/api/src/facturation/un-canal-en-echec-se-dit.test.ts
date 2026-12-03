/**
 * Un canal de notification qui échoue se dit (lot S1, audit S13, R8).
 *
 * Avant : `notif.emettre` attrapait l'échec d'un canal (gabarit courriel absent) et ne laissait qu'un
 * avertissement au journal du serveur ; le courriel n'existait pas et personne ne le savait. Après :
 * une ligne `notif.envois` abandonnée, motif `canal_en_echec`, avec la clé du refus, listée par la tour.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne } from "./decor-de-facture.ts";

describe("un canal de notification en échec", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le courriel qui ne peut pas être posé laisse une ligne nommée, que la tour liste", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      // Le gabarit courriel de la diffusion disparaît : le canal ne peut plus se poser.
      await db.query("set local session_replication_role = replica");
      await db.query(
        "delete from notif.gabarits where code = 'abonnement.a_payer' and canal = 'email'",
      );
      await db.query("set local session_replication_role = origin");
      const { rows: n } = await db.query<{ n: number }>(
        "select notif.emettre($1, 'abonnement.a_payer', '{}'::jsonb, $2, 'sujet-essai') as n",
        [d.tenant, d.titulaire],
      );
      assert.equal(n[0]!.n, 1, "la notification dans l'application part toujours");
      const { rows } = await db.query<{ motif_abandon: string; cle: string }>(
        `select motif_abandon, donnees ->> 'cle' as cle from notif.envois
          where destinataire = $1 and code = 'abonnement.a_payer' and canal = 'email'`,
        [d.titulaire],
      );
      assert.equal(rows.length, 1, "l'échec du canal est une ligne, pas un avertissement");
      assert.equal(rows[0]!.motif_abandon, "canal_en_echec");
      assert.ok(rows[0]!.cle, "la cause est nommée");
      const tour = await enPersonne(
        db,
        d.operateur,
        async () =>
          (
            await db.query<{ famille: string; tenant: string }>(
              "select famille, societe as tenant from plateforme.a_traiter() where famille = 'courriel_en_echec'",
            )
          ).rows,
      );
      assert.ok(
        tour.some((t) => t.tenant === d.tenant),
        "la tour le liste",
      );
    });
  });
});
