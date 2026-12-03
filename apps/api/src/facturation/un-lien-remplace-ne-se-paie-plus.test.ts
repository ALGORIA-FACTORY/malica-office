/**
 * Le lien d'une demande remplacée ne peut plus être ouvert : la base le refuse, pas seulement
 * l'application (recette de facturation du 28 novembre 2026, T07).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * `paiement_inscrire` n'avait aucun garde-fou contre une page de paiement ouverte pour une
 * demande déjà remplacée par une autre : seule l'API refusait de CRÉER ce lien. Un client qui
 * paie une demande périmée paie un montant que plus rien ne justifie. La base dit désormais le
 * même refus que l'API (`refus.paiement.remplace`) quand on inscrit le lien.
 *
 * Un lien ouvert AVANT le remplacement garde sa page chez le prestataire : l'argent, s'il
 * arrive, ne se refuse pas (il devient un solde créditeur ou règle son devis, voir
 * `la-facture-est-le-devis-fige`).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-lien-remplace-ne-se-paie-plus.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, pool, aBlanc, jourDe, socle } from "./decor-d-avance.ts";
import { decor, ouvrirLePerimetrePme, passerEtPayer } from "./decor-de-facture.ts";
import { demander, ouvrirLeLien, payer } from "./les-gestes-d-une-demande.ts";

describe("le lien d'une demande remplacée", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("ne s'ouvre plus : la base refuse, et rien ne s'inscrit", async () => {
    await aBlanc(async (db) => {
      await socle(db);
      const ancre = await jourDe(db, -10);
      const d = await decor(db, "basic", ancre);
      await ouvrirLePerimetrePme(db, d);
      await passerEtPayer(db, ancre);

      const solo = await demander(db, d, "solo");
      const team = await demander(db, d, "team"); // remplace Solo
      await assert.rejects(
        () => ouvrirLeLien(db, d, solo.paiement_id, "REF-SOLO"),
        /refus\.paiement\.remplace/,
        "le lien de la demande remplacée est refusé en base",
      );
      await db.query("reset role");
      const { rows } = await db.query<{ n: string }>(
        "select count(*)::text as n from facturation.paiement_evenements where paiement_id = $1",
        [solo.paiement_id],
      );
      assert.equal(rows[0]!.n, "0", "aucun événement n'est inscrit pour la demande remplacée");

      // La demande en vigueur, elle, se paie.
      await payer(db, d, team.paiement_id, "REF-TEAM");
    });
  });
});
