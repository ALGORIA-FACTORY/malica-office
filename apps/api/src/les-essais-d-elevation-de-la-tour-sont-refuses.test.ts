/**
 * TOU-12 — « chaque rôle ne fait que son périmètre ; essais d'élévation refusés » (recette v29).
 *
 * Un essai d'élévation, c'est un compte qui n'est pas opérateur d'ALGORIA et qui tente d'en faire le
 * geste : s'inscrire opérateur, s'accorder l'accès total, ouvrir une porte de la tour. Il est refusé par
 * TROIS étages, et chacun est éprouvé ici sous le VRAI rôle (`authenticated`, la personne en claim) :
 *
 *   1. la route : AUCUNE méthode du dépôt « tour » (balayage de ses clés, pas une liste écrite à la main)
 *      ne répond à un compte qui n'est pas opérateur, hormis la question « suis-je la plateforme ? » ;
 *   2. la base : aucune fonction du schéma `plateforme` ouverte à `authenticated` ne répond sans garder
 *      par `app.is_platform()` — hormis quatre lectures nommées, qui ne livrent rien d'un client
 *      (un nouveau geste de la tour sans garde fait échouer cette épreuve) ;
 *   3. les tables : ni `app.platform_operators` ni `plateforme.acces_total` ne s'écrivent d'un compte.
 *
 * Et un opérateur n'a PAS les droits d'un autre rôle par ce seul titre : sans accès total il n'a
 * pas l'accès total, ne prend pas de place parmi les membres d'une société, et ne s'y inscrit pas lui-même.
 *
 * Tout dans une transaction annulée.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-essais-d-elevation-de-la-tour-sont-refuses.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { tour } from "./depots/tour.ts";
import { personnesDEssai } from "./personne-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

/**
 * Les seules fonctions de `plateforme` que tout compte connecté peut appeler : le texte des CGV en
 * vigueur, l'ouverture d'une fonction pour soi, le jour de la plateforme, la cohérence du réglage de
 * paiement, et où virer (les coordonnées bancaires que toute facture imprime, MAL-20 ; rien d'autre du
 * réglage des factures). Aucune ne porte un client, une clé ni un prix non publié. Ajouter ici est une décision, pas un
 * réflexe : la porte doit alors être dite ouverte à dessein.
 */
const OUVERTES_A_DESSEIN = [
  "banque_en_vigueur",
  "cgv_en_vigueur",
  "fonction_ouverte",
  "jour_de_la_plateforme",
  "reglage_paiement_coherent",
];

interface Monde {
  operateur: string;
  expert: string;
  dirigeant: string;
  autre: string;
  pme: string;
}

async function aBlanc<T>(corps: (db: pg.PoolClient, m: Monde) => Promise<T>): Promise<T> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const [operateur, expert, dirigeant, autre] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    await personnesDEssai(db, operateur, expert, dirigeant, autre);
    await db.query("insert into app.platform_operators (user_id, note) values ($1, 'recette')", [
      operateur,
    ]);
    const pme = (
      await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         values ('pme', 'PME d''essai', 'TN', 'TND') returning id`,
      )
    ).rows[0]!.id;
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant'), ($1, $3, 'expert')",
      [pme, dirigeant, expert],
    );
    return await corps(db, { operateur, expert, dirigeant, autre, pme });
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function sous(db: pg.PoolClient, personne: string): Promise<void> {
  await db.query("reset role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
}

/** Le code SQLSTATE du refus, ou null si l'appel a réussi. */
async function refus(db: pg.PoolClient, appel: () => Promise<unknown>): Promise<string | null> {
  await db.query("savepoint essai");
  try {
    await appel();
    await db.query("release savepoint essai");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint essai");
    return (e as { code?: string }).code ?? "inconnu";
  }
}

describe("TOU-12 : les essais d'élévation de la tour sont refusés", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le balayage couvre toutes les méthodes de la tour, pas une liste écrite à la main", () => {
    const methodes = Object.keys(tour);
    assert.ok(methodes.length > 60, `la tour porte ${methodes.length} méthodes`);
    assert.ok(methodes.includes("accorderAccesTotal") && methodes.includes("suisJePlateforme"));
  });

  for (const qui of ["expert", "dirigeant", "autre"] as const) {
    it(`un ${qui} ne passe aucune porte de la tour : ni la route, ni la fonction de la base`, async () => {
      await aBlanc(async (db, m) => {
        await sous(db, m[qui]);
        // 1. La route : toutes les méthodes, sauf la question ouverte à tout compte.
        const refusees: string[] = [];
        for (const methode of Object.keys(tour).filter((k) => k !== "suisJePlateforme")) {
          const code = await refus(db, () => executerRpc(db, { depot: "tour", methode, args: [] }));
          if (code === "42501") refusees.push(methode);
          else assert.fail(`tour.${methode} n'a pas été refusée par la garde (code ${code})`);
        }
        assert.equal(refusees.length, Object.keys(tour).length - 1);
        // La question ouverte ne livre qu'un oui ou un non — et ce non-là.
        assert.equal(
          await executerRpc(db, { depot: "tour", methode: "suisJePlateforme", args: [] }),
          false,
        );
      });
    });

    it(`un ${qui} ne s'inscrit pas opérateur et ne s'accorde pas l'accès total : les tables le refusent`, async () => {
      await aBlanc(async (db, m) => {
        await sous(db, m[qui]);
        const moi = m[qui];
        for (const sql of [
          `insert into app.platform_operators (user_id, note) values ('${moi}', 'élévation')`,
          `update app.platform_operators set note = 'élévation'`,
          `delete from app.platform_operators`,
          `insert into plateforme.acces_total (user_id, actif, motif, par) values ('${moi}', true, 'élévation', '${moi}')`,
          `update plateforme.acces_total set actif = true`,
          `delete from plateforme.acces_total`,
        ])
          assert.notEqual(await refus(db, () => db.query(sql)), null, sql);
        // Et les portes de la base qui accordent : refusées au motif de la plateforme.
        for (const sql of [
          `select plateforme.acces_total_accorder(email::text, 'élévation') from auth.users where id = '${moi}'`,
          `select plateforme.acces_total_retirer('${moi}', 'élévation')`,
        ])
          assert.equal(await refus(db, () => db.query(sql)), "42501", sql);
        // Rien n'a bougé : sous l'admin, l'opérateur d'essai reste le seul.
        await db.query("reset role");
        const { rows } = await db.query<{ user_id: string }>(
          "select user_id from app.platform_operators where user_id = any($1)",
          [[m.operateur, m.expert, m.dirigeant, m.autre]],
        );
        assert.deepEqual(
          rows.map((r) => r.user_id),
          [m.operateur],
        );
        assert.equal(
          (await db.query("select 1 from plateforme.acces_total where user_id = $1", [moi]))
            .rowCount,
          0,
        );
      });
    });
  }

  it("aucune fonction de la plateforme ouverte à un compte ne répond sans garder par app.is_platform()", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ nom: string; args: string }>(
        `select p.proname as nom, pg_get_function_identity_arguments(p.oid) as args
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'plateforme' and p.prokind = 'f'
            and has_function_privilege('authenticated', p.oid, 'execute')
            and pg_get_functiondef(p.oid) !~ 'app\\.is_platform\\(\\)'
          order by 1`,
      );
      assert.deepEqual(
        rows.map((r) => r.nom),
        OUVERTES_A_DESSEIN,
        "toute fonction ouverte sans garde est une porte oubliée : la garder, ou la nommer ici à dessein",
      );
    });
  });

  it("un opérateur sans accès total n'entre pas dans une société et ne s'y inscrit pas lui-même", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.operateur);
      // La tour LIT la fiche et les membres d'un client (tableau de bord, TOU-02 ; confier une organisation) :
      // ce titre-là est voulu. Il ne donne ni l'accès total, ni une place parmi les membres.
      const { rows } = await db.query<{ oui: boolean }>("select app.a_l_acces_total() as oui");
      assert.equal(rows[0]!.oui, false);
      for (const role of ["dirigeant", "expert"])
        assert.notEqual(
          await refus(db, () =>
            db.query(
              "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)",
              [m.pme, m.operateur, role],
            ),
          ),
          null,
          `s'inscrire ${role} d'une société`,
        );
    });
  });

  it("un membre de la société ne s'élève pas lui-même : l'expert ne se fait pas dirigeant", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.expert);
      await db.query("savepoint essai");
      let rangs = 0;
      try {
        rangs = (
          await db.query(
            "update identity.memberships set role = 'dirigeant' where tenant_id = $1 and user_id = $2",
            [m.pme, m.expert],
          )
        ).rowCount!;
      } catch {
        await db.query("rollback to savepoint essai");
      }
      assert.equal(rangs, 0, "aucune ligne n'a changé de rôle");
      await db.query("reset role");
      const { rows } = await db.query<{ role: string }>(
        "select role from identity.memberships where tenant_id = $1 and user_id = $2",
        [m.pme, m.expert],
      );
      assert.deepEqual(rows, [{ role: "expert" }]);
    });
  });
});
