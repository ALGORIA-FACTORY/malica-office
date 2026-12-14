/**
 * Un compte fermé reste au plan, et se rouvre (13 décembre 2026).
 *
 * Fermer un compte ouvert par la comptabilité le marque au lieu de l'effacer : le plan le montre,
 * marqué, pour les écritures qui le portent (les écrans ne le proposent plus). L'ouvrir une
 * seconde fois est refusé par une clé qui dit de le rouvrir ; le rouvrir défait la marque.
 * Fermer et rouvrir s'inscrivent au journal d'audit. Un intrus n'y touche pas.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import type { CompteDuPlan } from "@malica/socle/ports/repositories";

import { enPersonne, monterLeMondeDesNotes, rpc } from "./notes-d-honoraires-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("un compte fermé se rouvre", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("fermé : gardé et marqué, plus proposé, refusé en doublon ; rouvert ; journalisé", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      // Un parent subdivisable du plan livré, et un code libre qui le prolonge : lus, pas écrits.
      const { rows } = await db.query<{ parent: string; classe: string; code: string }>(
        `select a.account_code as parent, a.account_class as classe, a.account_code || '9' as code
           from ref.accounts a
          where not a.is_collective and length(a.account_code) = 4
            and not exists (select 1 from ref.accounts b where b.account_code = a.account_code || '9')
          order by a.account_code limit 1`,
      );
      const { parent, classe, code } = rows[0]!;

      const sous = async <T>(qui: string, methode: string, args: unknown[]) => {
        await enPersonne(db, qui);
        const r = await rpc<T>(db, "parametrage", methode, args);
        await db.query("reset role");
        return r;
      };
      const refuse = async (promesse: () => Promise<unknown>, motif: RegExp, message: string) => {
        await db.query("savepoint refus");
        await assert.rejects(promesse(), motif, message);
        await db.query("rollback to savepoint refus");
        await db.query("reset role");
      };
      const dansLePlan = async (classes: number[] | null) =>
        (await sous<CompteDuPlan[]>(m.expert, "plan", [m.cabinet, classes])).find(
          (c) => c.code === code,
        );
      const audit = async (action: string) =>
        Number(
          (
            await db.query<{ n: string }>(
              `select count(*) as n from audit.event_log
                where tenant_id = $1 and action = $2 and payload ->> 'compte' = $3`,
              [m.cabinet, action, code],
            )
          ).rows[0]!.n,
        );

      await sous(m.expert, "ouvrirCompte", [
        { tenantId: m.cabinet, code, libelle: "Compte d'essai", parent },
      ]);
      assert.equal((await dansLePlan(null))?.ferme, false, "ouvert : au plan, non fermé");
      assert.equal((await dansLePlan([Number(classe)]))?.ferme, false, "ouvert : dans sa classe");

      await refuse(
        () => sous(m.intrus, "fermerCompte", [m.cabinet, code]),
        /compte introuvable ou non autorise/,
        "un intrus ne ferme pas",
      );

      await sous(m.expert, "fermerCompte", [m.cabinet, code]);
      assert.equal((await dansLePlan(null))?.ferme, true, "fermé : gardé au plan, marqué");
      assert.equal(
        (await dansLePlan([Number(classe)]))?.ferme,
        true,
        "fermé : gardé dans sa classe, marqué, pour la synthèse qui le lit",
      );
      assert.equal(await audit("compte.ferme"), 1, "la fermeture est journalisée");

      await refuse(
        () => sous(m.expert, "fermerCompte", [m.cabinet, code]),
        /compte introuvable ou non autorise/,
        "un compte déjà fermé ne se referme pas",
      );
      await refuse(
        () =>
          sous(m.expert, "ouvrirCompte", [
            { tenantId: m.cabinet, code, libelle: "Doublon", parent },
          ]),
        /refus\.plan\.compte_ferme/,
        "ouvrir un code fermé dit de le rouvrir",
      );
      await refuse(
        () => sous(m.intrus, "rouvrirCompte", [m.cabinet, code]),
        /compte introuvable ou non autorise/,
        "un intrus ne rouvre pas",
      );

      await sous(m.expert, "rouvrirCompte", [m.cabinet, code]);
      assert.equal((await dansLePlan(null))?.ferme, false, "rouvert : plus marqué");
      assert.equal(await audit("compte.rouvert"), 1, "la réouverture est journalisée");

      await refuse(
        () => sous(m.expert, "rouvrirCompte", [m.cabinet, code]),
        /compte introuvable ou non autorise/,
        "un compte ouvert ne se rouvre pas",
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
