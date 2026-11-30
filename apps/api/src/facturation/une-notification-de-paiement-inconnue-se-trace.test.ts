/**
 * Une notification de paiement que nous ne savons pas rattacher se trace et se lit dans la tour
 * (lot S1a, audit des silences S02 ; règle R8).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Le reste de S02 (réconciliation périodique, porte `paiement_constater`) est déjà traité par le lot S1
 * (`la-reconciliation-…`). Il restait la notification signée d'un paiement inconnu sous cette référence
 * (ex. le lien créé chez le prestataire puis son inscription en échec) : `200`, aucune trace durable ;
 * l'argent, s'il était venu, n'avait aucune ligne. Maintenant :
 *   - `public.paiement_notification_inconnue_dire` en garde une ligne (ajout seul, jamais le corps) ;
 *     un paiement déjà constaté sous cette référence n'est PAS une anomalie et ne se trace pas ;
 *   - la tour la liste (famille `notification_inconnue`) jusqu'à ce que le paiement soit constaté ou classé ;
 *   - `plateforme.notification_inconnue_classer` clôt par un acte signé et motivé.
 * La route HTTP qui appelle cette fonction est éprouvée dans `src/paiement/notification-flouci.test.ts`.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-notification-de-paiement-inconnue-se-trace.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import { ADMIN, pool } from "./decor-d-avance.ts";
import { payerEnLigne } from "./decor-de-facture.ts";
import {
  aBlanc,
  compter,
  laFamille,
  porte,
  refuser,
  socle,
  unePmeFermeePourImpaye,
} from "./decor-des-silences.ts";

const FAMILLE = "notification_inconnue";
const DIRE = "select public.paiement_notification_inconnue_dire('clictopay', $1, $2) as r";

describe("une notification de paiement inconnue", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("se trace une fois, se lit dans la tour avec sa porte, se classe par un acte signé", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const paiement = randomUUID();
      const dire = async () =>
        (await db.query<{ r: string }>(DIRE, [paiement, "SESSION-X"])).rows[0]!.r;
      assert.equal(await dire(), "inconnue");
      assert.equal(await dire(), "inconnue", "Flouci relance : une seule ligne");
      assert.equal(
        await compter(db, "select count(*) as n from facturation.notifications_inconnues"),
        1,
      );

      const [ligne] = await laFamille(db, s.operateur, FAMILLE);
      assert.ok(ligne, "la tour la liste");
      assert.equal(ligne.cle_du_refus, "refus.paiement.notification_inconnue");
      assert.equal(ligne.porte, "plateforme.notification_inconnue_classer");

      const SQL = "select plateforme.notification_inconnue_classer($1, $2, $3) as r";
      await refuser(
        db,
        s.intrus,
        SQL,
        [ligne.objet_id, "sans_argent", "m"],
        /refus\.reserve\.plateforme/,
      );
      await refuser(
        db,
        s.operateur,
        SQL,
        [ligne.objet_id, "sans_argent", " "],
        /refus\.saisie\.incomplete/,
      );
      await refuser(
        db,
        s.operateur,
        SQL,
        [ligne.objet_id, "autre", "m"],
        /refus\.saisie\.incomplete/,
      );

      await porte(db, s.operateur, SQL, [
        ligne.objet_id,
        "sans_argent",
        "Vérifié sur le tableau de bord du prestataire : rien n'a été débité",
      ]);
      assert.equal((await laFamille(db, s.operateur, FAMILLE)).length, 0);
      assert.equal(
        await compter(
          db,
          `select count(*) as n from audit.event_log
            where object_id = $1 and action = 'paiement.notification_inconnue_classee'`,
          [ligne.objet_id],
        ),
        1,
        "l'acte est audité, au nom de la personne",
      );
      await refuser(
        db,
        s.operateur,
        SQL,
        [ligne.objet_id, "sans_argent", "encore"],
        /refus\.reprise\.rien_a_reprendre/,
      );
      await refuser(
        db,
        null,
        "update facturation.notifications_inconnues set reference = 'autre'",
        [],
        /UPDATE interdit/,
      );
    });
  });

  it("un paiement déjà constaté sous cette référence n'est pas une anomalie : rien ne se trace", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      await payerEnLigne(db, f.pme.titulaire, f.paiement, "REF-9");
      await db.query("reset role");
      assert.equal(
        (await db.query<{ r: string }>(DIRE, [f.paiement, "REF-9"])).rows[0]!.r,
        "deja_constate",
      );
      assert.equal(
        await compter(db, "select count(*) as n from facturation.notifications_inconnues"),
        0,
      );
    });
  });

  it("une référence que nous n'avons pas, pour un paiement qui existe : tracée, puis rendue quand l'argent est constaté", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      assert.equal(
        (await db.query<{ r: string }>(DIRE, [f.paiement, "SESSION-PERDUE"])).rows[0]!.r,
        "inconnue",
      );
      const avant = await laFamille(db, f.s.operateur, FAMILLE);
      assert.equal(avant.length, 1);
      await payerEnLigne(db, f.pme.titulaire, f.paiement, "REF-10");
      await db.query("reset role");
      assert.equal(
        (await laFamille(db, f.s.operateur, FAMILLE)).length,
        0,
        "le paiement constaté (porte, réconciliation) sort la ligne de la tour",
      );
    });
  });
});
