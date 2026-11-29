/**
 * Une licence n'est « sans tarif » que si aucun prix n'existe au premier jour de sa période (R9).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * `facturation.licences_sans_tarif()` lisait le prix au jour où l'OFFRE a commencé
 * (`offre_depuis`) et regardait aussi chaque ligne d'historique de forfait. Une licence née avant
 * la grille du 17 octobre 2026 qui monte d'offre, ou dont la période commence après la grille,
 * restait « sans tarif » à cause d'une ligne d'historique que plus aucune période ne court.
 *
 * Ce que le correctif garantit (migration 20261231397500) :
 *
 *   - avant la date d'effet : une licence née avant la grille, jamais payée, est sans tarif ; son
 *     devis échoue, nommé (`refus.facturation.licence_sans_tarif`), jamais un zéro ni un repli ;
 *   - après la date d'effet : le prix d'une période qui commence après la grille existe, le devis
 *     le chiffre, et la licence qui a payé cette période sort de la liste ;
 *   - une ligne d'historique antérieure à la grille n'est jamais regardée.
 *
 * Le temps de la base ne recule pas : les dates sont des littéraux (avant la grille) ou le jour de
 * la plateforme lu en base, jamais l'horloge de la machine.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-licence-n-est-sans-tarif-qu-au-debut-de-sa-periode.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import {
  ADMIN,
  aBlanc,
  demander,
  facturesDuTitulaire,
  jourDe,
  passer,
  payer,
  pool,
  regler,
  socle,
  unePme,
  type Pme,
  type Socle,
} from "./decor-d-avance.ts";

/** Avant la première ligne de grille (17 octobre 2026). */
const AVANT_LA_GRILLE = "2026-09-01";

async function uneLicenceNeeAvantLaGrille(
  db: pg.PoolClient,
): Promise<{ s: Socle; p: Pme; aujourdhui: string }> {
  const s = await socle(db);
  const aujourdhui = await jourDe(db);
  const p = await unePme(db, AVANT_LA_GRILLE, "basic");
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  await regler(db, s, "pme", true);
  return { s, p, aujourdhui };
}

async function laListe(
  db: pg.PoolClient,
  licence: string,
  jour?: string,
): Promise<Array<{ source: string; debut_de_periode: string; offre_depuis: string }>> {
  await db.query("reset role");
  const { rows } = await db.query<{
    source: string;
    debut_de_periode: string;
    offre_depuis: string;
  }>(
    jour
      ? `select source, debut_de_periode::text, offre_depuis::text
           from facturation.licences_sans_tarif($2::date) where licence_id = $1`
      : `select source, debut_de_periode::text, offre_depuis::text
           from facturation.licences_sans_tarif() where licence_id = $1`,
    jour ? [licence, jour] : [licence],
  );
  return rows;
}

async function unDevis(
  db: pg.PoolClient,
  licence: string,
  cause: string,
  le: string,
): Promise<{ rien?: boolean; ttc?: number; lignes?: unknown[] }> {
  await db.query("reset role");
  const { rows } = await db.query<{ d: { rien?: boolean; ttc?: number; lignes?: unknown[] } }>(
    "select facturation.devis_de_periode($1, $2, $3::date, '{}'::jsonb) as d",
    [licence, cause, le],
  );
  return rows[0]!.d;
}

describe("une licence n'est sans tarif qu'au début de sa période", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("avant la date d'effet : jamais payée, elle est sans tarif, et son devis échoue nommé", async () => {
    await aBlanc(async (db) => {
      const { p, aujourdhui } = await uneLicenceNeeAvantLaGrille(db);
      assert.deepEqual(await laListe(db, p.licence), [
        { source: "licence", debut_de_periode: AVANT_LA_GRILLE, offre_depuis: AVANT_LA_GRILLE },
      ]);
      // Même lue au jour de la plateforme, explicitement : le jour est un paramètre.
      assert.equal((await laListe(db, p.licence, aujourdhui)).length, 1);
      // Le devis d'une période qui commence avant la grille : un échec nommé, pas un prix de repli.
      await db.query("savepoint devis");
      await assert.rejects(
        unDevis(db, p.licence, "naissance", AVANT_LA_GRILLE),
        /refus\.facturation\.licence_sans_tarif/,
      );
      await db.query("rollback to savepoint devis");
      // Et rien ne naît : ni facture ni écriture, le robot se tait mais la liste parle.
      assert.deepEqual(await facturesDuTitulaire(db, p.licence), []);
    });
  });

  it("après la date d'effet : le prix existe au début de la période, le devis le chiffre", async () => {
    await aBlanc(async (db) => {
      const { p, aujourdhui } = await uneLicenceNeeAvantLaGrille(db);
      // La licence est née avant la grille, mais une période qui commence aujourd'hui a un prix :
      // le devis est chiffré sur ce prix, jamais sur celui d'« offre_depuis ».
      const d = await unDevis(db, p.licence, "reactivation", aujourdhui);
      assert.equal(d.rien, undefined);
      assert.ok(Number(d.ttc) > 0, "le devis a un TTC");
      const { rows } = await db.query<{ prix: string }>(
        "select (ref.offre_a('basic', $1::date)).prix_mensuel_ht::text as prix",
        [aujourdhui],
      );
      const lignes = d.lignes as Array<{ montant_ht: string | number }>;
      assert.equal(
        Number(lignes[0]!.montant_ht),
        Number(rows[0]!.prix),
        "au prix du jour de début",
      );
    });
  });

  it("une période payée après la date d'effet sort la licence de la liste, malgré son historique", async () => {
    await aBlanc(async (db) => {
      const { p, aujourdhui } = await uneLicenceNeeAvantLaGrille(db);
      assert.equal((await laListe(db, p.licence)).length, 1, "d'abord sans tarif");

      // Elle monte d'offre aujourd'hui : l'offre neuve naît après la grille, sa période est payée.
      const d = await demander(db, p, "team");
      assert.ok(d.paiement, "une demande à payer");
      await payer(db, p, d.paiement!.paiement_id);
      const factures = await facturesDuTitulaire(db, p.licence);
      assert.equal(factures.length, 1, "une seule facture, celle de la période payée");
      assert.equal(factures[0]!.couvre_du, aujourdhui);

      // L'historique garde la ligne d'avant la grille (immuable) : elle n'est plus regardée.
      const { rows } = await db.query<{ n: string }>(
        `select count(*)::text as n from facturation.forfait_historique h
          where h.licence_id = $1 and ref.offre_a(h.offre_code, h.offre_depuis) is null`,
        [p.licence],
      );
      assert.equal(rows[0]!.n, "1", "la ligne d'historique d'avant la grille est toujours là");
      assert.deepEqual(await laListe(db, p.licence), [], "la licence n'est plus sans tarif");

      // Le passage du jour ne la compte plus ni ne la signale.
      const bilan = await passer(db, aujourdhui);
      const compte = await db.query<{ n: string }>(
        `select count(*)::text as n from facturation.licences_sans_tarif($1::date)
          where licence_id = $2`,
        [aujourdhui, p.licence],
      );
      assert.equal(compte.rows[0]!.n, "0");
      assert.ok(bilan.cycle_de_vie !== undefined);
    });
  });
});
