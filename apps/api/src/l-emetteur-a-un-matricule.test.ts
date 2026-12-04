/**
 * L'émetteur des factures Malica a un matricule fiscal (G-03, recette de la tour du 3 décembre 2026).
 *
 * Le matricule de l'émetteur est une mention obligatoire de la facture. Aucune porte d'émission ne lit
 * l'émetteur (`facture_du_releve`, `periode_ouvrir`, `facture_de_recharge`, `avoir_creer`) : l'en-tête
 * l'imprime tel quel (`facturation.entete_de_facture`). La règle tient donc à UN endroit, la
 * désignation : une société sans matricule n'est pas désignée.
 *
 * Sous les vrais rôles, dans une transaction annulée.
 *
 *   DATABASE_URL_ADMIN=… node --experimental-strip-types --test src/l-emetteur-a-un-matricule.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { tour } from "./depots/tour.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc(corps: (db: pg.PoolClient, operateur: string) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const operateur = randomUUID();
    await personnesDEssai(db, operateur);
    await db.query("insert into app.platform_operators (user_id, note) values ($1, 'recette')", [
      operateur,
    ]);
    await corps(db, operateur);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function societe(db: pg.PoolClient, matricule: string | null): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id)
     values ('pme', 'Société émettrice d''essai', 'TN', 'TND', $1) returning id`,
    [matricule],
  );
  return rows[0]!.id;
}

async function refus(db: pg.PoolClient, appel: () => Promise<unknown>): Promise<string | null> {
  await db.query("savepoint essai");
  try {
    await appel();
    await db.query("release savepoint essai");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint essai");
    return (e as Error).message;
  }
}

describe("l'émetteur des factures a un matricule fiscal", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une société sans matricule, ou au matricule vide, n'est pas désignée ; avec un matricule, elle l'est", async () => {
    await aBlanc(async (db, operateur) => {
      const sans = await societe(db, null);
      const blanc = await societe(db, "   ");
      const avec = await societe(db, "0000000A/A/M/000");
      const jour = (
        await db.query<{ j: string }>("select plateforme.jour_de_la_plateforme()::text as j")
      ).rows[0]!.j;
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [operateur]);

      for (const id of [sans, blanc])
        assert.equal(
          await refus(db, () => tour.designerEmetteur(db, id, jour, "Essai")),
          "refus.facturation.emetteur_sans_matricule",
        );
      assert.equal(await refus(db, () => tour.designerEmetteur(db, avec, jour, "Essai")), null);
    });
  });
});
