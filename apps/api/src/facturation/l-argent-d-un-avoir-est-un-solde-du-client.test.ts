/**
 * L'argent d'une facture corrigée par un avoir est un solde du client.
 *
 * Un avoir sur une facture payée laisse un argent qui n'est plus dû. Il compte dans le solde du
 * titulaire et dans la liste de la tour, se déduit de la période suivante ou se rembourse, une seule
 * fois. Une facture que personne n'a payée ne rend rien. Le remboursement se dit au payeur, une fois.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/l-argent-d-un-avoir-est-un-solde-du-client.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { tour } from "../depots/tour.ts";

import { ADMIN, enPersonne, facturesDuTitulaire, passer, payer, pool } from "./decor-d-avance.ts";
import { enTour, unAvoir } from "./decor-d-un-avoir.ts";
import { unePmeAJour } from "./decor-des-avantages.ts";
import { aBlanc, laFamille, refuser } from "./decor-des-silences.ts";

const mm = (v: string | number) => Math.round(Number(v) * 1000);

async function leSolde(db: pg.PoolClient, licence: string): Promise<number> {
  await db.query("reset role");
  const { rows } = await db.query<{ s: string }>(
    "select facturation.solde_crediteur($1)::text as s",
    [licence],
  );
  return mm(rows[0]!.s);
}

/** Une PME qui a payé sa période, et sa facture. */
async function unMonde(db: pg.PoolClient) {
  const { s, pme, fin } = await unePmeAJour(db);
  const facture = (await facturesDuTitulaire(db, pme.licence))[0]!;
  const { rows } = await db.query<{ ht: string }>(
    "select montant_ht::text as ht from facturation.factures where id = $1",
    [facture.id],
  );
  return { s, pme, fin, facture, ht: Number(rows[0]!.ht) };
}

/** Les avis reçus par une personne pour un code, courriels compris. */
async function avis(db: pg.PoolClient, qui: string, code: string) {
  await db.query("reset role");
  const { rows } = await db.query<{ canal: string; texte: string }>(
    `select canal, concat_ws(' ', donnees ->> 'titre', donnees ->> 'corps', titre_rendu, corps_rendu) as texte
       from notif.envois where destinataire = $1 and code = $2 order by canal`,
    [qui, code],
  );
  return rows;
}

describe("l'argent d'un avoir est un solde du client", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("un avoir de toute la facture rend le hors-taxe et la TVA ; le client et la tour le lisent", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      assert.equal(await leSolde(db, pme.licence), 0);
      const a = await unAvoir(db, s.operateur, facture.id, "Facture établie par erreur");

      assert.equal(await leSolde(db, pme.licence), mm(-a.montant_ttc));
      await enPersonne(db, pme.titulaire);
      const mien = await facturation.monSolde(db);
      await db.query("reset role");
      assert.equal(mm(mien!.solde), mm(-a.montant_ttc));
      assert.deepEqual(mien!.avoirs, [a.numero], "le solde nomme l'avoir d'où il vient");
      const lignes = (await laFamille(db, s.operateur, "solde_crediteur")).filter(
        (l) => l.objet_id === pme.licence,
      );
      assert.equal(lignes.length, 1);
      assert.equal(mm(lignes[0]!.montant!), mm(-a.montant_ttc));
      const soldes = await enTour(db, s.operateur, () => tour.soldesCrediteurs(db));
      assert.deepEqual(soldes.find((x) => x["licence_id"] === pme.licence)!["avoirs"], [a.numero]);
    });
  });

  it("des avoirs partiels se suivent : chacun rend sa part, et leur somme ne dépasse pas l'argent reçu", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      const a1 = await unAvoir(db, s.operateur, facture.id, "Première remise accordée", 5);
      assert.equal(await leSolde(db, pme.licence), mm(-a1.montant_ttc));
      const a2 = await unAvoir(db, s.operateur, facture.id, "Le reste de la facture");
      assert.equal(await leSolde(db, pme.licence), mm(-a1.montant_ttc) + mm(-a2.montant_ttc));
    });
  });

  it("le solde d'un avoir se déduit de la période suivante, une seule fois, et sans argent nouveau", async () => {
    await aBlanc(async (db) => {
      const { s, pme, fin, facture } = await unMonde(db);
      const a = await unAvoir(db, s.operateur, facture.id, "Remise accordée après coup", 5);
      const solde = mm(-a.montant_ttc);
      await passer(db, fin);
      const { rows } = await db.query<{ id: string; ttc: string }>(
        `select p.id, p.montant_ttc::text as ttc from facturation.paiements_en_ligne p
           join facturation.demande_due_ouverte($1) o on o.demande_id = p.montee_demandee_id`,
        [pme.licence],
      );
      assert.equal(rows.length, 1, "la période suivante est due");
      await payer(db, pme, rows[0]!.id);
      const suivante = (await facturesDuTitulaire(db, pme.licence)).find(
        (f) => f.id !== facture.id && f.id !== a.avoir_id,
      )!;
      const { rows: e } = await db.query<{ moyen: string; montant: string; reference: string }>(
        `select moyen, montant::text, reference from facturation.encaissements
          where facture_id = $1 and moyen = 'compensation'`,
        [suivante.id],
      );
      assert.deepEqual(
        e.map((x) => [mm(x.montant), x.reference]),
        [[solde, a.numero]],
      );
      const { rows: f } = await db.query<{ ttc: string; reste: string }>(
        `select montant_ttc::text as ttc, reste_du::text as reste
           from facturation.encours_v where facture_id = $1`,
        [suivante.id],
      );
      assert.equal(mm(f[0]!.reste), 0, "la facture suivante est réglée");
      assert.equal(mm(rows[0]!.ttc) + solde, mm(f[0]!.ttc), "le client n'a payé que la différence");
      assert.equal(await leSolde(db, pme.licence), 0, "le solde est consommé");
    });
  });

  it("un remboursement rend le solde d'un avoir une seule fois, et se dit au titulaire une fois", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      const a = await unAvoir(db, s.operateur, facture.id, "Facture établie par erreur");
      const rendu = await enTour(db, s.operateur, () =>
        tour.rembourserSolde(db, pme.licence, null, "VIR-ESSAI-1", "Le client le demande"),
      );
      assert.equal(mm(rendu.montant), mm(-a.montant_ttc));
      assert.equal(await leSolde(db, pme.licence), 0);
      await refuser(
        db,
        s.operateur,
        "select plateforme.solde_rembourser($1, null, 'VIR-ESSAI-2', 'Encore une fois')",
        [pme.licence],
        /refus\.solde\.aucun/,
      );
      const lus = await avis(db, pme.titulaire, "paiement.rembourse");
      assert.deepEqual(
        lus.map((x) => x.canal),
        ["app", "email"],
      );
      for (const { texte } of lus) {
        assert.match(texte, /VIR-ESSAI-1/);
        assert.doesNotMatch(texte, /\{\{|à régler/);
      }
      assert.match(lus[1]!.texte, new RegExp(a.numero), "le courriel nomme l'avoir");
    });
  });

  it("une facture que rien n'a payée ne rend aucun argent", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      // L'encaissement annulé : la facture se lit impayée, comme si l'argent n'était jamais entré.
      await db.query(
        `insert into facturation.encaissements
           (facture_id, montant, moyen, encaisse_le, annule_id, motif, saisi_par)
         select facture_id, -montant, moyen, encaisse_le, id, 'Paiement rejeté', $2
           from facturation.encaissements where facture_id = $1`,
        [facture.id, s.operateur],
      );
      await unAvoir(db, s.operateur, facture.id, "Facture établie par erreur");
      assert.equal(await leSolde(db, pme.licence), 0);
    });
  });

  it("le titulaire lit l'avoir à côté de sa facture : numéro, montant négatif, facture corrigée, motif", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await unMonde(db);
      const a = await unAvoir(db, s.operateur, facture.id, "Remise accordée après coup", 5);
      const lire = async (qui: string) => {
        await enPersonne(db, qui);
        const r = await facturation.mesFactures(db);
        await db.query("reset role");
        return r;
      };
      const miennes = await lire(pme.titulaire);
      const avoir = miennes.find((f) => f["facture_id"] === a.avoir_id)!;
      const origine = miennes.find((f) => f["facture_id"] === facture.id)!;
      assert.equal(mm(avoir["montant_ttc"] as string), mm(a.montant_ttc));
      assert.equal(avoir["origine_numero"], facture.numero);
      assert.equal(avoir["motif"], "Remise accordée après coup");
      assert.equal(avoir["etat"], null);
      assert.equal(origine["etat"], "payee");
      assert.deepEqual(origine["avoirs"], [a.numero]);
      assert.ok(
        !(await lire(s.intrus)).some((f) => f["facture_id"] === a.avoir_id),
        "un tiers ne le lit pas",
      );
    });
  });
});
