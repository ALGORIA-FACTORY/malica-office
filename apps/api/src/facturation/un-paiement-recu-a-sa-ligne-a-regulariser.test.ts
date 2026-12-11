/**
 * Un paiement reçu ne se perd jamais, ni en silence : la table de ce qui reste à régulariser
 * (lot S0 de la règle simple de facturation ; audit des silences S01 à S04).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Quand l'argent est reçu mais qu'un de ses effets échoue, le seul témoin était une ligne de
 * journal que rien ne lisait. Ce lot pose le contrat que les lots P1 et S1 appellent :
 * `facturation.a_regulariser_inscrire` écrit une ligne en ajout seul, la trace dans l'audit, et la
 * tour la lit par `plateforme.a_traiter()`. `a_regulariser_clore` la ferme par un acte nommé.
 *
 * Éprouvé par exécution : la ligne naît avec la clé SANS son argument, deux échecs identiques n'en
 * font qu'une, rien ne se réécrit, seul un opérateur lit la tour, aucun rôle de connexion
 * n'atteint les tables ni les fonctions, et une clôture sans motif ou sans rien à clore est refusée.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-paiement-recu-a-sa-ligne-a-regulariser.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc, jourDe, socle } from "./decor-d-avance.ts";
import { decor, enPersonne, ouvrirLePerimetrePme, passerEtPayer } from "./decor-de-facture.ts";
import { demander } from "./les-gestes-d-une-demande.ts";

const CLE = "refus.facturation.destinataire_sans_nom";
const ARGUMENT = "?destinataire=3f2b9c1e-0000-4000-8000-00000000abcd";

interface Ligne {
  cle: string;
  effet: string;
  detail: Record<string, unknown>;
}
interface DeLaTour {
  famille: string;
  objet_id: string;
  societe: string;
  montant: string;
  devise: string;
  porte: string;
  cle_du_refus: string;
}

const inscrire = (db: pg.PoolClient, paiement: string, effet: string, cle: string, detail = "{}") =>
  db.query("select facturation.a_regulariser_inscrire($1, $2, $3, $4::jsonb)", [
    paiement,
    effet,
    cle,
    detail,
  ]);

const lignes = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<Ligne>(
      "select cle, effet, detail from facturation.paiements_a_regulariser where paiement_id = $1 order by constate_le, id",
      [paiement],
    )
  ).rows;

const audits = async (db: pg.PoolClient, paiement: string, action: string) =>
  (
    await db.query<{ payload: Record<string, unknown>; tenant_id: string }>(
      "select payload, tenant_id from audit.event_log where object_id = $1 and action = $2",
      [paiement, action],
    )
  ).rows;

const laTour = (db: pg.PoolClient, operateur: string) =>
  enPersonne(
    db,
    operateur,
    // Les réglages de la tour qui manquent à une base d'épreuve (banque, prestataire…) ont leur propre
    // épreuve (`une-base-neuve-dit-ses-reglages-manquants`) : ici, seulement ce qu'un paiement fait naître.
    async () =>
      (
        await db.query<DeLaTour>(
          "select * from plateforme.a_traiter() where famille not like 'reglage\\_manquant\\_%'",
        )
      ).rows,
  );

/** Une PME, une demande à payer (donc un paiement), un opérateur. */
async function unPaiement(db: pg.PoolClient) {
  const s = await socle(db);
  const ancre = await jourDe(db, -10);
  const d = await decor(db, "basic", ancre);
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, ancre);
  const demande = await demander(db, d, "solo");
  return { s, d, paiement: demande.paiement_id, ttc: demande.ttc };
}

describe("un paiement reçu à régulariser", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("naît avec sa clé sans argument, se dit à l'audit et se lit dans la tour", async () => {
    await aBlanc(async (db) => {
      const { d, paiement, ttc } = await unPaiement(db);
      // Une montée qui attend son paiement en ligne n'appelle aucun geste de la tour (11 décembre 2026).
      assert.equal((await laTour(db, d.operateur)).length, 0, "rien à traiter au départ");

      await inscrire(db, paiement, "periode", CLE + ARGUMENT, '{"attendu":"devis_obsolete"}');

      const l = await lignes(db, paiement);
      assert.equal(l.length, 1);
      assert.equal(l[0]!.cle, CLE, "la clé est rangée SANS son argument");
      assert.equal(l[0]!.effet, "periode");
      assert.deepEqual(l[0]!.detail, { attendu: "devis_obsolete" });

      const a = await audits(db, paiement, "paiement.a_regulariser");
      assert.equal(a.length, 1, "un événement d'audit, pas seulement une ligne");
      assert.deepEqual(a[0]!.payload, { effet: "periode", cle: CLE });
      assert.equal(a[0]!.tenant_id, d.tenant, "au nom de la société qui a payé");

      const tour = await laTour(db, d.operateur);
      assert.equal(tour.length, 1);
      assert.equal(tour[0]!.famille, "paiement_a_regulariser");
      assert.equal(tour[0]!.objet_id, paiement);
      assert.equal(tour[0]!.societe, d.tenant);
      assert.equal(Number(tour[0]!.montant), Number(ttc), "le montant reçu, tel que payé");
      assert.equal(tour[0]!.devise.length, 3);
      assert.equal(tour[0]!.cle_du_refus, CLE);
      assert.equal(tour[0]!.porte, "plateforme.paiement_reprendre");
    });
  });

  it("l'anomalie du prestataire a sa propre porte, lue en base", async () => {
    await aBlanc(async (db) => {
      const { d, paiement } = await unPaiement(db);
      await inscrire(db, paiement, "anomalie_prestataire", "refus.paiement.montant_different");
      const tour = await laTour(db, d.operateur);
      assert.equal(tour[0]!.porte, "plateforme.paiement_trancher_anomalie");
    });
  });

  it("n'écrit pas deux fois la même cause ; une autre cause s'ajoute", async () => {
    await aBlanc(async (db) => {
      const { paiement } = await unPaiement(db);
      await inscrire(db, paiement, "facture", CLE);
      await inscrire(db, paiement, "facture", CLE + ARGUMENT);
      assert.equal((await lignes(db, paiement)).length, 1, "même cause : une seule ligne");
      assert.equal((await audits(db, paiement, "paiement.a_regulariser")).length, 1);

      await inscrire(db, paiement, "facture", "refus.facturation.serie_absente");
      await inscrire(db, paiement, "releve", CLE);
      assert.equal(
        (await lignes(db, paiement)).length,
        3,
        "autre cause, autre effet : autant de lignes",
      );
    });
  });

  it("refuse une saisie qui ne dit pas ce qui a échoué", async () => {
    await aBlanc(async (db) => {
      const { paiement } = await unPaiement(db);
      await db.query("savepoint e");
      for (const [args, attendu] of [
        [[paiement, "periode", "  "], /refus\.saisie\.incomplete/],
        [[paiement, "periode", "?seulement=argument"], /refus\.saisie\.incomplete/],
        [[paiement, "effet_qui_n_existe_pas", CLE], /refus\.regularisation\.effet_inconnu/],
        [["00000000-0000-4000-8000-000000000000", "periode", CLE], /refus\.introuvable\.paiement/],
      ] as const) {
        await assert.rejects(() => inscrire(db, ...(args as [string, string, string])), attendu);
        await db.query("rollback to savepoint e");
      }
      assert.equal((await lignes(db, paiement)).length, 0, "rien n'a été écrit");
    });
  });

  it("ne se réécrit pas : ni mise à jour, ni suppression (R7)", async () => {
    await aBlanc(async (db) => {
      const { paiement } = await unPaiement(db);
      await inscrire(db, paiement, "periode", CLE);
      await db.query("savepoint r7");
      await assert.rejects(
        () => db.query("update facturation.paiements_a_regulariser set cle = 'autre'"),
        /R7/,
      );
      await db.query("rollback to savepoint r7");
      await assert.rejects(() => db.query("delete from facturation.paiements_a_regulariser"), /R7/);
      await db.query("rollback to savepoint r7");
      assert.equal((await lignes(db, paiement))[0]!.cle, CLE);
    });
  });

  it("n'est lisible que d'un opérateur ; aucun rôle de connexion n'atteint les tables ni les fonctions", async () => {
    await aBlanc(async (db) => {
      const { s, d, paiement } = await unPaiement(db);
      await inscrire(db, paiement, "periode", CLE);

      for (const qui of [d.titulaire, s.intrus]) {
        await assert.rejects(
          () =>
            enPersonne(db, qui, async () => {
              await db.query("select * from plateforme.a_traiter()");
            }),
          /refus\.reserve\.plateforme/,
          "la tour est réservée aux opérateurs",
        );
        for (const sql of [
          "select * from facturation.paiements_a_regulariser",
          "select * from facturation.paiements_regularises",
          "select * from facturation.paiements_a_regulariser_ouverts_v",
          `select facturation.a_regulariser_inscrire('${paiement}', 'periode', '${CLE}')`,
          `select facturation.a_regulariser_clore('${paiement}', 'periode', 'repris', 'x')`,
        ]) {
          await assert.rejects(
            () =>
              enPersonne(db, qui, async () => {
                await db.query(sql);
              }),
            /permission denied/,
            sql,
          );
        }
      }
    });
  });

  it("se ferme par un acte nommé, jamais par une réécriture", async () => {
    await aBlanc(async (db) => {
      const { d, paiement } = await unPaiement(db);
      await inscrire(db, paiement, "periode", CLE);
      await inscrire(db, paiement, "periode", "refus.facturation.serie_absente");
      await inscrire(db, paiement, "releve", CLE);

      // La porte de la tour (lot S1) appelle la clôture sous l'identité de l'opérateur ; ici, la
      // fonction est appelée par le propriétaire de la base, l'opérateur nommé dans le jeton.
      const clore = async (issue: string, motif: string, effet = "periode") => {
        await db.query("select set_config('request.jwt.claim.sub', $1, true)", [d.operateur]);
        const r = await db.query<{ n: number }>(
          "select facturation.a_regulariser_clore($1, $2, $3, $4) as n",
          [paiement, effet, issue, motif],
        );
        return r.rows[0]!.n;
      };

      await db.query("savepoint c");
      await assert.rejects(() => clore("repris", "  "), /refus\.saisie\.incomplete/);
      await db.query("rollback to savepoint c");
      await assert.rejects(() => clore("sans_suite", "on oublie"), /refus\.saisie\.incomplete/);
      await db.query("rollback to savepoint c");
      assert.equal((await laTour(db, d.operateur)).length, 3, "rien n'a été fermé par un refus");

      assert.equal(
        await clore("repris", "Série rétablie, période rouverte"),
        2,
        "les deux causes de l'effet",
      );
      const reste = await laTour(db, d.operateur);
      assert.equal(reste.length, 1, "l'autre effet reste à traiter");
      assert.equal((await audits(db, paiement, "paiement.regularise")).length, 1);
      const cloture = await db.query<{ issue: string; motif: string; regularise_par: string }>(
        "select issue, motif, regularise_par from facturation.paiements_regularises",
      );
      assert.equal(cloture.rows.length, 2);
      assert.equal(cloture.rows[0]!.regularise_par, d.operateur, "l'acte porte son auteur");
      assert.equal(cloture.rows[0]!.issue, "repris");

      await db.query("savepoint c");
      await assert.rejects(
        () => clore("repris", "deuxième fois"),
        /refus\.reprise\.rien_a_reprendre/,
        "rien à reprendre une seconde fois",
      );
      await db.query("rollback to savepoint c");
      await db.query("savepoint r7");
      await assert.rejects(() => db.query("delete from facturation.paiements_regularises"), /R7/);
      await db.query("rollback to savepoint r7");

      // Un nouvel échec du même effet, après la clôture, rouvre un dossier : la clôture n'éteint pas l'avenir.
      await inscrire(db, paiement, "periode", CLE);
      assert.equal((await laTour(db, d.operateur)).length, 2);
      assert.equal(await clore("rembourse", "Argent rendu au client", "releve"), 1);
    });
  });
});
