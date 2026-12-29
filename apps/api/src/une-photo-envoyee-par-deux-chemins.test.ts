/**
 * La même photo peut partir au même instant par l'application ouverte et par l'envoi en arrière-plan.
 * Les deux portent la même clé : les deux reçoivent la même pièce, aucun n'est refusé.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte } from "./auth.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);
const ADMIN = process.env["DATABASE_URL_ADMIN"];

describe("une photo envoyée par deux chemins", { skip: !BASE_CONFIGUREE || !ADMIN }, () => {
  const marque = `deux-chemins-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: ADMIN });
  let personne = "";
  let societe = "";

  const enregistrer = (
    cle: string,
    options: { qui?: string; apres?: () => Promise<void> } = {},
  ): Promise<{ id: string }> =>
    sousIdentiteDuServeur(options.qui ?? personne, async (db) => {
      const piece = (await executerRpc(
        db,
        {
          depot: "capture",
          methode: "enregistrer",
          args: [
            {
              tenantId: societe,
              source: "photo",
              vis: "partage",
              idempotencyKey: cle,
              contentType: "image/jpeg",
              pageCount: 1,
            },
          ],
        },
        "serveur",
      )) as { id: string };
      await options.apres?.();
      return piece;
    });

  const combien = async (cle: string) => {
    const { rows } = await admin.query<{ pieces: number; captures: number }>(
      `select count(distinct p.id)::int as pieces, count(e.id)::int as captures
         from capture.pieces p
         left join audit.event_log e on e.object_id = p.id and e.action = 'piece.captured'
        where p.tenant_id = $1 and p.idempotency_key = $2`,
      [societe, cle],
    );
    return rows[0];
  };

  before(async () => {
    const compte = await creerCompte(`a-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(compte);
    personne = compte.id;
    societe = await sousIdentiteDuServeur(personne, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', null, 'TN', 'TND') as id`,
        [marque],
      );
      return rows[0]!.id;
    });
  });

  after(async () => {
    await admin.query(
      `update identity.organizations
          set archived_at = now(), archived_reason = 'fixture de test automatisé' where id = $1`,
      [societe],
    );
    await admin.end();
    await fermerLePool();
  });

  it("le second attend le premier et reçoit la même pièce", async () => {
    const cle = `${marque}-croise`;
    let second: Promise<{ id: string }> | undefined;
    const premier = await enregistrer(cle, {
      // Le premier n'est pas validé : le second part, et bute sur sa clé.
      apres: async () => {
        second = enregistrer(cle);
        second.catch(() => undefined);
        for (;;) {
          const { rowCount } = await admin.query(
            `select 1 from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'
                and query like '%capture_piece_register%' and pid <> pg_backend_pid()`,
          );
          if (rowCount) return;
          await new Promise((r) => setTimeout(r, 20));
        }
      },
    });
    assert.equal((await second!).id, premier.id);
    assert.deepEqual(await combien(cle), { pieces: 1, captures: 1 });
  });

  it("huit envois au même instant donnent une seule pièce, rendue à chacun", async () => {
    const cle = `${marque}-huit`;
    const pieces = await Promise.all(Array.from({ length: 8 }, () => enregistrer(cle)));
    assert.equal(new Set(pieces.map((p) => p.id)).size, 1);
    assert.deepEqual(await combien(cle), { pieces: 1, captures: 1 });
  });

  it("la clé d'une autre personne étrangère à la société reste refusée", async () => {
    const cle = `${marque}-etranger`;
    await enregistrer(cle);
    const etranger = await creerCompte(`b-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(etranger);
    await assert.rejects(enregistrer(cle, { qui: etranger.id }));
    assert.deepEqual(await combien(cle), { pieces: 1, captures: 1 });
  });
});
