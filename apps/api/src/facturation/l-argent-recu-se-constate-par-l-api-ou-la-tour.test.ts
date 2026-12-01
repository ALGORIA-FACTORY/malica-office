/**
 * L'argent reçu ne se constate que par l'API ou la Tour (F-02, audit de sécurité).
 *
 * Un paiement « payé » chez un prestataire qui fait entrer l'argent (ClicToPay, Flouci…) ne s'inscrit
 * que par la porte de service de l'API, appelée après la réponse du prestataire, ou par la Tour. Un
 * payeur authentifié ne peut pas se déclarer payé lui-même : sans cette garde, un simple appel à
 * `paiement_inscrire(..., 'paye', ...)` faisait naître une facture sans un millime reçu.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/l-argent-recu-se-constate-par-l-api-ou-la-tour.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import {
  commeLApi,
  constaterLArgent,
  decor,
  enPersonne,
  releveDuCabinet,
  uneComptabilite,
} from "./decor-de-facture.ts";

async function unLienOuvert(db: pg.PoolClient) {
  const d = await decor(db, "solo", "2026-11-01");
  const c = await uneComptabilite(db, d);
  await db.query(
    `insert into facturation.acces
       (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
        propose_le, propose_par, repondu_le, repondu_par, effet_du)
     values ($1, $2, 'cabinet', $3, 'solo', (ref.offre_a('solo', '2026-11-01'::date)).effective_from,
             'actif', '2026-11-01', $4, '2026-11-01', $5, '2026-11-01')`,
    [d.tenant, d.licence, c.cabinet, c.expert, d.titulaire],
  );
  const releve = await releveDuCabinet(db, c.cabinet, "2026-11-01", d.operateur);
  await enPersonne(db, c.expert, async () => {
    await db.query(
      `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
       select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', 'REF-F02',
                'https://test.clictopay.com/pay/REF-F02', '{}', 'visa') from cgv`,
      [releve.paiement_id],
    );
  });
  return { expert: c.expert, paiement: releve.paiement_id };
}

const etat = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<{ etat: string }>(
      "select etat from facturation.paiements_en_ligne_v where paiement_id = $1",
      [paiement],
    )
  ).rows[0]!.etat;

describe("l'argent reçu ne se constate que par l'API ou la Tour", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le payeur ne peut pas inscrire « payé » lui-même", async () => {
    await aBlanc(async (db) => {
      const { expert, paiement } = await unLienOuvert(db);
      await assert.rejects(
        () =>
          enPersonne(db, expert, () =>
            db.query(
              `select public.paiement_inscrire($1::uuid, 'paye', 'clictopay', 'REF-F02', null,
                        '{"unites_encaissees": "1"}')`,
              [paiement],
            ),
          ),
        /refus\.paiement\.constat_reserve/,
      );
      assert.notEqual(await etat(db, paiement), "paye", "rien n'a été constaté");
    });
  });

  it("un payeur authentifié ne peut pas appeler la porte de service", async () => {
    await aBlanc(async (db) => {
      const { expert, paiement } = await unLienOuvert(db);
      await assert.rejects(
        () =>
          enPersonne(db, expert, () =>
            db.query(
              "select public.paiement_constat_de_l_api($1::uuid, 'clictopay', 'REF-F02', '{}'::jsonb)",
              [paiement],
            ),
          ),
        (e: { code?: string }) => e.code === "42501",
      );
    });
  });

  it("la porte de service constate l'argent ; montant et prestataire restent contrôlés", async () => {
    await aBlanc(async (db) => {
      const { expert, paiement } = await unLienOuvert(db);
      await assert.rejects(
        () =>
          enPersonne(db, expert, () =>
            commeLApi(db, () =>
              db.query(
                `select public.paiement_constat_de_l_api($1::uuid, 'clictopay', 'REF-F02',
                          '{"unites_encaissees": "1"}'::jsonb)`,
                [paiement],
              ),
            ),
          ),
        /paiement\.montant_different/,
      );
      assert.notEqual(await etat(db, paiement), "paye");
      await enPersonne(db, expert, () => constaterLArgent(db, paiement, "REF-F02"));
      assert.equal(await etat(db, paiement), "paye");
    });
  });
});
