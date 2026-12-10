/**
 * Une montée demandée et pas encore payée se voit dans la liste « à traiter » de la tour (MAL-20,
 * audit du 9 décembre 2026).
 *
 * Tant que le paiement en ligne est fermé, la page de paiement dit au client de virer. La tour
 * doit voir ce qu'elle attend pour inscrire le virement à réception : jusqu'ici, seule une demande
 * DUE dont le délai avait fermé le dossier se listait (`dossier_ferme_impaye`). Une montée demandée
 * par le titulaire (pendant l'essai, par exemple) ne se voyait nulle part. Désormais :
 *   - famille `montee_a_regler`, porte `plateforme.demande_regler_hors_ligne` ;
 *   - le virement inscrit, la ligne disparaît et l'offre s'ouvre ;
 *   - une demande remplacée ou retirée ne se liste pas ; un dossier fermé ne se liste qu'une fois,
 *     dans sa famille ; un lien ouvert chez le prestataire, ou un argent reçu à régulariser, non plus :
 *     aucun virement ne s'inscrit par-dessus un paiement en cours.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-montee-non-payee-se-voit-a-la-tour.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool } from "./decor-d-avance.ts";
import {
  decor,
  enPersonne,
  ouvrirLePerimetrePme,
  uneMonteeAPayer,
  type Decor,
} from "./decor-de-facture.ts";
import {
  aBlanc,
  jourDe,
  laFamille,
  laTour,
  porte,
  unePmeFermeePourImpaye,
} from "./decor-des-silences.ts";

const FAMILLE = "montee_a_regler";

/** Le titulaire demande `offre` ; rend la demande et son paiement. */
async function demander(db: pg.PoolClient, d: Decor, offre: string) {
  const p = await uneMonteeAPayer(
    db,
    { operateur: d.operateur, titulaire: d.titulaire, tenant: d.tenant, licence: d.licence },
    offre,
  );
  await db.query("reset role");
  const { rows } = await db.query<{ demande: string }>(
    "select montee_demandee_id as demande from facturation.paiements_en_ligne where id = $1",
    [p.paiement_id],
  );
  return { demande: rows[0]!.demande, paiement: p.paiement_id, ttc: p.montant_ttc };
}

describe("une montée non payée se voit à la tour", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("la montée demandée se liste, avec son montant et la porte qui inscrit le virement", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      const m = await demander(db, d, "team");

      const lignes = await laFamille(db, d.operateur, FAMILLE);
      assert.equal(lignes.length, 1, "la tour voit la montée qui attend son règlement");
      assert.equal(lignes[0]!.objet_id, m.demande);
      assert.equal(lignes[0]!.societe, d.tenant);
      assert.equal(Number(lignes[0]!.montant), Number(m.ttc));
      assert.ok(lignes[0]!.devise, "la devise du paiement");
      assert.equal(lignes[0]!.porte, "plateforme.demande_regler_hors_ligne");

      // Le résumé du menu lit la même liste.
      const resume = await porte<{ par_famille: Record<string, number> }>(
        db,
        d.operateur,
        "select plateforme.a_traiter_resume() as r",
        [],
      );
      assert.equal(resume.par_famille[FAMILLE], 1);
    });
  });

  it("le virement inscrit par la tour ouvre l'offre, et la ligne disparaît", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      const m = await demander(db, d, "team");
      const r = await porte<{ facture_id: string }>(
        db,
        d.operateur,
        "select plateforme.demande_regler_hors_ligne($1, $2::numeric, $3::date, $4, $5) as r",
        [m.demande, m.ttc, await jourDe(db), "VIR-MONTEE-1", "Virement reçu pendant l'essai"],
      );
      assert.ok(r.facture_id, "une facture naît, réglée");
      await db.query("reset role");
      const { rows } = await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.montees_ouvertes where montee_id = $1 and forfait_id is not null",
        [m.demande],
      );
      assert.equal(rows[0]!.n, 1, "la montée s'ouvre au règlement reçu");
      assert.deepEqual(await laFamille(db, d.operateur, FAMILLE), []);
    });
  });

  it("une demande remplacée ne se liste plus : seule la dernière attend", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      const premiere = await demander(db, d, "team");
      // R2 : la seconde demande remplace la première, jamais les deux à la fois.
      await enPersonne(db, d.titulaire, () =>
        db.query("select public.forfait_demander('premium', $1)", [d.tenant]),
      );
      const lignes = await laFamille(db, d.operateur, FAMILLE);
      assert.equal(lignes.length, 1, "une seule demande attend");
      assert.notEqual(lignes[0]!.objet_id, premiere.demande, "la première est remplacée");
    });
  });

  it("un lien ouvert chez le prestataire ne se liste pas : aucun virement par-dessus un paiement en cours", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      const m = await demander(db, d, "team");
      await db.query(
        `with cgv as (select public.paiement_cgv_accepter($1, (plateforme.cgv_en_vigueur()).id))
         select public.paiement_inscrire($1, 'lien_cree', 'clictopay', 'REF-M', 'https://test.clictopay.com/pay/REF-M', '{}', 'visa')
           from cgv`,
        [m.paiement],
      );
      assert.deepEqual(await laFamille(db, d.operateur, FAMILLE), []);
    });
  });

  it("un lien expiré que personne n'a constaté reste au prestataire : pas de virement par-dessus", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      const m = await demander(db, d, "team");
      // Un lien créé au-delà de sa durée de validité, sans « payé » ni « refusé » du prestataire.
      await db.query("reset role");
      await db.query(
        `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, detail, le)
         values ($1, 'lien_cree', 'clictopay', 'REF-EXPIRE', '{}',
                 now() - make_interval(mins => (public.abonnement_reglage() ->> 'lien_valide_minutes')::integer + 1))`,
        [m.paiement],
      );
      const tour = await laTour(db, d.operateur);
      assert.deepEqual(
        tour
          .filter((t) => t.objet_id === m.demande || t.objet_id === m.paiement)
          .map((t) => t.famille),
        ["lien_non_constate"],
        "le lien se constate d'abord chez le prestataire",
      );
    });
  });

  it("un dossier fermé pour impayé se liste une seule fois, dans sa famille", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const lignes = (await laTour(db, f.s.operateur)).filter((l) => l.objet_id === f.demande);
      assert.deepEqual(
        lignes.map((l) => l.famille),
        ["dossier_ferme_impaye"],
      );
    });
  });
});
