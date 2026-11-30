/**
 * Un dossier sans fuseau n'est pas « ok » (lot S1b, audit des silences S24, R8).
 *
 * Avant : le tour des échéances qui approchent passait les dossiers sans fuseau (`passes`), ne le disait
 * qu'à la console, et la tâche se déclarait `ok`. Le cabinet ne recevait jamais l'alerte de ses
 * échéances, sans que personne ne le sache. Après : le dossier est un blocage nommé (famille
 * « echeance_sans_fuseau »), listé par la tour avec sa porte (`public.cabinet_fuseau_definir`), levé
 * dès qu'un fuseau existe ; et le jugement de la tâche est `erreur` tant qu'un dossier est passé.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { jugerLesEcheances } from "../notifications/demarrer-les-echeances-qui-approchent.ts";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne, uneOrganisation } from "./decor-de-facture.ts";

/** Un cabinet sans fuseau (ni le sien, ni celui de sa juridiction) avec une échéance dans le préavis. */
async function unCabinetSansFuseau(db: pg.PoolClient): Promise<string> {
  const cabinet = await uneOrganisation(db, "cabinet", "Cabinet sans fuseau");
  // Ni fuseau propre, ni calendrier de juridiction : la juridiction « ZZ » n'en a pas.
  await db.query(
    "update identity.organizations set fuseau = null, jurisdiction = 'ZZ' where id = $1",
    [cabinet],
  );
  await db.query(
    `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id, status)
     select $1, 'essai', 'essai-s24', 'p', current_date + 1,
            (select p.id from ref.jurisdiction_packs p order by p.id limit 1), 'a_venir'`,
    [cabinet],
  );
  return cabinet;
}

const ouvertes = (db: pg.PoolClient, cabinet: string) =>
  db
    .query<{ cle: string }>(
      `select b.cle from facturation.blocages_ouverts_v b
        where b.famille = 'echeance_sans_fuseau' and b.objet = $1`,
      [cabinet],
    )
    .then((r) => r.rows);

describe("un dossier sans fuseau", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le tour le compte ET le nomme : blocage ouvert, tour, porte ; le fuseau le lève", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const cabinet = await unCabinetSansFuseau(db);
      const { rows } = await db.query<{ r: { passes: number } }>(
        "select notif.echeances_qui_approchent() as r",
      );
      assert.ok(rows[0]!.r.passes >= 1, "le dossier est passé");
      const o = await ouvertes(db, cabinet);
      assert.equal(o.length, 1, "le dossier passé est un état nommé, pas un compteur de console");
      assert.equal(o[0]!.cle, "refus.fuseau.dossier_non_defini");

      const tour = await enPersonne(
        db,
        d.operateur,
        async () =>
          (
            await db.query<{ objet_id: string; porte: string }>(
              "select * from plateforme.a_traiter() where famille = 'echeance_sans_fuseau'",
            )
          ).rows,
      );
      assert.ok(
        tour.some((l) => l.objet_id === cabinet && l.porte === "public.cabinet_fuseau_definir"),
      );

      // Rejouer ne double rien.
      await db.query("select notif.echeances_qui_approchent()");
      assert.equal((await ouvertes(db, cabinet)).length, 1);

      // Le fuseau défini, le tour suivant lève le blocage.
      await db.query("update identity.organizations set fuseau = 'Africa/Tunis' where id = $1", [
        cabinet,
      ]);
      await db.query("select notif.echeances_qui_approchent()");
      assert.equal((await ouvertes(db, cabinet)).length, 0);
    });
  });

  it("la tâche se juge en erreur dès qu'un dossier est passé, ok sinon", () => {
    const base = { preavis: 3, dites: 0, destinataires: 0 };
    assert.equal(jugerLesEcheances({ ...base, passes: 1 }).issue, "erreur");
    assert.equal(jugerLesEcheances({ ...base, passes: 0 }).issue, "ok");
    assert.equal(jugerLesEcheances({ ...base, preavis: null, passes: 0 }).resultat, "sans_preavis");
  });
});
