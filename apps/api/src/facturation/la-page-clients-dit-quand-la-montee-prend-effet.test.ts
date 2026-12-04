/**
 * B-03 (recette du 3 décembre 2026) — la page Clients dit quand une montée de la comptabilité
 * prend effet, et laquelle attend.
 *
 * Constaté : le cabinet lisait « Montée immédiate… au prorata dès aujourd'hui » ; la base avait
 * posé la montée à la frontière de la période (`acces_relayer`, effet `frontiere`) : l'accès payé
 * restait actif avec un départ demandé, la nouvelle offre attendait en `accepte`. L'écran, qui ne
 * lisait rien de cela, montrait l'ancienne offre comme si rien n'avait bougé, et tout geste suivant
 * était refusé (« n'est plus en attente »).
 *
 * Attendu, par `clients_du_cabinet_etat`, sous l'identité de l'expert :
 *   - avant le geste, `frontiere` : le jour où un changement fait aujourd'hui prendrait effet
 *     (`frontiere_apres`), nul quand il serait immédiat ;
 *   - après le geste, `relai_offre` (l'offre qui attend) et `relai_le` (le jour où le robot la fera
 *     entrer, `acces_prendre_effet`).
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-page-clients-dit-quand-la-montee-prend-effet.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  changerDOffre,
  couvreDepuisLeDebutDuMois,
  decor,
  enPersonne,
  regler,
  uneComptabilite,
} from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Ligne {
  acces_offre: string;
  acces_statut: string;
  frontiere: string | null;
  relai_offre: string | null;
  relai_le: string | null;
}

describe("B-03 : la page Clients dit quand la montée prend effet", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une montée posée à la frontière se dit avec son jour, et l'offre qui attend se voit", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const d = await decor(db, "team");
      const c = await uneComptabilite(db, d);
      const acces = await couvreDepuisLeDebutDuMois(db, d, c, "team");
      // Le client a payé sa période : un changement de la comptabilité attend sa fin.
      const acompte = await changerDOffre(db, d, "premium");
      await regler(db, d, acompte!.paiement_id);

      const lire = () =>
        enPersonne(db, c.expert, async () => {
          const { rows } = await db.query<Ligne>(
            `select acces_offre, acces_statut, frontiere::text, relai_offre, relai_le::text
               from public.clients_du_cabinet_etat($1) where tenant_id = $2`,
            [c.cabinet, d.tenant],
          );
          return rows[0]!;
        });
      const { rows: f } = await db.query<{ f: string }>(
        "select facturation.frontiere_apres($1, facturation.jour_de_la_plateforme())::text as f",
        [d.licence],
      );
      const attendue = f[0]!.f;

      const avant = await lire();
      assert.equal(avant.frontiere, attendue, "le jour où un changement prendrait effet");
      assert.equal(avant.relai_offre, null);

      const r = await enPersonne(db, c.expert, async () => {
        const { rows } = await db.query<{ r: { effet: string } }>(
          "select public.acces_changer_offre($1, 'premium') as r",
          [acces],
        );
        return rows[0]!.r;
      });
      assert.equal(r.effet, "frontiere");

      const apres = await lire();
      assert.deepEqual(
        { offre: apres.acces_offre, statut: apres.acces_statut },
        { offre: "team", statut: "actif" },
        "l'offre payée reste active jusqu'à la frontière",
      );
      assert.equal(apres.relai_offre, "premium", "l'offre qui attend se voit");
      assert.equal(apres.relai_le, attendue, "et le jour où elle entre");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
