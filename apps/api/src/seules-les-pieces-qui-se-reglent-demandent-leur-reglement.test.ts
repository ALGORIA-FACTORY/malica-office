/**
 * « Déjà payée ? » ne se pose qu'aux pièces dont le type se règle (24 décembre 2026, maquette
 * validée par le dirigeant) : la liste est en base (`ref.document_types.se_regle_a_la_capture`)
 * et le référentiel la donne à l'écran.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { referentiel } from "./depots/referentiel.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && ADMIN);

describe(
  "seules les pièces qui se règlent demandent leur règlement",
  { skip: !BASE_CONFIGUREE },
  () => {
    const pool = new pg.Pool({ connectionString: ADMIN, max: 1 });
    let admin: pg.PoolClient;
    before(async () => {
      admin = await pool.connect();
    });
    after(async () => {
      admin.release();
      await pool.end();
    });

    it("le référentiel dit, type par type, ce que la base dit", async () => {
      const types = await referentiel.typesDeDocument(admin, "fr");
      const { rows } = await admin.query<{ code: string; se_regle_a_la_capture: boolean }>(
        `select code, se_regle_a_la_capture from ref.document_types`,
      );
      assert.equal(types.length, rows.length);
      for (const r of rows) {
        assert.equal(
          types.find((t) => t.code === r.code)?.seRegleALaCapture,
          r.se_regle_a_la_capture,
          r.code,
        );
      }
    });

    it("une facture se règle ; un relevé, un reçu, une déclaration, un bon de livraison non", async () => {
      const types = await referentiel.typesDeDocument(admin, "fr");
      const seRegle = (code: string) => types.find((t) => t.code === code)?.seRegleALaCapture;
      assert.equal(seRegle("facture_achat"), true);
      assert.equal(seRegle("facture_vente"), true);
      for (const code of [
        "releve_bancaire",
        "recu_de_paiement",
        "declaration_tva",
        "bon_livraison",
      ])
        assert.equal(seRegle(code), false, code);
    });
  },
);
