/**
 * Les familles « releve_non_regle » et « lien_non_constate » de `plateforme.a_traiter_resume()`
 * (lot S1b, tâche de couverture d : un cas de test pour chacune).
 *
 *   - un relevé de comptabilité qu'aucune facture ne règle et dont le délai de blocage est passé
 *     attend une personne ; un relevé récent n'est pas encore listé ;
 *   - un lien de paiement ouvert depuis plus que sa validité, que le prestataire n'a ni payé ni refusé,
 *     est un lien non constaté ; dès qu'un « payé » du même lien existe, la ligne se ferme.
 * Le résumé compte chaque famille.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne, uneOrganisation, type Decor } from "./decor-de-facture.ts";

interface Ligne {
  famille: string;
  objet_id: string;
  porte: string | null;
}

const laTour = (db: pg.PoolClient, d: Decor, famille: string) =>
  enPersonne(
    db,
    d.operateur,
    async () =>
      (await db.query<Ligne>("select * from plateforme.a_traiter() where famille = $1", [famille]))
        .rows,
  );

const resume = (db: pg.PoolClient, d: Decor) =>
  enPersonne(
    db,
    d.operateur,
    async () =>
      (
        await db.query<{ r: { par_famille: Record<string, number> } }>(
          "select plateforme.a_traiter_resume() as r",
        )
      ).rows[0]!.r.par_famille,
  );

async function unReleve(db: pg.PoolClient, ageEnJours: number): Promise<string> {
  const cabinet = await uneOrganisation(db, "cabinet", "Cabinet au relevé");
  const { rows } = await db.query<{ id: string }>(
    `insert into facturation.releves_cabinet
       (cabinet_id, periode, etabli_le, abonnements, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise)
     values ($1, date_trunc('month', current_date - $2::int)::date, current_date - $2::int, 1,
             10.000, 0.19, 1.900, 1.000, 12.900, 'TND')
     returning id`,
    [cabinet, ageEnJours],
  );
  return rows[0]!.id;
}

describe("les familles releve_non_regle et lien_non_constate de la tour", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("releve_non_regle : un relevé ancien et non réglé est listé, un relevé du jour ne l'est pas", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const ancien = await unReleve(db, 400);
      const { rows: delai } = await db.query<{ n: number }>(
        "select blocage_jours::int as n from facturation.delais_du_releve()",
      );
      const recent = await unReleve(db, 0);
      const tour = await laTour(db, d, "releve_non_regle");
      assert.ok(
        tour.some((l) => l.objet_id === ancien),
        "le relevé ancien attend une personne",
      );
      assert.ok(
        delai[0]!.n > 0 && !tour.some((l) => l.objet_id === recent),
        "le relevé du jour n'a pas dépassé son délai de blocage",
      );
      // Sa porte (lot S1a, 20261231397810) : inscrire le virement reçu, signé et motivé ; sans elle la ligne
      // n'avait pas de geste (`null`, lot S0).
      assert.equal(tour.find((l) => l.objet_id === ancien)!.porte, "plateforme.virement_constater");
      assert.ok(((await resume(db, d))["releve_non_regle"] ?? 0) >= 1);
    });
  });

  it("lien_non_constate : un lien ouvert que personne n'a constaté est listé, puis se ferme au « payé »", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { rows: p } = await db.query<{ code: string }>(
        `select code from ref.recharges where effective_from <= current_date and prix_ht > 0
          order by rang, effective_from desc limit 1`,
      );
      const recharge = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ r: { recharge_id: string } }>(
          "select public.recharge_acheter($1, $2) as r",
          [p[0]!.code, d.tenant],
        );
        return rows[0]!.r.recharge_id;
      });
      const paiement = await enPersonne(db, d.titulaire, async () => {
        const { rows } = await db.query<{ p: { paiement_id: string } }>(
          "select public.paiement_recharge_preparer($1) as p",
          [recharge],
        );
        return rows[0]!.p.paiement_id;
      });
      // Le lien a été ouvert il y a un jour, bien au-delà de sa validité ; personne ne l'a constaté.
      await db.query(
        `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, lien, le)
         values ($1, 'lien_cree', 'clictopay', 'REF-LIEN', 'https://test.clictopay.com/pay/REF-LIEN',
                 now() - interval '1 day')`,
        [paiement],
      );
      const avant = await laTour(db, d, "lien_non_constate");
      const ligne = avant.find((l) => l.objet_id === paiement);
      assert.ok(ligne, "le lien non constaté est une ligne de la tour");
      assert.equal(ligne.porte, "plateforme.paiement_constater");
      assert.ok(((await resume(db, d))["lien_non_constate"] ?? 0) >= 1);

      await db.query(
        `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference)
         values ($1, 'paye', 'clictopay', 'REF-LIEN')`,
        [paiement],
      );
      const apres = await laTour(db, d, "lien_non_constate");
      assert.ok(!apres.some((l) => l.objet_id === paiement), "constaté : la ligne se ferme");
    });
  });
});
