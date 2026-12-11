/**
 * Une base neuve dit ce que la tour doit encore régler (20261231667300). La remise à zéro du pilote
 * (11 décembre 2026) avait effacé l'essai, l'émetteur, la banque, le prestataire et l'ouverture de la
 * facturation des sociétés, sans que rien ne le dise. On éprouve :
 *   - l'essai décidé (14 jours) est en vigueur sur une base migrée à neuf ;
 *   - la liste « à traiter » nomme chaque réglage manquant, une ligne par manque ;
 *   - la ligne disparaît dès que le réglage est en vigueur (prestataire, facturation des sociétés).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-base-neuve-dit-ses-reglages-manquants.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, aBlanc, pool } from "./decor-d-avance.ts";

type Db = Parameters<Parameters<typeof aBlanc>[0]>[0];

const manques = async (db: Db) =>
  (
    await db.query<{ famille: string }>(
      "select famille from plateforme.a_traiter_des_reglages_manquants() order by famille",
    )
  ).rows.map((r) => r.famille);

describe("une base neuve dit ses réglages manquants", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("l'essai décidé le 11 décembre 2026 est en vigueur : 14 jours", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ essai_jours: number }>(
        "select essai_jours from plateforme.reglages_abonnement order by decide_le desc limit 1",
      );
      assert.equal(rows[0]!.essai_jours, 14);
    });
  });

  it("la suite de « à traiter » appelle la liste des manques", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ d: string }>(
        "select pg_get_functiondef('plateforme.a_traiter_suite()'::regprocedure) as d",
      );
      assert.ok(rows[0]!.d.includes("plateforme.a_traiter_des_reglages_manquants()"));
    });
  });

  it("un prestataire qui ouvre le paiement, puis la facturation ouverte : leurs lignes disparaissent", async () => {
    await aBlanc(async (db) => {
      // « aucun » ne règle rien : la ligne reste.
      await db.query(
        `insert into plateforme.reglages_paiement (prestataire, motif, decide_par)
         values ('aucun', 'Épreuve : pas de paiement en ligne', gen_random_uuid())`,
      );
      assert.ok((await manques(db)).includes("reglage_manquant_paiement"));
      await db.query(
        `insert into plateforme.reglages_paiement (prestataire, url_retour, motif, decide_par, decide_le)
         values ('simulateur', 'https://essai.invalid', 'Épreuve : simulateur', gen_random_uuid(),
                 now() + interval '1 second')`,
      );
      assert.ok(!(await manques(db)).includes("reglage_manquant_paiement"));

      // Partir d'une base où la facturation des sociétés n'a JAMAIS été ouverte : une autre épreuve
      // de la même base (la-page-clients-unique) l'ouvre puis la referme, et valide. Son
      // historique est effacé ici, le temps de cette transaction seulement (annulée par aBlanc) ;
      // la table refuse toute réécriture, d'où les déclencheurs suspendus pour ce seul geste.
      await db.query("set local session_replication_role = replica");
      await db.query(
        "delete from plateforme.reglages_facturation_auto where perimetre = 'pme' and actif",
      );
      await db.query("set local session_replication_role = origin");
      // Une décision fermée ne compte pas ; une décision ouverte, oui.
      await db.query(
        `insert into plateforme.reglages_facturation_auto (perimetre, actif, rattrapage_mois, motif)
         values ('pme', false, 1, 'Épreuve : fermée')`,
      );
      assert.ok((await manques(db)).includes("reglage_manquant_facturation_pme"));
      await db.query(
        `insert into plateforme.reglages_facturation_auto (perimetre, actif, rattrapage_mois, motif, decide_par)
         values ('pme', true, 1, 'Épreuve : ouverte', gen_random_uuid())`,
      );
      assert.ok(!(await manques(db)).includes("reglage_manquant_facturation_pme"));
    });
  });

  it("une ligne par manque, sans porte, un identifiant stable, et rien pour un client", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ famille: string; objet_id: string; porte: string | null }>(
        "select famille, objet_id, porte from plateforme.a_traiter_des_reglages_manquants()",
      );
      assert.equal(new Set(rows.map((r) => r.famille)).size, rows.length);
      for (const r of rows) {
        assert.match(r.famille, /^reglage_manquant_(emetteur|banque|paiement|facturation_pme)$/);
        assert.ok(r.objet_id);
        assert.equal(r.porte, null);
      }
      await db.query("set local role authenticated");
      await assert.rejects(() =>
        db.query("select * from plateforme.a_traiter_des_reglages_manquants()"),
      );
    });
  });
});
