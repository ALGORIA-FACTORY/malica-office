/**
 * Une violation d'exclusion reste un échec nommé : le robot ne la prend pas pour « déjà fait » (R8).
 *
 * `fabrique.facturation_des_pme` rangeait sous « déjà » la violation d'unicité (une demande à payer
 * existe déjà : c'est vrai) ET la violation d'exclusion (deux périodes ou deux factures sur un même
 * jour : une anomalie). La seconde disparaissait du compte rendu, avec un mois sans couverture.
 *
 * L'épreuve remplace, le temps de sa transaction, la porte qui rend une licence due par une porte qui
 * échoue de la façon voulue, puis laisse le robot passer :
 *  - une exclusion violée : un échec compté, nommé par sa clé, lisible au détail du passage ; rien n'est
 *    compté « déjà » ;
 *  - une unicité violée : « déjà », comme avant, sans échec.
 * La définition d'origine est relue dans le catalogue (jamais recopiée) et rejouée ; la transaction
 * est de toute façon annulée. Les dates sont littérales.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-violation-d-exclusion-n-est-pas-un-deja.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, aBlanc, passer, pool, regler, socle, unePme } from "./decor-d-avance.ts";

type Db = Parameters<Parameters<typeof aBlanc>[0]>[0];

const JOUR = "2035-01-10";

interface BilanPme {
  erreurs: number;
  deja_emises: number;
  demandes: number;
  detail_erreurs: Array<{ licence: string; cle: string; etat: string }>;
}

/**
 * Le robot passe `JOUR` alors que la porte qui rend la licence due échoue avec `etat` et `cle` pour la
 * licence de l'épreuve, et ne rend rien pour toute autre (la base peut porter d'autres licences : le
 * compte rendu du passage ne compte alors que la nôtre).
 */
async function passerQuandLaPorteEchoue(db: Db, etat: string, cle: string, avecDemande = false) {
  const s = await socle(db);
  const p = await unePme(db, JOUR, "team");
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  await regler(db, s, "pme", true);
  await db.query("reset role");
  if (avecDemande) {
    // Une demande à payer existe réellement (la porte d'origine la pose) : l'unicité qui la dit « déjà »
    // dit vrai. Sans elle (ni période en vigueur), un conflit d'unicité inattendu se nomme (S1).
    await db.query(
      `select facturation.du_a_payer($1, $2::date,
              (select r.decide_par from plateforme.reglages_facturation_auto r
                where r.perimetre = 'pme' order by r.decide_le desc limit 1))`,
      [p.licence, JOUR],
    );
  }
  await db.query(
    `create or replace function facturation.du_a_payer(p_licence uuid, p_jour date, p_acteur uuid)
       returns jsonb language plpgsql security definer set search_path = ''
       as $$ begin
         if p_licence = '${p.licence}'::uuid then raise exception '${cle}' using errcode = '${etat}'; end if;
         return null;
       end $$`,
  );
  const bilan = await passer(db, JOUR);
  return { p, pme: bilan.pme as unknown as BilanPme };
}

describe("une violation d'exclusion n'est pas un déjà-fait", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une exclusion violée est un échec nommé et compté, jamais un « déjà »", async () => {
    await aBlanc(async (db) => {
      const { p, pme } = await passerQuandLaPorteEchoue(
        db,
        "exclusion_violation",
        "refus.periode.chevauche",
      );
      assert.equal(pme.erreurs, 1, "l'échec est compté");
      assert.equal(pme.deja_emises, 0, "rien n'est compté « déjà »");
      assert.equal(pme.demandes, 0);
      assert.deepEqual(
        pme.detail_erreurs.map((e) => ({ licence: e.licence, cle: e.cle, etat: e.etat })),
        [{ licence: p.licence, cle: "refus.periode.chevauche", etat: "23P01" }],
        "l'échec est nommé par sa clé et son état",
      );
    });
  });

  it("une unicité violée reste un « déjà » : la demande existe, aucun échec", async () => {
    await aBlanc(async (db) => {
      const { pme } = await passerQuandLaPorteEchoue(
        db,
        "unique_violation",
        "refus.demande.existe",
        true,
      );
      assert.equal(pme.deja_emises, 1, "la demande déjà ouverte est comptée « déjà »");
      assert.equal(pme.erreurs, 0, "ce n'est pas un échec");
    });
  });
});
