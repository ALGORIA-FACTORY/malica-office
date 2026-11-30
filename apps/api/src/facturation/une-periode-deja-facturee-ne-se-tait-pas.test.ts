/**
 * Une période déjà facturée ne se tait pas (lot S1b, audit des silences S22, R8).
 *
 * S22 visait `facturation.emission_du_titulaire`, dont la garde « deja » comptait aussi une facture
 * annulée et dont les sorties « rien » / « couvert » ne laissaient aucune trace. Cette fonction n'existe
 * plus (le modèle de période, 20261231395200, l'a remplacée par `emission_de_la_licence`) : le constat
 * est traité par ce modèle. Ce test le prouve, au lieu de le supposer :
 *   1. la fonction visée n'existe plus (aucun chemin silencieux résiduel) ;
 *   2. une période déjà facturée n'est jamais « sautée » : le second appel refuse par une erreur, il ne
 *      rend pas un succès vide ;
 * INCERTAIN : l'index `factures_une_par_payeur_nature_et_debut` compte encore une facture annulée ;
 * refacturer une période annulée lèverait une violation d'unicité (bruyante, mais sans clé de refus).
 * À confirmer avec le chemin d'annulation de S07 (lot S1b-A) avant d'y toucher.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { pool, aBlanc } from "./decor-d-avance.ts";
import { decor } from "./decor-de-facture.ts";

describe("une période déjà facturée ne se tait pas (S22)", () => {
  after(async () => {
    await pool?.end();
  });

  it("la fonction aux sorties silencieuses n'existe plus", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query(
        `select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'facturation' and p.proname = 'emission_du_titulaire'`,
      );
      assert.equal(rows.length, 0);
    });
  });

  it("facturer deux fois la même période refuse, il ne rend pas un succès vide", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo", "2026-11-01");
      await db.query("select facturation.emission_de_la_licence($1, date '2026-11-01')", [
        d.licence,
      ]);
      await db.query("savepoint s");
      await assert.rejects(
        db.query("select facturation.emission_de_la_licence($1, date '2026-11-01')", [d.licence]),
      );
      await db.query("rollback to savepoint s");
    });
  });
});
