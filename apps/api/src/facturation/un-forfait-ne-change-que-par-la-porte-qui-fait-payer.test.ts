/**
 * Un forfait ne change que par la porte qui fait payer (recette du 28 novembre 2026, lot C,
 * point 1).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * `public.forfait_changer` était exécutable par tout titulaire connecté. Mesuré à la recette :
 *
 *   - une DESCENTE par cette porte prenait effet tout de suite alors que la période de l'offre
 *     quittée était payée : le client payait l'offre haute sur des jours servis à l'offre
 *     basse (+24,194 HT sur deux échéances, au pire jour) ;
 *   - une MONTÉE par cette porte ouvrait l'offre sans aucun paiement préalable : le complément
 *     n'était demandé qu'au passage du robot du lendemain, et le jour même ne se facturait pas.
 *
 * Aucun écran ni aucune route de l'API ne l'appelle : l'application passe par
 * `public.forfait_demander` (`depots/facturation.ts`), qui programme la descente à la fin de la
 * période payée et ne fait ouvrir une montée qu'au paiement. `forfait_changer` n'est plus que
 * l'acte interne de ces deux chemins (le paiement qui ouvre la montée, la descente échue qui
 * s'applique) : sa porte est fermée aux clients.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-forfait-ne-change-que-par-la-porte-qui-fait-payer.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import {
  ADMIN,
  pool,
  aBlanc,
  socle,
  regler,
  unePme,
  prix,
  jourDe,
  auJourDeLaPlateforme,
  demander,
  enPersonne,
  offreEnCours,
  payer,
  passerEtPayer,
  facturesDuTitulaire,
} from "./decor-d-avance.ts";

/** Les jours d'une échéance, de 1 jour après l'ancre jusqu'à son dernier jour. */
const JOURS = Array.from({ length: 30 }, (_, i) => i + 1);

/**
 * Le jour du geste du client : une date littérale future, jamais le jour où l'épreuve tourne. La base
 * ne remonte pas le temps ; le geste est donc daté par `auJourDeLaPlateforme`, le robot par son jour
 * explicite. Le 31 d'un mois de 31 jours : les ancres des 30 jours précédents tombent toutes dans
 * le mois, leur échéance est le mois suivant, donc jamais le jour du geste.
 */
const JOUR_DU_GESTE = "2035-03-31";

/** `JOUR_DU_GESTE` décalé de `d` jours, calculé en base (calendrier de la base, pas celui du poste). */
const decaler = async (db: pg.PoolClient, d: number) => {
  const { rows } = await db.query<{ j: string }>("select ($1::date + $2::int)::text as j", [
    JOUR_DU_GESTE,
    d,
  ]);
  return rows[0]!.j;
};

describe("un forfait ne change que par la porte qui fait payer", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("un client connecté n'exécute pas forfait_changer", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ ouvert: boolean }>(
        `select has_function_privilege('authenticated', 'public.forfait_changer(text, uuid, date)', 'execute') as ouvert`,
      );
      assert.equal(rows[0]!.ouvert, false, "authenticated ne peut pas exécuter forfait_changer");
    });
  });

  it("la montée par la porte directe ne s'ouvre plus : refusée, l'offre ne bouge pas", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const jour = await jourDe(db);
      const p = await unePme(db, jour, "basic");
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");
      await regler(db, s, "pme", true);
      await passerEtPayer(db, jour);

      await enPersonne(db, p.titulaire);
      await db.query("savepoint directe");
      await assert.rejects(
        db.query("select public.forfait_changer('premium', $1)", [p.tenant]),
        /permission denied|permission refusée/i,
      );
      await db.query("rollback to savepoint directe");
      await db.query("reset role");
      assert.equal(await offreEnCours(db, p), "basic", "Premium ne s'est pas ouvert sans payer");
    });
  });

  it("la descente par la porte directe ne s'applique plus : refusée, l'offre payée reste", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const jour = await jourDe(db);
      const p = await unePme(db, jour, "team");
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");
      await regler(db, s, "pme", true);
      await passerEtPayer(db, jour);

      await enPersonne(db, p.titulaire);
      await db.query("savepoint directe");
      await assert.rejects(
        db.query("select public.forfait_changer('basic', $1)", [p.tenant]),
        /permission denied|permission refusée/i,
      );
      await db.query("rollback to savepoint directe");
      await db.query("reset role");
      assert.equal(await offreEnCours(db, p), "team", "Team, payée, reste en vigueur");
    });
  });

  it("une montée par la porte qui fait payer : Premium ne s'ouvre qu'au paiement, rien n'est réclamé le lendemain", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const jour = await jourDe(db);
      const p = await unePme(db, jour, "basic");
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");
      await regler(db, s, "pme", true);
      await passerEtPayer(db, jour);

      const r = await demander(db, p, "premium");
      assert.ok(r.paiement, "la montée se paie d'abord");
      assert.equal(
        await offreEnCours(db, p),
        "basic",
        "avant le paiement, l'offre est celle payée",
      );
      await payer(db, p, r.paiement.paiement_id);
      assert.equal(await offreEnCours(db, p), "premium", "Premium s'ouvre au paiement");

      // Le lendemain, le robot ne demande rien de plus : le complément du jour est payé.
      const demain = await jourDe(db, 1);
      await passerEtPayer(db, demain);
      const { rows: dus } = await db.query<{ n: string }>(
        `select count(*)::text as n
           from facturation.licences l
           cross join lateral facturation.demande_due_ouverte(l.id) d
          where l.id = $1 and d.paiement_id is not null`,
        [p.licence],
      );
      assert.equal(dus[0]!.n, "0", "aucune demande ouverte le lendemain");
    });
  });

  it("une descente par la porte qui fait payer : à la fin de la période payée, jamais avant, chaque jour d'événement", async () => {
    const echecs: string[] = [];
    for (const k of JOURS) {
      await aBlanc(async (db) => {
        try {
          const s = await socle(db);
          const aujourdhui = JOUR_DU_GESTE;
          const ancre = await decaler(db, -k);
          const p = await unePme(db, ancre, "team");
          await db.query("set constraints all immediate");
          await db.query("set constraints all deferred");
          await regler(db, s, "pme", true);
          // La période Team [ancre, ancre + 1 mois) est payée à son premier jour.
          await passerEtPayer(db, ancre);

          const { rows: e } = await db.query<{ fin: string }>(
            "select fin::text from facturation.echeance_de($1::date, $2::date)",
            [ancre, ancre],
          );
          const fin = e[0]!.fin;

          const r = await auJourDeLaPlateforme(db, aujourdhui, () => demander(db, p, "basic"));
          assert.deepEqual(
            r.descente,
            { offre: "basic", le: fin },
            `[+${k} j] la descente est programmée à la fin de la période payée`,
          );
          assert.equal(await offreEnCours(db, p), "team", `[+${k} j] Team reste en vigueur`);

          // L'échéance venue, la descente s'applique et Basic se paie à son tour.
          await passerEtPayer(db, fin);
          assert.equal(await offreEnCours(db, p), "basic", `[+${k} j] Basic à l'échéance`);

          const factures = await facturesDuTitulaire(db, p.licence);
          assert.equal(factures.length, 2, `[+${k} j] deux factures : Team puis Basic`);
          const [team, basic] = factures as [(typeof factures)[0], (typeof factures)[0]];
          assert.equal(team.couvre_au, basic.couvre_du, `[+${k} j] aucun trou, aucun jour double`);
          // Chaque jour est au tarif de l'offre en vigueur ce jour-là : exactement le prix de
          // chaque offre, ni plus (le +24,194 de la porte directe), ni moins.
          assert.equal(Number(team.montant_ht), await prix(db, "team", ancre), `[+${k} j] Team`);
          assert.equal(Number(basic.montant_ht), await prix(db, "basic", fin), `[+${k} j] Basic`);
          assert.ok(aujourdhui >= ancre, "le jour d'événement est dans la période");
        } catch (erreur) {
          echecs.push((erreur as Error).message.split("\n")[0]!);
        }
      });
    }
    assert.deepEqual(
      echecs,
      [],
      `${echecs.length} jour(s) d'événement en défaut sur ${JOURS.length}`,
    );
  });
});
