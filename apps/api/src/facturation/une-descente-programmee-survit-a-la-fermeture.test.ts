/**
 * Une descente programmée survit à une résiliation effective, et la réactivation ouvre une période
 * neuve à l'offre inférieure (décision du CEO du 29 novembre 2026 ; règles R3, R4 et D2).
 *
 * Le cas : une licence Team paie sa période ; le client programme la descente vers Basic, puis résilie ;
 * la période payée s'achève, la licence se ferme ; il réactive. Ce que la règle dit :
 *
 *  - R3 : la descente ne se paie pas et ne se crédite pas, elle vaut au prochain renouvellement ;
 *  - R4 : la résiliation prend effet à la fin de la période payée, sans remboursement ;
 *  - D2 : la réactivation est un renouvellement d'ancre neuve, le jour où elle est faite ; les jours
 *    de fermeture sont gratuits ;
 *  - la descente SURVIT à la fermeture : la période neuve naît à Basic, sans facture de descente,
 *    sans avoir, sans solde créditeur.
 *
 * Toutes les dates sont littérales (futures) : le geste du client est daté par
 * `auJourDeLaPlateforme`, le robot passe aux jours dits. Rien ne lit le jour où l'épreuve tourne.
 * La même séquence est rejouée, avec la référence, par les cas `h.reactivation-*` de l'oracle
 * (`les-invariants-de-facturation/`).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-descente-programmee-survit-a-la-fermeture.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import {
  ADMIN,
  aBlanc,
  auJourDeLaPlateforme,
  demander,
  enPersonne,
  offreEnCours,
  pool,
  prix,
  unePme,
  type Pme,
} from "./decor-d-avance.ts";
import { immediat, monde, tour } from "./les-invariants-de-facturation/decor.ts";
import { ajouterJours, ajouterMois } from "./les-invariants-de-facturation/reference.ts";

type Db = Parameters<Parameters<typeof aBlanc>[0]>[0];

/** L'ancre de la première période Team : une date littérale future. */
const ANCRE = "2035-01-10";

/** Une porte de l'écran du titulaire, jouée au jour de la plateforme `le`. */
async function guichet(db: Db, p: Pme, le: string, sql: string) {
  await auJourDeLaPlateforme(db, le, async () => {
    await enPersonne(db, p.titulaire);
    await db.query(sql, [p.tenant]);
    await db.query("reset role");
  });
}

async function etat(db: Db, p: Pme) {
  await db.query("reset role");
  const periodes = await db.query<{
    du: string;
    au_exclu: string;
    offre_code: string;
    prix: string;
  }>(
    `select du::text, au_exclu::text, offre_code, prix_cycle_ht::numeric::text as prix
       from facturation.periodes_payees where licence_id = $1 order by du`,
    [p.licence],
  );
  const factures = await db.query<{
    nature: string;
    couvre_du: string;
    avoir_de: string | null;
    ht: string;
  }>(
    `select nature, couvre_du::text, avoir_de::text, montant_ht::numeric::text as ht
       from facturation.factures where licence_id = $1 order by couvre_du, numero`,
    [p.licence],
  );
  const descentes = await db.query<{ offre_code: string; effet_le: string; statut: string }>(
    `select offre_code, effet_le::text, statut from facturation.descentes_programmees
      where licence_id = $1 order by demandee_le, id`,
    [p.licence],
  );
  const solde = await db.query<{ s: string }>("select facturation.solde_crediteur($1)::text as s", [
    p.licence,
  ]);
  const licence = await db.query<{ statut: string }>(
    "select statut from facturation.licences where id = $1",
    [p.licence],
  );
  return {
    periodes: periodes.rows,
    factures: factures.rows,
    descentes: descentes.rows,
    solde: Number(solde.rows[0]!.s),
    statut: licence.rows[0]!.statut,
  };
}

describe("une descente programmée survit à une résiliation effective", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  const QUAND = [
    { nom: "le jour même de la fermeture", decalage: (fin: string) => fin },
    { nom: "le lendemain de la fermeture", decalage: (fin: string) => ajouterJours(fin, 1) },
    { nom: "trois mois après la fermeture", decalage: (fin: string) => ajouterMois(fin, 3) },
  ];

  for (const q of QUAND) {
    it(`réactivation ${q.nom} : période neuve à Basic, ancre neuve, sans facture de descente ni crédit`, async () => {
      await aBlanc(async (db) => {
        await monde(db);
        const p = await unePme(db, ANCRE, "team");
        await immediat(db);
        await tour(db, p.licence, ANCRE);
        const fin = ajouterMois(ANCRE, 1);
        const geste = ajouterJours(ANCRE, 5);

        // La descente est programmée à la fin de la période payée : Team reste en vigueur.
        const r = await auJourDeLaPlateforme(db, geste, () => demander(db, p, "basic"));
        assert.deepEqual(r.descente, { offre: "basic", le: fin });
        await guichet(db, p, geste, "select public.abonnement_resilier($1)");

        // La période payée va à son terme ; la licence se ferme à sa fin, sans remboursement.
        await tour(db, p.licence, fin);
        const ferme = await etat(db, p);
        assert.equal(
          ferme.statut,
          "resiliee",
          "la résiliation est effective à la fin de la période",
        );
        assert.equal(ferme.factures.length, 1, "aucune facture de plus à la fermeture");
        assert.equal(ferme.solde, 0, "aucun crédit à la fermeture (R4)");
        assert.equal(ferme.descentes.length, 1);
        assert.equal(ferme.descentes[0]!.offre_code, "basic", "la descente est toujours inscrite");

        // La réactivation est un renouvellement d'ancre neuve : le jour où elle est faite.
        const jour = q.decalage(fin);
        await guichet(db, p, jour, "select public.abonnement_reactiver($1)");
        await tour(db, p.licence, jour);

        const apres = await etat(db, p);
        assert.equal(apres.statut, "active");
        assert.equal(
          await offreEnCours(db, p),
          "basic",
          "la période neuve naît à l'offre inférieure",
        );
        assert.equal(apres.periodes.length, 2, "une période Team puis une période Basic");
        const [team, basic] = apres.periodes as [
          (typeof apres.periodes)[0],
          (typeof apres.periodes)[0],
        ];
        assert.equal(team.offre_code, "team");
        assert.equal(team.au_exclu, fin);
        assert.equal(basic.offre_code, "basic");
        assert.equal(basic.du, jour, "l'ancre neuve est le jour de la réactivation (D2)");
        assert.equal(basic.au_exclu, ajouterMois(jour, 1));
        assert.equal(Number(basic.prix), await prix(db, "basic", jour));

        // Deux factures, une par paiement : jamais de facture de descente, d'avoir ni de crédit.
        assert.equal(apres.factures.length, 2, "Team, puis Basic : une facture par paiement (R1)");
        assert.deepEqual(
          apres.factures.map((f) => f.avoir_de),
          [null, null],
          "aucun avoir",
        );
        assert.ok(
          apres.factures.every((f) => f.nature !== "descente"),
          "aucune facture de descente (R3)",
        );
        assert.equal(
          Number(apres.factures[1]!.ht),
          Number(basic.prix),
          "la facture de Basic est au prix de Basic",
        );
        assert.equal(apres.solde, 0, "aucun crédit : le client n'a rien à récupérer (R3, R4)");
      });
    });
  }
});
