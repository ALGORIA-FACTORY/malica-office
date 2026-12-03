/**
 * Le rattrapage de la facturation automatique a un plafond haut, lu en base (R-11).
 *
 * `plateforme.facturation_auto_regler` ne refusait que `rattrapage_mois < 1` : une fenêtre de 100000 mois
 * se réglait, et chaque passage du robot aurait réexaminé des années de périodes. Le plafond est la ligne la plus
 * récente de `plateforme.bornes_facturation_auto` (douze mois au lancement), jamais un nombre du code : un refus
 * nommé, traduit, qui porte la valeur ; une borne absente se refuse, jamais « sans plafond ».
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/le-rattrapage-a-un-plafond-en-base.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, enPersonne, pool } from "./decor-d-avance.ts";
import { aBlanc, refuser, socle } from "./decor-des-silences.ts";

const POSER = "select plateforme.facturation_auto_regler($1, false, $2, 'essai du plafond')";

describe("le rattrapage a un plafond haut, posé en base", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le plafond semé est de douze mois, lu par une fonction", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ m: number }>(
        "select plateforme.facturation_auto_rattrapage_max() as m",
      );
      assert.equal(rows[0]!.m, 12);
    });
  });

  it("au-dessus du plafond, le refus est nommé et porte la valeur ; au plafond et en dessous, c'est admis", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      for (const perimetre of ["cabinets", "pme"]) {
        for (const mois of [13, 100000]) {
          await refuser(
            db,
            s.operateur,
            POSER,
            [perimetre, mois],
            /^refus\.facturation_auto\.rattrapage_trop_long\?max=12$/,
          );
        }
      }
      // Le plancher reste ce qu'il était.
      await refuser(
        db,
        s.operateur,
        POSER,
        ["pme", 0],
        /^refus\.facturation_auto\.rattrapage_hors_bornes$/,
      );
      await enPersonne(db, s.operateur);
      for (const mois of [1, 2, 6, 12]) {
        await db.query(POSER, ["cabinets", mois]);
        const { rows } = await db.query<{ m: number }>(
          "select rattrapage_mois as m from plateforme.reglages_facturation_auto where perimetre = 'cabinets' order by rang desc limit 1",
        );
        assert.equal(rows[0]!.m, mois, `${mois} mois se règlent`);
      }
    });
  });

  it("le plafond vient de la base : une borne plus récente le déplace, sans toucher au code", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await db.query("reset role");
      await db.query(
        "insert into plateforme.bornes_facturation_auto (rattrapage_mois_max, motif) values (3, 'essai')",
      );
      await refuser(db, s.operateur, POSER, ["pme", 4], /rattrapage_trop_long\?max=3$/);
      await enPersonne(db, s.operateur);
      await db.query(POSER, ["pme", 3]);
      // Une borne s'ajoute, elle ne se réécrit pas.
      await db.query("reset role");
      await db.query("savepoint reecrire");
      await assert.rejects(
        db.query("update plateforme.bornes_facturation_auto set rattrapage_mois_max = 99"),
      );
      await db.query("rollback to savepoint reecrire");
    });
  });

  it("sans borne, la porte refuse bruyamment au lieu de ne rien plafonner", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await db.query("reset role");
      await db.query(
        "alter table plateforme.bornes_facturation_auto disable trigger bornes_facturation_auto_ne_se_reecrivent_pas",
      );
      await db.query("delete from plateforme.bornes_facturation_auto");
      await refuser(db, s.operateur, POSER, ["pme", 1], /^refus\.referentiel\.manquant$/);
    });
  });

  it("la borne se lit de la plateforme, pas d'une société", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await enPersonne(db, s.operateur);
      const { rows } = await db.query("select 1 from plateforme.bornes_facturation_auto");
      assert.equal(rows.length, 1, "l'opérateur la voit");
    });
  });
});
