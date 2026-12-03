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

import { facturation } from "../depots/facturation.ts";
import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import {
  commeLApi,
  constaterLArgent,
  decor,
  enPersonne,
  releveDuCabinet,
  uneComptabilite,
} from "./decor-de-facture.ts";

/** Un relevé de cabinet à payer, sans page de paiement encore ouverte. */
async function unePageAOuvrir(db: pg.PoolClient) {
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
  return { expert: c.expert, paiement: releve.paiement_id, operateur: d.operateur };
}

/**
 * Les gestes de l'API tels qu'ils tournent en vrai : l'utilisateur de session est `malica_api` (le rôle de
 * connexion), la personne est sous `authenticated` avec ses claims. Un `reset role` du dépôt revient donc à
 * `malica_api`, jamais au propriétaire de la base.
 */
async function sousLAPI<T>(db: pg.PoolClient, qui: string, corps: () => Promise<T>): Promise<T> {
  await db.query("set local session authorization malica_api");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
  try {
    return await corps();
  } finally {
    await db.query("reset role");
    await db.query("reset session authorization");
  }
}

async function unLienOuvert(db: pg.PoolClient) {
  const { expert, paiement } = await unePageAOuvrir(db);
  await enPersonne(db, expert, async () => {
    await db.query(
      `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
       select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', 'REF-F02',
                'https://test.clictopay.com/pay/REF-F02', '{}', 'visa') from cgv`,
      [paiement],
    );
  });
  return { expert, paiement };
}

const lignesAVoir = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<{ n: string }>(
      "select count(*)::text as n from facturation.paiements_a_regulariser where paiement_id = $1",
      [paiement],
    )
  ).rows[0]!.n;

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
  // RC-3 : les autres constats du prestataire ne viennent, eux aussi, que de l'API.
  it("les portes de constat ne sont accordées qu'au rôle de l'API", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ porte: string; payeur: boolean; api: boolean }>(
        `select p as porte,
                has_function_privilege('authenticated', p::regprocedure, 'execute') as payeur,
                has_function_privilege('malica_api', p::regprocedure, 'execute') as api
           from unnest(array[
             'public.paiement_constat_de_l_api(uuid,text,text,jsonb,text)',
             'public.paiement_refus_de_l_api(uuid,text,text,jsonb)',
             'public.paiement_signaler_anomalie(uuid,text,text,jsonb)']) as p`,
      );
      assert.equal(rows.length, 3);
      for (const r of rows) {
        assert.equal(r.payeur, false, `${r.porte} : pas au payeur`);
        assert.equal(r.api, true, `${r.porte} : à l'API`);
      }
    });
  });

  it("un payeur ne peut pas polluer la file à régulariser par une fausse anomalie", async () => {
    await aBlanc(async (db) => {
      const { expert, paiement } = await unLienOuvert(db);
      await assert.rejects(
        () =>
          enPersonne(db, expert, () =>
            db.query(
              `select public.paiement_signaler_anomalie($1::uuid, 'clictopay', 'REF-F02',
                        '{"unites_encaissees": 1}'::jsonb)`,
              [paiement],
            ),
          ),
        (e: { code?: string }) => e.code === "42501",
      );
      assert.equal(await lignesAVoir(db, paiement), "0", "rien n'a été écrit dans la file");
      // L'API, elle, la signale, sous les claims de la personne qui paie.
      await enPersonne(db, expert, () =>
        commeLApi(db, () =>
          db.query(
            `select public.paiement_signaler_anomalie($1::uuid, 'clictopay', 'REF-F02',
                      '{"unites_encaissees": 1}'::jsonb)`,
            [paiement],
          ),
        ),
      );
      assert.equal(await lignesAVoir(db, paiement), "1");
    });
  });

  it("le payeur ne peut pas inscrire « refusé » lui-même ; l'API le constate", async () => {
    await aBlanc(async (db) => {
      const { expert, paiement } = await unLienOuvert(db);
      await assert.rejects(
        () =>
          enPersonne(db, expert, () =>
            db.query(
              "select public.paiement_inscrire($1::uuid, 'refuse', 'clictopay', 'REF-F02', null, '{}')",
              [paiement],
            ),
          ),
        /refus\.paiement\.constat_reserve/,
      );
      assert.equal(
        (
          await db.query(
            "select 1 from facturation.paiement_evenements where paiement_id = $1 and etat = 'refuse'",
            [paiement],
          )
        ).rowCount,
        0,
        "rien n'a été constaté",
      );
      await assert.rejects(
        () =>
          enPersonne(db, expert, () =>
            db.query(
              "select public.paiement_refus_de_l_api($1::uuid, 'clictopay', 'REF-F02', '{}'::jsonb)",
              [paiement],
            ),
          ),
        (e: { code?: string }) => e.code === "42501",
      );
      // Une référence qui n'est pas celle d'un lien ouvert reste refusée, même par l'API.
      await assert.rejects(
        () =>
          enPersonne(db, expert, () =>
            commeLApi(db, () =>
              db.query(
                "select public.paiement_refus_de_l_api($1::uuid, 'clictopay', 'AUTRE', '{}'::jsonb)",
                [paiement],
              ),
            ),
          ),
        /refus\.paiement\.prestataire_du_lien/,
      );
      await enPersonne(db, expert, () =>
        commeLApi(db, () =>
          db.query(
            "select public.paiement_refus_de_l_api($1::uuid, 'clictopay', 'REF-F02', '{}'::jsonb)",
            [paiement],
          ),
        ),
      );
      const { rows: refus } = await db.query(
        "select 1 from facturation.paiement_evenements where paiement_id = $1 and etat = 'refuse'",
        [paiement],
      );
      assert.equal(refus.length, 1, "l'API a constaté le refus");
      assert.equal(await lignesAVoir(db, paiement), "0", "un refus n'écrit rien à régulariser");
    });
  });

  it("le lien que prépare le payeur n'admet aucun détail libre et n'écrit rien à régulariser", async () => {
    await aBlanc(async (db) => {
      const { expert, paiement } = await unePageAOuvrir(db);
      const ouvrir = (detail: string) =>
        enPersonne(db, expert, () =>
          db.query(
            `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
             select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', 'REF-LIB',
                      'https://test.clictopay.com/pay/REF-LIB', $2::jsonb, 'visa') from cgv`,
            [paiement, detail],
          ),
        );
      await assert.rejects(
        () => ouvrir('{"unites_encaissees": 1, "x": "libre"}'),
        /refus\.saisie\.mal_formee/,
      );
      assert.notEqual(await etat(db, paiement), "lien_cree");
      await ouvrir("{}");
      assert.equal(await etat(db, paiement), "lien_cree", "le parcours légitime passe");
      assert.equal(await lignesAVoir(db, paiement), "0");
    });
  });
  it("le refus du simulateur passe par la porte de l'API, sous le vrai rôle de connexion", async () => {
    await aBlanc(async (db) => {
      const { expert, paiement, operateur } = await unePageAOuvrir(db);
      await enPersonne(db, operateur, () =>
        db.query(
          "select plateforme.paiement_regler('simulateur', null, 'https://staging.exemple.tn/', 'recette RC-3')",
        ),
      );
      await enPersonne(db, expert, async () => {
        await db.query("select set_config('malica.paiement_simulateur', 'oui', true)");
        await db.query(
          `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
           select public.paiement_inscrire($1::uuid, 'lien_cree', 'simulateur', 'sim-rc3',
                    'https://staging.exemple.tn/?simulateur=1', '{}', 'visa') from cgv`,
          [paiement],
        );
        await db.query("select set_config('malica.paiement_simulateur', '', true)");
      });
      // Tout le test tient dans une transaction : sans recul, le lien et le refus
      // porteraient le même instant et l'état lu dépendrait du tirage des id.
      await db.query(
        "alter table facturation.paiement_evenements disable trigger paiement_evenements_ne_se_reecrit_pas",
      );
      await db.query(
        "update facturation.paiement_evenements set le = le - interval '1 second' where paiement_id = $1",
        [paiement],
      );
      await db.query(
        "alter table facturation.paiement_evenements enable trigger paiement_evenements_ne_se_reecrit_pas",
      );
      const lu = await sousLAPI(db, expert, () =>
        facturation.simulerPaiement(db, paiement, "refuse"),
      );
      assert.equal(lu.etat, "refuse", "le dépôt a inscrit le refus par sa porte de service");
      assert.equal(await lignesAVoir(db, paiement), "0");
    });
  });
});
