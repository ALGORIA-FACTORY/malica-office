/**
 * Un seuil de la fabrique qu'un cabinet arrête garde un sens (R10) : jamais négatif, un taux
 * jamais au-delà de un, un compte entier, et un code que le référentiel livre.
 *
 * Il passe devant la valeur livrée (`fabrique.seuils_exiges`) : « −1 pièce validée » aurait ouvert
 * l'activation à une recette que rien n'a mesurée. La base le tient, qui que ce soit qui écrive.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

const ADMIN = process.env["DATABASE_URL_ADMIN"];

describe("un seuil de recette a un sens", { skip: !ADMIN }, () => {
  const pool = new pg.Pool({ connectionString: ADMIN, max: 1 });
  after(() => pool.end());

  /** Arrêter un seuil sous l'opérateur, dans une transaction annulée : le refus, ou nul. */
  async function arreter(code: string, valeur: string): Promise<string | null> {
    const db = await pool.connect();
    try {
      await db.query("begin");
      const { rows } = await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         values ('pme', 'PME des seuils', 'TN', 'TND') returning id`,
      );
      await db.query("savepoint avant");
      try {
        await db.query(
          `insert into parametrage.fabrique_seuils (tenant_id, code, value_num, motif, arrete_par)
           values ($1, $2, $3, 'épreuve', gen_random_uuid())`,
          [rows[0]!.id, code, valeur],
        );
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    } finally {
      await db.query("rollback");
      db.release();
    }
  }
  const refuse = async (code: string, valeur: string) =>
    assert.match(
      (await arreter(code, valeur)) ?? "accepté",
      /refus\.fabrique\.seuil_hors_bornes/,
      `${code} = ${valeur}`,
    );

  const P = "fabrique.seuil.promotion";

  it("négatif : refusé, quel que soit le seuil livré", async () => {
    const { rows } = await pool.query<{ code: string }>(
      "select distinct code from ref.socle_params where code like 'fabrique.seuil.%' order by 1",
    );
    assert.ok(rows.length > 20);
    for (const { code } of rows) await refuse(code, "-1");
  });

  it("un taux au-delà de un, un compte qui n'est pas entier, « pas un nombre » : refusés", async () => {
    for (const [code, valeur] of [
      [`${P}.min.exactitude_champs_critiques`, "1.01"],
      [`${P}.max.taux_abstention`, "25"],
      ["fabrique.seuil.signature.part_minimale_du_sens", "60"],
      ["fabrique.seuil.signature.distance_max", "1.5"],
      [`${P}.min.pieces_validees`, "0.5"],
      [`${P}.max.champs_faux`, "0.5"],
      [`${P}.min.pieces_validees`, "NaN"],
    ] as const)
      await refuse(code, valeur);
  });

  it("un code que le référentiel ne livre pas : refusé, personne ne le lirait", async () => {
    await refuse(`${P}.min.inventee`, "1");
  });

  it("une valeur qui a un sens passe, aux bornes comprises", async () => {
    for (const [code, valeur] of [
      [`${P}.min.exactitude_champs_critiques`, "1"],
      [`${P}.max.taux_abstention`, "0"],
      [`${P}.min.pieces_validees`, "20"],
      [`${P}.max.champs_faux`, "0"],
      ["fabrique.seuil.signature.poids_ancres", "2.5"],
    ] as const)
      assert.equal(await arreter(code, valeur), null, `${code} = ${valeur}`);
  });
});
