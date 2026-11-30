/**
 * Décision du CEO du 30/11/2026 (S15) : les courriels de FACTURE et de PAIEMENT passent outre les
 * préférences d'une personne (canal fermé, cadence « jamais ») ; les autres courriels transactionnels
 * (avis d'échéance, relevé, impayé…) et tout le reste respectent toujours ses préférences.
 *
 * Le réglage est PAR CATÉGORIE (`notif.categories_courriel`), jamais un booléen global ; chaque code de
 * courriel porte sa catégorie en base (`notif.codes_transactionnels.categorie`) : aucun nom de gabarit n'est
 * écrit dans une fonction. Un réglage est un ajout daté (`notif.reglages_transactionnels`), signé par la tour.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/les-courriels-de-facture-et-de-paiement-passent-outre-les-preferences.test.ts
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";
import { ADMIN, pool } from "./decor-d-avance.ts";
import { aBlanc, compter, porte, refuser, socle } from "./decor-des-silences.ts";

/** Une personne qui a fermé le courriel et choisi la cadence « jamais ». */
async function uneProtegee(db: pg.PoolClient): Promise<string> {
  const id = randomUUID();
  await personnesDEssai(db, id);
  await db.query(
    `insert into notif.preferences (user_id, email_actif, cadence) values ($1, false, 'jamais')`,
    [id],
  );
  return id;
}

const poster = async (db: pg.PoolClient, qui: string, code: string, sujet: string) =>
  (
    await db.query<{ r: { poste: boolean } }>(
      "select notif.poster($1, $2, $3, '{}'::jsonb, null, 'email') as r",
      [qui, code, sujet],
    )
  ).rows[0]!.r.poste;

/** Un code de chaque catégorie, lu en base : la facture, le paiement, un avis, une pièce sans courriel dû. */
async function codesDeLaCategorie(db: pg.PoolClient, categorie: string): Promise<string[]> {
  const { rows } = await db.query<{ code: string }>(
    "select code from notif.codes_transactionnels where categorie = $1 order by code",
    [categorie],
  );
  return rows.map((r) => r.code);
}

describe(
  "les courriels de facture et de paiement passent outre les préférences",
  {
    skip: !ADMIN,
  },
  () => {
    after(async () => {
      await pool?.end();
    });

    it("un client qui a coupé ses courriels reçoit quand même la facture et la confirmation de paiement", async () => {
      await aBlanc(async (db) => {
        const elle = await uneProtegee(db);
        const codes = await codesDeLaCategorie(db, "facture_paiement");
        assert.ok(codes.includes("facture.emise.pme"), "la facture est de la catégorie");
        assert.ok(codes.includes("paiement.recu"), "la confirmation de paiement l'est aussi");
        let i = 0;
        for (const code of codes) {
          assert.equal(await poster(db, elle, code, `S${i++}`), true, `${code} passe outre`);
        }
      });
    });

    it("un autre courriel transactionnel et tout autre courriel respectent toujours les préférences", async () => {
      await aBlanc(async (db) => {
        const elle = await uneProtegee(db);
        const autres = await codesDeLaCategorie(db, "avis_de_service");
        assert.ok(autres.length > 0 && autres.includes("impaye.rappel"));
        // Tout courriel dont le gabarit existe et qui n'est pas transactionnel (accès, pièces…) : lu en base.
        const { rows } = await db.query<{ code: string }>(
          `select distinct g.code from notif.gabarits g
            where g.canal = 'email' and g.code not in (select code from notif.codes_transactionnels)
            order by 1 limit 5`,
        );
        assert.ok(rows.length > 0);
        let i = 0;
        for (const code of [...autres, ...rows.map((r) => r.code)]) {
          assert.equal(await poster(db, elle, code, `A${i++}`), false, `${code} respecte`);
        }
      });
    });

    it("les catégories et le réglage vivent en base, datés : aucune catégorie sans réglage, aucun code sans catégorie", async () => {
      await aBlanc(async (db) => {
        assert.equal(
          await compter(
            db,
            `select count(*) as n from notif.categories_courriel c
            where not exists (select 1 from notif.reglages_transactionnels r where r.categorie = c.code)`,
          ),
          0,
        );
        assert.equal(
          await compter(
            db,
            "select count(*) as n from notif.codes_transactionnels where categorie is null",
          ),
          0,
        );
        const { rows } = await db.query<{ categorie: string; passer: boolean; motif: string }>(
          `select distinct on (categorie) categorie, passer_outre_preferences as passer, motif
           from notif.reglages_transactionnels order by categorie, decide_le desc, rang desc`,
        );
        const par = Object.fromEntries(rows.map((r) => [r.categorie, r]));
        assert.equal(par["facture_paiement"]!.passer, true);
        assert.equal(par["avis_de_service"]!.passer, false);
        assert.match(par["facture_paiement"]!.motif, /30\/11\/2026/);
      });
    });

    it("la tour règle UNE catégorie, signée ; l'autre n'en est pas touchée", async () => {
      await aBlanc(async (db) => {
        const s = await socle(db);
        const elle = await uneProtegee(db);
        const SQL = "select plateforme.transactionnel_regler($1, $2, $3) as r";

        await refuser(
          db,
          elle,
          SQL,
          ["facture_paiement", false, "essai"],
          /refus\.reserve\.plateforme/,
        );
        await refuser(
          db,
          s.operateur,
          SQL,
          ["facture_paiement", false, " "],
          /refus\.saisie\.incomplete/,
        );
        await refuser(
          db,
          s.operateur,
          SQL,
          ["inconnue", false, "essai"],
          /refus\.saisie\.incomplete/,
        );

        await porte(db, s.operateur, SQL, [
          "facture_paiement",
          false,
          "Retour : la préférence prime",
        ]);
        assert.equal(await poster(db, elle, "facture.emise.pme", "R1"), false);
        assert.equal(await poster(db, elle, "paiement.recu", "R2"), false);

        await porte(db, s.operateur, SQL, [
          "avis_de_service",
          true,
          "Essai : les avis passent aussi",
        ]);
        assert.equal(await poster(db, elle, "impaye.rappel", "R3"), true);
        assert.equal(await poster(db, elle, "facture.emise.pme", "R4"), false, "l'autre catégorie");

        await porte(db, s.operateur, SQL, ["facture_paiement", true, "Décision du CEO rétablie"]);
        assert.equal(await poster(db, elle, "facture.emise.pme", "R5"), true);
        assert.equal(
          await compter(
            db,
            "select count(*) as n from audit.event_log where action = 'notification.transactionnel_regle'",
          ),
          3,
        );
      });
    });
  },
);
