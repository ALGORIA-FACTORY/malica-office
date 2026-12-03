/**
 * Le moteur ne facture plus en silence : l'ouverture d'un périmètre se refuse sans prérequis, un
 * service sans émetteur se refuse au lieu de se livrer gratuit, et un périmètre coupé se compte
 * dans la tour avec sa porte de rattrapage (lot S1a, audit des silences S12 ; règle R8).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * `plateforme.facturation_auto_regler(actif = true)` ouvrait sans vérifier qu'un émetteur, une série,
 * une fiscalité, une grille ou un fuseau existent ; `paiement_montee_preparer` et
 * `paiement_recharge_preparer` rendaient `null` sans émetteur (« rien à payer ») : les PME montaient
 * et consommaient sans qu'aucune demande ne naisse ; un périmètre coupé ne se comptait nulle part.
 * Maintenant : refus nommé avec la liste des prérequis manquants ; `refus.facturation.emetteur_absent`
 * quand le périmètre est ouvert ; famille `perimetre_coupe` de la tour (combien de licences attendent) et
 * porte `plateforme.facturation_rattraper`.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/l-ouverture-sans-prerequis-se-refuse.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, enPersonne, pool } from "./decor-d-avance.ts";
import {
  aBlanc,
  compter,
  jourDe,
  laFamille,
  porte,
  refuser,
  regler,
  socle,
  unePme,
} from "./decor-des-silences.ts";

/** Sans émetteur désigné : le décor `socle` en avait posé un, on le retire (comme l'épreuve du jour). */
async function sansEmetteur(db: pg.PoolClient) {
  await db.query("reset role");
  await db.query("set local session_replication_role = replica");
  await db.query("delete from facturation.emetteurs");
  await db.query("set local session_replication_role = origin");
}

describe("le moteur de facturation et ses prérequis", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("l'ouverture d'un périmètre sans émetteur se refuse, nommée, avec la liste", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await sansEmetteur(db);
      for (const perimetre of ["pme", "cabinets"] as const) {
        await refuser(
          db,
          s.operateur,
          "select plateforme.facturation_auto_regler($1, true, 1, 'ouvrir')",
          [perimetre],
          /refus\.facturation_auto\.prerequis_manquant\?.*emetteur/,
        );
      }
      // Fermer ne demande aucun prérequis : couper reste toujours possible.
      await enPersonne(db, s.operateur);
      await db.query("select plateforme.facturation_auto_regler('pme', false, 1, 'couper')");
    });
  });

  it("sans émetteur, la montée et la recharge se refusent, nommées, périmètre ouvert ; fermé, l'écran dit « à l'arrêt »", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const ancre = await jourDe(db, -3);
      const pme = await unePme(db, ancre, "team");
      await enPersonne(db, pme.titulaire);
      const { rows: r } = await db.query<{ r: { recharge_id: string } }>(
        "select public.recharge_acheter((select code from ref.recharges order by prix_ht limit 1), $1) as r",
        [pme.tenant],
      );
      const recharge = r[0]!.r.recharge_id;
      await sansEmetteur(db);

      await enPersonne(db, pme.titulaire);
      await refuser(
        db,
        pme.titulaire,
        "select public.paiement_recharge_preparer($1)",
        [recharge],
        // L'écran de recharge dit « paiement indisponible » (le client le lit, lot S1b) ; la montée garde
        // l'absence d'émetteur nommée. Périmètre fermé : `null`, plus bas.
        /refus\.recharge\.paiement_indisponible/,
      );
      await refuser(
        db,
        pme.titulaire,
        "select public.paiement_montee_preparer($1)",
        [pme.tenant],
        /refus\.facturation\.emetteur_absent/,
      );

      // Périmètre fermé : la facturation est à l'arrêt, le comportement d'avant demeure.
      await db.query("reset role");
      await db.query(
        "insert into plateforme.reglages_facturation_auto (perimetre, actif, rattrapage_mois, motif, decide_par) values ('pme', false, 1, 'arrêt', $1)",
        [s.operateur],
      );
      await enPersonne(db, pme.titulaire);
      const p = await db.query<{ p: unknown }>(
        "select public.paiement_recharge_preparer($1) as p",
        [recharge],
      );
      assert.equal(p.rows[0]!.p, null);
    });
  });

  it("un périmètre coupé se compte dans la tour, et se rattrape par sa porte", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const ancre = await jourDe(db, -3);
      const pme = await unePme(db, ancre, "solo");
      await regler(db, s, "pme", false);

      const lignes = (await laFamille(db, s.operateur, "perimetre_coupe_pme")).filter(
        (t) => t.cle_du_refus === "refus.facturation_auto.perimetre_coupe",
      );
      assert.equal(lignes.length, 1, "la tour dit que le périmètre est coupé");
      assert.ok(Number(lignes[0]!.montant) >= 1, "et combien de licences attendent");
      assert.equal(lignes[0]!.porte, "plateforme.facturation_auto_regler");

      await refuser(
        db,
        s.operateur,
        "select plateforme.facturation_rattraper('pme', $1) as r",
        ["essai"],
        /refus\.facturation_auto\.perimetre_ferme/,
      );
      await refuser(
        db,
        pme.titulaire,
        "select plateforme.facturation_rattraper('pme', $1) as r",
        ["essai"],
        /refus\.reserve\.plateforme/,
      );

      await regler(db, s, "pme", true);
      assert.equal(
        (await laFamille(db, s.operateur, "perimetre_coupe_pme")).length,
        0,
        "rouvert : plus de ligne",
      );
      await porte(db, s.operateur, "select plateforme.facturation_rattraper('pme', $1) as r", [
        "Le CEO repasse ce que la coupure a laissé",
      ]);
      assert.equal(
        await compter(db, "select count(*) as n from facturation.demande_due_ouverte($1)", [
          pme.licence,
        ]),
        1,
        "la demande due de la licence est posée",
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where action = 'facturation.rattrapee'",
        ),
        1,
      );
    });
  });
});
