/**
 * Une notification sans destinataire se dit (lot S1b, audit des silences S16, R8).
 *
 * Avant : `notif.emettre` rendait 0 quand personne ne pouvait recevoir (une société sans membre,
 * un cabinet sans expert) ; tous les appelants l'ignoraient, et le compteur du passage des avis
 * disait « un avis posé » alors qu'aucun n'était parti. Après : l'audience vide est un blocage
 * nommé (famille « notification_sans_destinataire »), listé par la tour, levé quand une
 * notification du même sujet trouve enfin un destinataire, ou par une décision signée.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne, uneOrganisation } from "./decor-de-facture.ts";

const CODE = "abonnement.a_payer";

const ouvertes = (db: pg.PoolClient, tenant: string) =>
  db
    .query<{ cle: string; detail: { code: string } }>(
      `select b.cle, b.detail from facturation.blocages_ouverts_v b
        where b.famille = 'notification_sans_destinataire' and b.societe = $1`,
      [tenant],
    )
    .then((r) => r.rows);

const laTour = (db: pg.PoolClient, operateur: string) =>
  enPersonne(
    db,
    operateur,
    async () =>
      (
        await db.query<{ famille: string; societe: string; cle_du_refus: string; porte: string }>(
          "select * from plateforme.a_traiter() where famille = 'notification_sans_destinataire'",
        )
      ).rows,
  );

describe("une notification sans destinataire", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une société sans membre : l'avis ne part pas, le blocage est nommé et la tour le liste", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const vide = await uneOrganisation(db, "pme", "Société sans membre");
      const { rows } = await db.query<{ n: number }>(
        "select notif.emettre($1, $2, '{}'::jsonb, null, 'sujet-vide') as n",
        [vide, CODE],
      );
      assert.equal(rows[0]!.n, 0, "personne à qui parler");
      const o = await ouvertes(db, vide);
      assert.equal(o.length, 1, "l'audience vide est un état, pas un zéro qu'on ignore");
      assert.equal(o[0]!.cle, "refus.notification.sans_destinataire");
      assert.equal(o[0]!.detail.code, CODE);

      // Rejouer ne double rien.
      await db.query("select notif.emettre($1, $2, '{}'::jsonb, null, 'sujet-vide')", [vide, CODE]);
      assert.equal((await ouvertes(db, vide)).length, 1);

      const tour = await laTour(db, d.operateur);
      const ligne = tour.find((l) => l.societe === vide);
      assert.ok(ligne, "la tour le liste");
      assert.equal(ligne.cle_du_refus, "refus.notification.sans_destinataire");
      assert.equal(ligne.porte, "plateforme.blocage_clore", "et dit sa porte");
    });
  });

  it("un destinataire qui apparaît lève le blocage au prochain avis du même sujet", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const vide = await uneOrganisation(db, "pme", "Société qui recrute");
      await db.query("select notif.emettre($1, $2, '{}'::jsonb, null, 'sujet-1')", [vide, CODE]);
      assert.equal((await ouvertes(db, vide)).length, 1);
      // La société a désormais un dirigeant.
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [vide, d.titulaire],
      );
      const { rows } = await db.query<{ n: number }>(
        "select notif.emettre($1, $2, '{}'::jsonb, null, 'sujet-1') as n",
        [vide, CODE],
      );
      assert.ok(rows[0]!.n >= 1, "l'avis part");
      assert.equal((await ouvertes(db, vide)).length, 0, "le blocage est levé par le robot");
    });
  });

  it("un cabinet sans expert : l'avis du relevé ne se perd pas non plus", async () => {
    await aBlanc(async (db) => {
      await decor(db, "solo");
      const cabinet = await uneOrganisation(db, "cabinet", "Cabinet sans expert");
      const { rows } = await db.query<{ n: number }>(
        "select notif.emettre_aux_experts($1, 'releve.bloque', '{}'::jsonb, 'releve:x', interval '400 days') as n",
        [cabinet],
      );
      assert.equal(rows[0]!.n, 0);
      const o = await ouvertes(db, cabinet);
      assert.equal(o.length, 1, "aucun expert à qui dire : c'est dit à la tour");
      assert.equal(o[0]!.detail.code, "releve.bloque");
    });
  });

  it("un avis hors de la facturation (une pièce) n'encombre pas la tour", async () => {
    await aBlanc(async (db) => {
      await decor(db, "solo");
      const vide = await uneOrganisation(db, "pme", "Société sans membre, avis de pièce");
      await db.query("select notif.emettre($1, 'piece.a_valider', '{}'::jsonb, null, 'p-1')", [
        vide,
      ]);
      assert.equal(
        (await ouvertes(db, vide)).length,
        0,
        "seuls les avis dont dépend un paiement ou une facture se disent à la tour",
      );
    });
  });

  it("la porte de la tour clôt un blocage par une décision signée, motivée, une seule fois", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const vide = await uneOrganisation(db, "pme", "Société abandonnée");
      await db.query("select notif.emettre($1, $2, '{}'::jsonb, null, 'sujet-2')", [vide, CODE]);
      const tour = await laTour(db, d.operateur);
      const objet = (
        await enPersonne(
          db,
          d.operateur,
          async () =>
            (
              await db.query<{ objet_id: string }>(
                "select objet_id from plateforme.a_traiter() where famille = 'notification_sans_destinataire' and societe = $1",
                [vide],
              )
            ).rows[0]!.objet_id,
        )
      ) as string;
      assert.ok(tour.length >= 1);
      const clore = (qui: string, motif: string) =>
        enPersonne(db, qui, async () => {
          const { rows } = await db.query<{ r: { leves: number } }>(
            "select plateforme.blocage_clore('notification_sans_destinataire', $1, $2) as r",
            [objet, motif],
          );
          return rows[0]!.r;
        });
      await assert.rejects(() => clore(d.titulaire, "x"), /refus\.reserve\.plateforme/);
      await assert.rejects(() => clore(d.operateur, " "), /refus\.saisie\.incomplete/);
      const r = await clore(d.operateur, "Société abandonnée par son dirigeant, avis sans objet");
      assert.equal(r.leves, 1);
      assert.equal((await ouvertes(db, vide)).length, 0);
      const audit = await db.query<{ actor: string }>(
        "select actor from audit.event_log where action = 'facturation.blocage_clos' and object_id = $1",
        [objet],
      );
      assert.equal(audit.rowCount, 1, "décision tracée");
      assert.equal(audit.rows[0]!.actor, d.operateur, "nominative");
      await assert.rejects(() => clore(d.operateur, "encore"), /refus\.reprise\.rien_a_reprendre/);
    });
  });
});
