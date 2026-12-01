/**
 * Ce que la société doit se dit en CHAÎNE DÉCIMALE, aux décimales de sa devise.
 *
 * ================================================================== POURQUOI
 *
 * Recette du 27 novembre 2026 (ABO-31) : le bandeau de renouvellement disait « 23.61 TND TTC »,
 * point décimal et deux décimales, quand toute l'application dit « 23,610 » — le dinar a trois
 * décimales. `public.mon_echeance` mettait le montant dans un `jsonb` comme un NOMBRE : « 23.610 »
 * y garde son échelle, mais le JSON qui voyage la perd (`JSON.parse` rend 23.61), et l'écran
 * écrivait ce nombre tel quel. Le Socle produit des chaînes décimales exactes (`lisible.ts`) : la
 * base aussi, ici.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test --test-concurrency=1 src/facturation/l-echeance-se-dit-en-chaine-decimale.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import {
  ADMIN,
  pool,
  aBlanc,
  enPersonne,
  socle,
  regler,
  unePme,
  facturesDuTitulaire,
  jourDe,
  passer,
  payerLesDus,
} from "./decor-d-avance.ts";

describe("l'échéance se dit en chaîne décimale", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le montant dû et le solde déduit sont des chaînes, aux décimales de la devise", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const p = await unePme(db, await jourDe(db, -3));
      await db.query("set constraints all immediate");
      await payerLesDus(db);
      const [base] = await facturesDuTitulaire(db, p.licence);
      await passer(db, base!.couvre_au);

      await enPersonne(db, p.titulaire);
      const { rows } = await db.query<{ r: Record<string, unknown> | null }>(
        "select public.mon_echeance($1) as r",
        [p.tenant],
      );
      await db.query("reset role");
      const e = rows[0]!.r;
      assert.ok(e, "la société doit quelque chose à l'échéance");

      const { rows: dev } = await db.query<{ exposant: number }>(
        "select exposant from ref.devises where code = $1",
        [e["devise"]],
      );
      const decimales = dev[0]!.exposant;
      const chaine = new RegExp(`^-?\\d+\\.\\d{${decimales}}$`);
      assert.equal(
        typeof e["montant_ttc"],
        "string",
        "un montant voyage en chaîne, jamais en nombre",
      );
      assert.match(String(e["montant_ttc"]), chaine, "aux décimales de la devise");
      // Le crédit déduit : absent (null) ou, lui aussi, une chaîne aux décimales de la devise.
      if (e["credit_deduit"] !== null && e["credit_deduit"] !== undefined) {
        assert.equal(typeof e["credit_deduit"], "string");
        assert.match(String(e["credit_deduit"]), chaine);
      }
    });
  });
});
