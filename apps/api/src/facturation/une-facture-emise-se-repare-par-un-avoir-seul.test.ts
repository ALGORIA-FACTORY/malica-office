/**
 * La correction d'une facture ALGORIA émise n'a qu'une porte : l'avoir de la tour (lot S1a, audit des
 * silences S07 ; règle R8). Épreuve de PREUVE : le constat est déjà traité par les lots précédents
 * (garde d'immutabilité 20261231394500, avoir manuel 20261231394600) ; elle n'est pas rouge sur la
 * base, elle prouve chaque exigence de l'audit au lieu de s'en remettre à la mémoire.
 *
 * ================================================= CE QUE L'AUDIT EXIGEAIT, ET OÙ C'EST PROUVÉ
 *   (a) une facture n'est figée que par contrainte, pas par convention : ici, chaque colonne utile
 *       (montant, destinataire, statut) et la suppression sont refusées, même au propriétaire ;
 *   (b) une porte audite la correction : `plateforme.avoir_emettre`, réservée à la tour, liée à sa
 *       facture, tracée à l'audit avec sa raison ; un client n'en émet pas ;
 *   (c) la facture d'origine ne bouge pas et se lit soldée (`encours_v`) : la correction ne se fait
 *       jamais par réécriture. L'épreuve détaillée (plafond, série, idempotence par motif, timbre) est
 *       `un-avoir-se-fait-a-la-tour.test.ts` ; la garde colonne par colonne,
 *       `une-facture-emise-ne-change-jamais.test.ts`.
 * NON couvert par ce lot : la forme fiscale de l'avoir (mentions, TVA et timbre rendus), INCERTAINE, reste
 * des paramètres datés à faire valider par l'expert-comptable ; la liste « avoirs » de la tour n'existe pas.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-facture-emise-se-repare-par-un-avoir-seul.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, enPersonne, pool } from "./decor-d-avance.ts";
import { aBlanc, compter, refuser } from "./decor-des-silences.ts";
import { uneFactureEmise } from "./decor-d-un-avoir.ts";

const RAISON = "Erreur de facturation : la période n'a pas été servie";

describe("la correction d'une facture émise", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une facture émise ne se réécrit par aucun chemin, même pour le propriétaire de la base", async () => {
    await aBlanc(async (db) => {
      const { facture } = await uneFactureEmise(db);
      for (const sql of [
        "update facturation.factures set montant_ht = montant_ht + 1 where id = $1",
        "update facturation.factures set statut = 'annulee' where id = $1",
        "update facturation.factures set payeur_tenant_id = gen_random_uuid() where id = $1",
        "update facturation.factures set avoir_de = id where id = $1",
        "delete from facturation.factures where id = $1",
      ]) {
        await refuser(db, null, sql, [facture.id], /refus\.facture\.figee/);
      }
      assert.equal(
        await compter(db, "select count(*) as n from facturation.factures where id = $1", [
          facture.id,
        ]),
        1,
      );
    });
  });

  it("l'avoir de la tour est la seule correction : liée, auditée, réservée, l'origine soldée et intacte", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await uneFactureEmise(db);
      const avant = await db.query<{ ttc: string }>(
        "select montant_ttc::text as ttc from facturation.factures where id = $1",
        [facture.id],
      );

      // Un client, même titulaire, n'émet aucun avoir.
      await refuser(
        db,
        pme.titulaire,
        "select plateforme.avoir_emettre($1, $2, null)",
        [facture.id, RAISON],
        /refus\.reserve\.plateforme/,
      );

      await enPersonne(db, s.operateur);
      const { rows } = await db.query<{ r: { avoir_id: string } }>(
        "select plateforme.avoir_emettre($1, $2, null, true, 'geste') as r",
        [facture.id, RAISON],
      );
      await db.query("reset role");
      const avoir = rows[0]!.r.avoir_id;

      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.factures where id = $1 and avoir_de = $2",
          [avoir, facture.id],
        ),
        1,
        "l'avoir est lié à sa facture",
      );
      assert.ok(
        (await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'avoir.emis'",
          [avoir],
        )) >= 1,
        "l'avoir laisse une ligne à l'audit",
      );
      const apres = await db.query<{ ttc: string }>(
        "select montant_ttc::text as ttc from facturation.factures where id = $1",
        [facture.id],
      );
      assert.equal(apres.rows[0]!.ttc, avant.rows[0]!.ttc, "l'origine n'est jamais réécrite");
      const { rows: e } = await db.query<{ etat: string; reste_du: string }>(
        "select etat, reste_du::text from facturation.encours_v where facture_id = $1",
        [facture.id],
      );
      assert.equal(e[0]!.etat, "annulee");
      assert.equal(Number(e[0]!.reste_du), 0);
    });
  });
});
