/**
 * La page de paiement s'ouvre au prix du jour, et un dossier fermé repart du jour où il est payé.
 *
 * Une demande d'offre posée un autre jour se rechiffre quand la page s'ouvre, jamais pendant qu'un lien
 * vit. Un dossier fermé n'est facturé d'aucun jour fermé ; les jours servis après l'échéance et jamais
 * payés sont offerts, dits avant le paiement et inscrits au journal. Résilier retire la demande d'offre.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-page-de-paiement-s-ouvre-au-prix-du-jour.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { facturation } from "../depots/facturation.ts";

import {
  ADMIN,
  auJourDeLaPlateforme,
  demander,
  facturesDuTitulaire,
  passer,
  payer,
  pool,
} from "./decor-d-avance.ts";
import { due, plus, unePmeAJour } from "./decor-des-avantages.ts";
import { aBlanc, dossierOuvert, enTour, jourDe, refuser } from "./decor-des-silences.ts";

const demande = async (db: pg.PoolClient, paiement: string) => {
  await db.query("reset role");
  const { rows } = await db.query<{ du: string; ttc: string; libelle: string; etat: string }>(
    `select m.devis -> 'periode' ->> 'du' as du, p.montant_ttc::text as ttc, p.libelle, v.etat
       from facturation.paiements_en_ligne p
       join facturation.montees_demandees m on m.id = p.montee_demandee_id
       join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
      where p.id = $1`,
    [paiement],
  );
  return rows[0]!;
};

describe("la page de paiement s'ouvre au prix du jour", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une offre demandée dix jours plus tôt se rechiffre à l'ouverture, une seule fois par jour", async () => {
    await aBlanc(async (db) => {
      const { pme } = await unePmeAJour(db, "solo");
      const ancien = (await demander(db, pme, "premium")).paiement!.paiement_id;
      const ouvrir = (id: string) =>
        enTour(db, pme.titulaire, () => facturation.paiementAJour(db, id));
      assert.equal((await ouvrir(ancien)).paiement_id, ancien, "le même jour, le même paiement");

      const jour = await jourDe(db, 10);
      await auJourDeLaPlateforme(db, jour, async () => {
        // L'ancien prix, trop bas, ne part plus chez le prestataire.
        await refuser(
          db,
          pme.titulaire,
          "select public.paiement_encore_du($1) as r",
          [ancien],
          /refus\.paiement\.montant_perime/,
        );
        const { paiement_id: neuf } = await ouvrir(ancien);
        assert.notEqual(neuf, ancien);
        assert.equal((await ouvrir(neuf)).paiement_id, neuf, "rouvrir ne rechiffre pas");
        assert.equal((await ouvrir(ancien)).paiement_id, neuf, "l'ancienne adresse y mène");
        const [avant, apres] = [await demande(db, ancien), await demande(db, neuf)];
        assert.equal(avant.etat, "remplace");
        assert.equal(apres.du, jour);
        assert.ok(Number(apres.ttc) > Number(avant.ttc), "il reste moins de valeur à déduire");
        assert.ok(apres.libelle.includes(jour.split("-").reverse().join("/")), apres.libelle);
        await payer(db, pme, neuf);
        const f = await facturesDuTitulaire(db, pme.licence);
        assert.equal(f.at(-1)!.couvre_du, jour);
      });
    });
  });

  it("un autre que le propriétaire principal n'ouvre pas ce paiement", async () => {
    await aBlanc(async (db) => {
      const { s, pme } = await unePmeAJour(db, "solo");
      const { paiement_id: id } = (await demander(db, pme, "premium")).paiement!;
      await refuser(
        db,
        s.intrus,
        "select public.paiement_a_jour($1) as r",
        [id],
        /refus\.introuvable\.paiement/,
      );
    });
  });

  it("résilier retire la demande d'offre : elle ne s'ouvre plus chez le prestataire", async () => {
    await aBlanc(async (db) => {
      const { pme } = await unePmeAJour(db, "solo");
      const { paiement_id: id } = (await demander(db, pme, "premium")).paiement!;
      await enTour(db, pme.titulaire, () =>
        db.query("select public.abonnement_resilier($1)", [pme.tenant]),
      );
      assert.equal((await demande(db, id)).etat, "remplace");
      await refuser(
        db,
        pme.titulaire,
        "select public.paiement_encore_du($1) as r",
        [id],
        /refus\.paiement\.remplace/,
      );
    });
  });

  it("un dossier fermé dit d'où il repart et ce qui est offert, et la réactivation l'inscrit", async () => {
    await aBlanc(async (db) => {
      const { pme, fin } = await unePmeAJour(db, "solo");
      let ferme = fin;
      for (let n = 0; n <= 20; n++) {
        ferme = await plus(db, fin, `${n} days`);
        const ouvert = await auJourDeLaPlateforme(db, ferme, async () => {
          await passer(db, ferme);
          return dossierOuvert(db, pme.tenant);
        });
        if (!ouvert) break;
      }
      const retour = await plus(db, ferme, "5 days");
      await auJourDeLaPlateforme(db, retour, async () => {
        await passer(db, retour);
        assert.equal(await dossierOuvert(db, pme.tenant), false);
        const lu = (await enTour(db, pme.titulaire, () =>
          facturation.monEcheance(db, pme.tenant),
        )) as {
          paiement_id: string;
          retour: { du: string; au: string; offerts: Record<string, unknown> };
        };
        const servis = { nombre: 0, du: fin, au: await plus(db, ferme, "-1 days") };
        servis.nombre = (Date.parse(ferme) - Date.parse(fin)) / 86_400_000;
        assert.deepEqual(lu.retour, {
          du: retour,
          au: await plus(db, await plus(db, retour, "1 month"), "-1 days"),
          offerts: servis,
        });
        await payer(db, pme, lu.paiement_id);
        assert.equal(await dossierOuvert(db, pme.tenant), true);
        const f = await facturesDuTitulaire(db, pme.licence);
        assert.equal(f.at(-1)!.couvre_du, retour, "aucun jour fermé, aucun jour offert facturé");
        const { rows } = await db.query<{ o: unknown }>(
          `select payload -> 'jours_offerts' as o from audit.event_log
            where tenant_id = $1 and payload ? 'jours_offerts'`,
          [pme.tenant],
        );
        assert.deepEqual(rows, [{ o: servis }]);
      });
      assert.equal(await due(db, pme.licence), null);
    });
  });
});
