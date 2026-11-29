/**
 * La tour liste tout ce qui attend une personne (lot S1, R8) : une ligne par objet bloqué, sa cause
 * nommée, sa porte quand elle existe, et un compteur qui dit le total sans qu'on ouvre chaque onglet.
 *
 * Les familles qui naissent d'un défaut (une licence en erreur au passage, une demande qui ne se pose
 * pas) sont couvertes par `un-silence-de-facturation-se-dit-et-se-rejoue` ; ici, la liste complète, son
 * résumé et son accès.
 */

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc, jourDe, passer } from "./decor-d-avance.ts";
import { decor, enPersonne, ouvrirLePerimetrePme } from "./decor-de-facture.ts";

interface Ligne {
  famille: string;
  objet_id: string;
  cle_du_refus: string | null;
  porte: string | null;
}
interface Resume {
  n: number;
  plus_ancien: string | null;
  par_famille: Record<string, number>;
}

const lire = (db: pg.PoolClient, operateur: string) =>
  enPersonne(db, operateur, async () => {
    const lignes = (await db.query<Ligne>("select * from plateforme.a_traiter()")).rows;
    const resume = (await db.query<{ r: Resume }>("select plateforme.a_traiter_resume() as r"))
      .rows[0]!.r;
    const etat = (
      await db.query<{ e: { a_traiter: Resume } }>("select plateforme.facturation_auto_etat() as e")
    ).rows[0]!.e;
    return { lignes, resume, etat };
  });

describe("la tour liste tout ce qui attend une personne", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("chaque famille bloquée est une ligne, le résumé compte les mêmes lignes, l'état de la facturation le porte", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      // Une licence en erreur au passage (titulaire sans nom) : famille « passage_en_erreur ».
      await db.query("update identity.profiles set display_name = '' where user_id = $1", [
        d.titulaire,
      ]);
      await passer(db, await jourDe(db, 0));
      // Une descente refusée, plus récente que toute autre demande de la licence.
      await db.query(
        `insert into facturation.descentes_programmees
           (licence_id, offre_code, effet_le, demandee_par, statut, traitee_le, motif_fin)
         values ($1, 'solo', current_date, $2, 'refusee', now(), 'refus.descente.test')`,
        [d.licence, d.titulaire],
      );

      const { lignes, resume, etat } = await lire(db, d.operateur);
      const ici = lignes.filter((l) => l.objet_id === d.licence);
      const passage = ici.find((l) => l.famille === "passage_en_erreur");
      assert.ok(passage, "la licence en erreur est dans la liste");
      assert.equal(passage.porte, "plateforme.facturation_rejouer");
      const descente = ici.find((l) => l.famille === "descente_refusee");
      assert.ok(descente, "la descente refusée est dans la liste, avec sa cause");
      assert.equal(descente.cle_du_refus, "refus.descente.test");

      assert.equal(resume.n, lignes.length, "le compteur compte exactement les lignes");
      const parFamille = new Map<string, number>();
      for (const l of lignes) parFamille.set(l.famille, (parFamille.get(l.famille) ?? 0) + 1);
      assert.deepEqual(resume.par_famille, Object.fromEntries(parFamille));
      assert.deepEqual(etat.a_traiter, resume, "l'état de la facturation porte le même résumé");
    });
  });

  it("la liste et le compteur sont réservés à la plateforme", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      for (const sql of ["plateforme.a_traiter()", "plateforme.a_traiter_resume()"]) {
        await db.query("savepoint s");
        await assert.rejects(
          () => enPersonne(db, d.titulaire, () => db.query(`select * from ${sql}`)),
          /refus\.reserve\.plateforme/,
        );
        await db.query("rollback to savepoint s");
      }
    });
  });
});
