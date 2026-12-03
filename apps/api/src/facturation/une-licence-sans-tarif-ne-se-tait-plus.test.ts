/**
 * Une licence sans tarif ne se tait plus (recette du 28 novembre 2026, lot C, point 3, T18).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Mesuré à la recette : une licence dont l'offre est datée d'AVANT la grille du 17 octobre 2026
 * (`offre_depuis` < 17/10/2026) n'a aucune ligne de grille (`ref.offre_a` ne rend rien). Elle
 * disparaît de `facturation.periodes_v` : ni demande à payer, ni facture, ni erreur, ni trace.
 * Le service continue, la facture ne naît jamais, et personne ne le sait.
 *
 * Ce que le correctif fait — et ne fait pas :
 *
 *   - il NE FIXE PAS de tarif : lequel s'applique à un client plus ancien que la grille est une
 *     décision commerciale du CEO (INCERTAIN : grille du 17 ou du 19 octobre, ou prix d'origine
 *     du contrat) ; aucune facture ni demande ne naît donc encore pour cette licence ;
 *   - il la REND VISIBLE : `facturation.licences_sans_tarif()` la liste ; chaque passage du
 *     robot la compte (`cycle_de_vie.sans_tarif`) et le compte entre dans les erreurs du passage
 *     (le robot ne finit plus « ok ») ; un événement d'audit est posé UNE fois par licence ; la
 *     tour la lit (`plateforme.facturation_auto_etat().licences_sans_tarif`).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-licence-sans-tarif-ne-se-tait-plus.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { erreursDuBilan } from "./demarrer-la-facturation.ts";
import {
  ADMIN,
  pool,
  aBlanc,
  socle,
  regler,
  unePme,
  jourDe,
  enPersonne,
  passer,
  facturesDuTitulaire,
  type Pme,
  type Socle,
} from "./decor-d-avance.ts";

/** Avant la première ligne de grille (17 octobre 2026). */
const AVANT_LA_GRILLE = "2026-09-01";

async function unePmeAncienne(db: pg.PoolClient): Promise<{ s: Socle; p: Pme; jour: string }> {
  const s = await socle(db);
  const jour = await jourDe(db);
  const p = await unePme(db, AVANT_LA_GRILLE, "solo");
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  await regler(db, s, "pme", true);
  return { s, p, jour };
}

async function evenementsDAudit(db: pg.PoolClient, licence: string): Promise<number> {
  await db.query("reset role");
  return Number(
    (
      await db.query<{ n: string }>(
        `select count(*)::text as n from audit.event_log
          where action = 'facturation.licence_sans_tarif' and object_id = $1`,
        [licence],
      )
    ).rows[0]!.n,
  );
}

describe("une licence sans tarif ne se tait plus", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le passage du robot la compte, la signale une fois, et finit en erreur", async () => {
    await aBlanc(async (db) => {
      const { p, jour } = await unePmeAncienne(db);

      const un = await passer(db, jour);
      assert.ok(
        (un.cycle_de_vie?.sans_tarif ?? 0) >= 1,
        "le bilan du jour compte la licence sans tarif",
      );
      assert.ok((un.cycle_de_vie?.sans_tarif_signalees ?? 0) >= 1, "elle est signalée");
      assert.ok(erreursDuBilan(un) >= 1, "le passage ne finit plus « ok » : le tic le voit");
      assert.equal(await evenementsDAudit(db, p.licence), 1, "un événement d'audit");

      const deux = await passer(db, await jourDe(db, 1));
      assert.ok((deux.cycle_de_vie?.sans_tarif ?? 0) >= 1, "toujours comptée au passage suivant");
      assert.equal(deux.cycle_de_vie?.sans_tarif_signalees, 0, "mais plus re-signalée");
      assert.ok(erreursDuBilan(deux) >= 1, "et toujours une erreur tant qu'elle n'a pas de tarif");
      assert.equal(await evenementsDAudit(db, p.licence), 1, "l'audit n'est pas répété");
    });
  });

  it("aucun tarif n'est inventé : ni facture ni demande à payer ne naissent", async () => {
    await aBlanc(async (db) => {
      const { p, jour } = await unePmeAncienne(db);
      await passer(db, jour);
      await passer(db, await jourDe(db, 40));
      assert.deepEqual(await facturesDuTitulaire(db, p.licence), [], "aucune facture");
      const { rows } = await db.query("select * from facturation.demande_due_ouverte($1::uuid)", [
        p.licence,
      ]);
      assert.equal(rows.length, 0, "aucune demande à payer ouverte");
    });
  });

  it("la liste dit pourquoi : la licence, son offre et sa date, rien d'autre", async () => {
    await aBlanc(async (db) => {
      const { p } = await unePmeAncienne(db);
      const saine = await unePme(db, await jourDe(db), "solo");
      const { rows } = await db.query<{
        licence_id: string;
        offre_code: string;
        offre_depuis: string;
        source: string;
      }>(
        `select licence_id, offre_code, offre_depuis::text, source
           from facturation.licences_sans_tarif()
          where licence_id in ($1, $2)`,
        [p.licence, saine.licence],
      );
      assert.deepEqual(rows, [
        {
          licence_id: p.licence,
          offre_code: "solo",
          offre_depuis: AVANT_LA_GRILLE,
          source: "licence",
        },
      ]);
    });
  });

  it("la tour la voit ; un client n'a aucun accès à la liste", async () => {
    await aBlanc(async (db) => {
      const { s, p, jour } = await unePmeAncienne(db);
      await passer(db, jour);
      await enPersonne(db, s.operateur);
      const { rows } = await db.query<{
        r: { licences_sans_tarif: { nombre: number; plus_ancienne_depuis: string | null } };
      }>("select plateforme.facturation_auto_etat() as r");
      const t = rows[0]!.r.licences_sans_tarif;
      assert.ok(t.nombre >= 1, "la tour compte la licence");
      assert.ok(
        t.plus_ancienne_depuis !== null && t.plus_ancienne_depuis <= AVANT_LA_GRILLE,
        "elle dit depuis quand",
      );

      await enPersonne(db, p.titulaire);
      await assert.rejects(
        db.query("select * from facturation.licences_sans_tarif()"),
        /permission denied|refus/,
      );
    });
  });
});
