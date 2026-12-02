/**
 * L'échéance dit si elle est la PREMIÈRE : « renouveler » ne se dit pas d'un abonnement jamais payé.
 *
 * ================================================================== POURQUOI
 *
 * Recette du 27 novembre 2026 (ONB-01, UX-06, REV-25) : une société qui venait de s'inscrire, sans
 * essai réglé à la tour, voyait dès sa création « Votre abonnement est à renouveler : 11,710 TND TTC
 * à régler au plus tard le 10 décembre ». Elle n'avait rien à renouveler : c'était son premier
 * paiement. La base sait la différence (aucune facture du titulaire n'est encore née) ; l'écran ne
 * la savait pas, et dit le même mot pour les deux. `public.mon_echeance` rend donc `premiere`, et
 * l'écran choisit son mot sur ce fait — jamais sur une supposition.
 *
 *   - jamais payé (aucune facture du titulaire, hors recharge) : `premiere = true` ;
 *   - une facture du titulaire est née (le premier paiement, ou une période) : `premiere = false`.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test --test-concurrency=1 src/facturation/l-echeance-dit-si-c-est-la-premiere.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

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
  type Pme,
} from "./decor-d-avance.ts";

async function echeance(db: pg.PoolClient, p: Pme): Promise<Record<string, unknown> | null> {
  await enPersonne(db, p.titulaire);
  const { rows } = await db.query<{ r: Record<string, unknown> | null }>(
    "select public.mon_echeance($1) as r",
    [p.tenant],
  );
  await db.query("reset role");
  return rows[0]!.r;
}

describe("l'échéance dit si elle est la première", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une société qui n'a jamais payé doit son PREMIER paiement : premiere = true", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const p = await unePme(db, await jourDe(db, -3));
      for (let d = -3; d <= 0; d++) await passer(db, await jourDe(db, d));
      assert.deepEqual(await facturesDuTitulaire(db, p.licence), [], "rien n'est encore payé");

      const e = await echeance(db, p);
      assert.ok(e, "la société doit son premier paiement");
      assert.equal(e["etat"], "a_payer");
      assert.equal(e["premiere"], true);
    });
  });

  it("une société qui a payé sa première période doit un RENOUVELLEMENT : premiere = false", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const p = await unePme(db, await jourDe(db, -3));
      await db.query("set constraints all immediate");
      await payerLesDus(db);
      const [base] = await facturesDuTitulaire(db, p.licence);
      assert.ok(base, "le premier paiement a fait naître la facture");
      await passer(db, base.couvre_au);

      const e = await echeance(db, p);
      assert.ok(e, "la société doit le renouvellement");
      assert.equal(e["premiere"], false);
    });
  });
});
