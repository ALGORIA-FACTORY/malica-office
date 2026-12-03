/**
 * Un réglage des factures ne se double pas (G-12, retest de la tour du 3 décembre 2026).
 *
 * Un double clic sur « Enregistrer » (Tour › Factures) écrivait deux versions identiques de la série, et le
 * journal deux `factures.reglees`. L'écran ne part plus qu'une fois ; la base, elle, refuse une version
 * identique à celle qui vaut déjà à la même date (`refus.facturation.reglage_identique`), et sérialise les
 * écritures concurrentes : une course ne crée jamais deux versions identiques.
 *
 * Sous les vrais rôles, transactions annulées.
 *
 *   DATABASE_URL_ADMIN=… node --experimental-strip-types --test src/un-reglage-des-factures-ne-se-double-pas.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { tour } from "./depots/tour.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 3 }) : null;
const operateur = randomUUID();

/** Une date loin devant : aucune autre épreuve n'y règle les factures. */
async function dateLointaine(db: pg.PoolClient): Promise<string> {
  const { rows } = await db.query<{ j: string }>(
    "select (plateforme.jour_de_la_plateforme() + 4000)::text as j",
  );
  return rows[0]!.j;
}

async function enOperateur(db: pg.PoolClient): Promise<void> {
  await db.query("begin");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [operateur]);
}

const REGLAGE = { serie: "ESSAI-G12", chiffres: 6, jours_echeance: 15 };

describe("un réglage des factures ne se double pas", { skip: !ADMIN }, () => {
  before(async () => {
    // L'opérateur d'essai est écrit une fois (il faut deux connexions pour la course) et retiré à la fin.
    const db = await pool!.connect();
    try {
      await personnesDEssai(db, operateur);
      await db.query(
        "insert into app.platform_operators (user_id, note) values ($1, 'recette G-12')",
        [operateur],
      );
    } finally {
      db.release();
    }
  });
  after(async () => {
    await pool?.query("delete from app.platform_operators where user_id = $1", [operateur]);
    await pool?.end();
  });

  it("une version identique à la même date est refusée ; une version qui change passe", async () => {
    const db = await pool!.connect();
    try {
      await enOperateur(db);
      const jour = await dateLointaine(db);
      await tour.reglerFactures(db, REGLAGE, jour, "Nouvelle série");
      await db.query("savepoint s");
      await assert.rejects(
        tour.reglerFactures(db, REGLAGE, jour, "Double clic"),
        (e: Error) => e.message === "refus.facturation.reglage_identique",
      );
      await db.query("rollback to savepoint s");
      await tour.reglerFactures(db, { ...REGLAGE, chiffres: 7 }, jour, "Sept chiffres");
      // Revenir au réglage d'avant, le même jour, est un vrai changement : il passe.
      await tour.reglerFactures(db, REGLAGE, jour, "Retour à six chiffres");
      const { rows } = await db.query<{ n: number }>(
        "select count(*)::int as n from plateforme.reglages_factures where valide_des = $1",
        [jour],
      );
      assert.equal(rows[0]!.n, 3);
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  it("deux enregistrements concurrents ne s'écrivent pas en même temps", async () => {
    const a = await pool!.connect();
    const b = await pool!.connect();
    try {
      await enOperateur(a);
      await enOperateur(b);
      const jour = await dateLointaine(a);
      await tour.reglerFactures(a, REGLAGE, jour, "Premier clic");
      let fini = false;
      const second = tour.reglerFactures(b, REGLAGE, jour, "Second clic").finally(() => {
        fini = true;
      });
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(fini, false, "le second attend que le premier soit tranché");
      await a.query("rollback");
      await second; // le premier annulé, le second n'a rien d'identique devant lui : il passe
      assert.equal(fini, true);
    } finally {
      await a.query("rollback").catch(() => {});
      await b.query("rollback");
      a.release();
      b.release();
    }
  });
});
