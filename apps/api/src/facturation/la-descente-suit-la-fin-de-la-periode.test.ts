/**
 * Une descente ne coûte rien et ne change jamais le dû de la période en cours (règle 3, C21, C22).
 *
 *  - sans période payée en cours, elle vaut dès la prochaine période, sans facture, et laisse sa trace ;
 *  - pendant une année payée, elle prend effet à la fin de l'année ;
 *  - une période qui en remplace une autre déplace la fin effective : la descente la suit ;
 *  - une résiliation programmée refuse l'année (D12) ;
 *  - une licence au-dessus du choix de sa comptabilité peut redescendre.
 *
 * Tout passe par les vraies portes (`forfait_demander`, `annuel_souscrire`, le robot) ; les dates sont
 * celles de la base (jamais le jour du poste), les montants sont lus dans la grille.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-descente-suit-la-fin-de-la-periode.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import {
  ADMIN,
  aBlanc,
  demander,
  enPersonne,
  jourDe,
  offreEnCours,
  passer,
  pool,
  unePme,
  type Pme,
} from "./decor-d-avance.ts";
import {
  immediat,
  monde,
  payerCeQuiResteOuvert,
  souscrireAnnuel,
  tour,
} from "./les-invariants-de-facturation/decor.ts";
import { ajouterJours, ajouterMois } from "./les-invariants-de-facturation/reference.ts";

type Db = Parameters<Parameters<typeof aBlanc>[0]>[0];

async function descentes(db: Db, p: Pme) {
  await db.query("reset role");
  const { rows } = await db.query<{ offre_code: string; effet_le: string; statut: string }>(
    `select offre_code, effet_le::text, statut from facturation.descentes_programmees
      where licence_id = $1 order by demandee_le, id`,
    [p.licence],
  );
  return rows;
}

async function periodes(db: Db, p: Pme) {
  await db.query("reset role");
  const { rows } = await db.query<{
    du: string;
    au_exclu: string;
    offre_code: string;
    prix: string;
    cause: string;
  }>(
    `select du::text, au_exclu::text, offre_code, prix_cycle_ht::numeric::text as prix, cause
       from facturation.periodes_payees where licence_id = $1 order by du, cree_le`,
    [p.licence],
  );
  return rows;
}

const nbFactures = async (db: Db, p: Pme) => {
  await db.query("reset role");
  return Number(
    (
      await db.query<{ n: string }>(
        "select count(*)::text as n from facturation.factures where licence_id = $1",
        [p.licence],
      )
    ).rows[0]!.n,
  );
};

const prixDe = async (db: Db, offre: string, jour: string) => {
  const { rows } = await db.query<{ p: string }>(
    "select (ref.offre_a($1, $2::date)).prix_mensuel_ht::numeric::text as p",
    [offre, jour],
  );
  return Number(rows[0]!.p);
};

/**
 * Une PME armée (périmètre ouvert), née `decalage` jours avant le jour de la plateforme (le test ne
 * date rien en dur), qui a payé sa première période au robot du jour.
 */
async function uneLicencePayee(db: Db, decalage: number, offre: string) {
  await monde(db);
  const p = await unePme(db, ajouterJours(await jourDe(db), decalage), offre);
  await immediat(db);
  await tour(db, p.licence, await jourDe(db));
  return p;
}

describe("une descente suit la fin de la période payée", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("sans période payée en cours, la descente vaut tout de suite pour la prochaine période, sans facture (C22)", async () => {
    await aBlanc(async (db) => {
      const p = await uneLicencePayee(db, -34, "team");
      const [premiere] = await periodes(db, p);
      const aujourdhui = await jourDe(db);
      assert.ok(
        premiere && premiere.au_exclu <= aujourdhui,
        "la première période est finie : rien ne court",
      );
      const avant = await nbFactures(db, p);

      const r = await demander(db, p, "basic");

      assert.equal(r.change, true, "l'offre change tout de suite");
      assert.equal(r.descente, undefined, "rien n'est programmé : la descente s'est appliquée");
      assert.equal(await offreEnCours(db, p), "basic");
      assert.equal(
        await nbFactures(db, p),
        avant,
        "ni facture ni avoir : une descente ne se paie pas",
      );
      assert.deepEqual(await descentes(db, p), [
        { offre_code: "basic", effet_le: aujourdhui, statut: "appliquee" },
      ]);
      // L'historique d'offre change au premier jour de la période due, jamais avant la fin payée.
      await db.query("reset role");
      const h = await db.query<{ offre_code: string; effet_du: string }>(
        `select offre_code, effet_du::text from facturation.forfait_historique
          where licence_id = $1 order by effet_du desc, offre_depuis desc limit 1`,
        [p.licence],
      );
      assert.deepEqual(h.rows[0], { offre_code: "basic", effet_du: premiere.au_exclu });

      // La période due s'ouvre à l'offre basse : la facture de la période suivante est celle de Basic.
      await passer(db, aujourdhui);
      await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
      const suite = (await periodes(db, p)).find((x) => x.du === premiere.au_exclu);
      assert.ok(suite, "la période due est ouverte à son premier jour");
      assert.equal(suite.offre_code, "basic");
      assert.equal(Number(suite.prix), await prixDe(db, "basic", premiere.au_exclu));
    });
  });

  it("deux descentes dans le même retard : la seconde ne casse pas l'historique", async () => {
    await aBlanc(async (db) => {
      const p = await uneLicencePayee(db, -34, "premium");
      await demander(db, p, "team");
      await demander(db, p, "solo");
      assert.equal(await offreEnCours(db, p), "solo");
      const lignes = await descentes(db, p);
      // Les deux lignes naissent dans la même transaction : l'ordre ne se juge pas, le contenu oui.
      assert.deepEqual(lignes.map((l) => `${l.offre_code}:${l.statut}`).sort(), [
        "solo:appliquee",
        "team:appliquee",
      ]);
    });
  });

  it("pendant une année payée, la descente prend effet à la fin de l'année, ni avant ni facturée (C29)", async () => {
    await aBlanc(async (db) => {
      const p = await uneLicencePayee(db, 0, "team");
      assert.equal(await souscrireAnnuel(db, p), null);
      await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
      const annuelle = (await periodes(db, p)).find((x) => x.cause === "annuel");
      assert.ok(annuelle, "l'année est une période payée");
      assert.equal(annuelle.au_exclu, ajouterMois(annuelle.du, 12));
      const avant = await nbFactures(db, p);

      const r = await demander(db, p, "solo");
      assert.deepEqual(r.descente, { offre: "solo", le: annuelle.au_exclu });
      assert.equal(r.change, false);
      assert.equal(await offreEnCours(db, p), "team", "l'offre de l'année ne bouge pas");
      assert.equal(await nbFactures(db, p), avant);
      assert.deepEqual(await descentes(db, p), [
        { offre_code: "solo", effet_le: annuelle.au_exclu, statut: "programmee" },
      ]);

      // Un mois plus tard rien ne change ; à la fin de l'année l'offre baisse, sans facture de descente.
      await passer(db, ajouterMois(annuelle.du, 1));
      assert.equal(await offreEnCours(db, p), "team");
      await passer(db, annuelle.au_exclu);
      await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
      assert.equal(await offreEnCours(db, p), "solo");
      assert.equal((await descentes(db, p))[0]!.statut, "appliquee");
      const suite = (await periodes(db, p)).find((x) => x.du === annuelle.au_exclu);
      assert.ok(suite);
      assert.equal(suite.offre_code, "solo");
    });
  });

  it("une descente demandée avant l'année suit la fin de l'année (la fin effective a bougé)", async () => {
    await aBlanc(async (db) => {
      const p = await uneLicencePayee(db, 0, "team");
      const premiere = (await periodes(db, p))[0]!;
      await demander(db, p, "solo");
      assert.equal((await descentes(db, p))[0]!.effet_le, premiere.au_exclu);

      assert.equal(await souscrireAnnuel(db, p), null);
      await payerCeQuiResteOuvert(db, p.licence, p.titulaire);
      const annuelle = (await periodes(db, p)).find((x) => x.cause === "annuel")!;
      assert.deepEqual(await descentes(db, p), [
        { offre_code: "solo", effet_le: annuelle.au_exclu, statut: "programmee" },
      ]);
      // À l'ancienne échéance rien ne change : l'année est payée, la descente attend sa fin.
      await passer(db, premiere.au_exclu);
      assert.equal(await offreEnCours(db, p), "team");
      assert.equal((await descentes(db, p))[0]!.statut, "programmee");
    });
  });

  it("une résiliation programmée refuse l'année, d'un refus nommé (D12)", async () => {
    await aBlanc(async (db) => {
      const p = await uneLicencePayee(db, 0, "solo");
      await enPersonne(db, p.titulaire);
      await db.query("select public.abonnement_resilier($1)", [p.tenant]);
      const refus = await souscrireAnnuel(db, p);
      assert.match(refus ?? "", /refus\.annuel\.resiliation_programmee/);
      await db.query("reset role");
      assert.equal((await periodes(db, p)).filter((x) => x.cause === "annuel").length, 0);

      // La résiliation annulée, l'année s'ouvre de nouveau.
      await enPersonne(db, p.titulaire);
      await db.query("select public.abonnement_resiliation_annuler($1)", [p.tenant]);
      assert.equal(await souscrireAnnuel(db, p), null);
    });
  });
});
