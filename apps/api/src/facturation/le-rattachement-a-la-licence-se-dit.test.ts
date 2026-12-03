/**
 * Le rattachement d'une société à la licence de son dirigeant se dit (R-15 ; migration
 * 20261231500110).
 *
 * L'audit `licence.rattachee` existait ; personne n'en était averti. Désormais la société
 * rattachée reçoit l'avis `licence.rattachee` (canal `app`), dans la langue de la personne
 * (fr/en/ar), une fois. La première société d'un dirigeant fait naître sa licence : elle n'est
 * rattachée à rien, aucun avis.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/le-rattachement-a-la-licence-se-dit.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";
import { enPersonne } from "./decor-de-facture.ts";
import { ouvrirLOffre } from "./ouvrir-une-offre.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

const creerSociete = (db: pg.PoolClient, qui: string, nom: string) =>
  enPersonne(db, qui, async () => {
    const { rows } = await db.query<{ id: string }>(
      `select public.create_organization('pme', $1, 'autonome', $2, j.jurisdiction, j.currency, false) as id
         from (select distinct on (jurisdiction) jurisdiction, currency
                 from ref.jurisdiction_packs order by jurisdiction, effective_from desc limit 1) j`,
      [nom, matriculeDEssai("A", "M")],
    );
    return rows[0]!.id;
  });

const avis = async (db: pg.PoolClient, tenant: string) =>
  (
    await db.query<{ destinataire: string; titre: string | null; corps: string | null }>(
      `select destinataire, donnees ->> 'titre' as titre, donnees ->> 'corps' as corps
         from notif.envois
        where tenant_id = $1 and code = 'licence.rattachee' and canal = 'app'`,
      [tenant],
    )
  ).rows;

/** La langue de la personne, et le gabarit fr/en/ar tel que la base le tient. */
const gabarit = async (db: pg.PoolClient, locale: string) =>
  (
    await db.query<{ titre: string }>(
      `select titre from notif.gabarits
        where code = 'licence.rattachee' and canal = 'app' and locale = $1`,
      [locale],
    )
  ).rows[0]?.titre;

describe(
  "le rattachement d'une société à la licence de son dirigeant se dit",
  { skip: !ADMIN },
  () => {
    after(async () => {
      await pool?.end();
    });

    for (const locale of ["fr", "en", "ar"]) {
      it(`la société rattachée reçoit l'avis, une fois, en ${locale}`, async () => {
        await aBlanc(async (db) => {
          const qui = randomUUID();
          await personnesDEssai(db, qui);
          await db.query(
            `insert into identity.profiles (user_id, locale) values ($1, $2)
           on conflict (user_id) do update set locale = excluded.locale`,
            [qui, locale],
          );
          const premiere = await creerSociete(db, qui, "Première société");
          assert.equal((await avis(db, premiere)).length, 0, "la première fait naître sa licence");
          await ouvrirLOffre(db, qui, premiere, "premium");

          const seconde = await creerSociete(db, qui, "Seconde société");
          const a = await avis(db, seconde);
          assert.equal(a.length, 1, "un avis, un seul");
          assert.equal(a[0]!.destinataire, qui, "au dirigeant");
          const modele = await gabarit(db, locale);
          assert.ok(modele, `le gabarit ${locale} existe`);
          assert.equal(a[0]!.titre, modele!.replace("{{societe}}", "Seconde société"));
          assert.ok(a[0]!.corps?.includes("Seconde société"), "le corps nomme la société");
          assert.doesNotMatch(`${a[0]!.titre} ${a[0]!.corps}`, /\{\{/, "aucun jeton ne survit");

          // Le rattachement rejoué ne se redit pas : la société est déjà sur la licence.
          await db.query("reset role");
          await db.query(
            "select facturation.societe_rejoint_la_licence_du_dirigeant($1, false, 'societe_en_plus')",
            [seconde],
          );
          assert.equal((await avis(db, seconde)).length, 1, "toujours un seul avis");
        });
      });
    }
  },
);
