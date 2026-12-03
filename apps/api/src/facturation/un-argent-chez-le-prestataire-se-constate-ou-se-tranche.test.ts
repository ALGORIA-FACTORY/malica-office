/**
 * Un argent que le prestataire dit avoir encaissé se constate ou se tranche, jamais ne se perd
 * (lot S1, audit des silences S02, S04, S20 ; règle R8).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Trois états bloquants n'avaient aucune sortie : (1) le prestataire dit « payé » pour un autre montant
 * ou un autre paiement : un simple audit que rien ne lisait ; (2) l'argent est encaissé chez le
 * prestataire et sa notification s'est perdue : rien ne réinterrogeait ; (3) un « payé » sans montant
 * lisible : ni solde ni audit si le locataire manquait. Chacun est maintenant une ligne à traiter de la
 * tour et une porte nominative, motivée, qui règle ou rend l'argent, une seule fois.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-argent-chez-le-prestataire-se-constate-ou-se-tranche.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc, jourDe, socle } from "./decor-d-avance.ts";
import {
  commeLApi,
  decor,
  enPersonne,
  ouvrirLePerimetrePme,
  passerEtPayer,
} from "./decor-de-facture.ts";
import { demander, ouvrirLeLien } from "./les-gestes-d-une-demande.ts";

interface DeLaTour {
  famille: string;
  objet_id: string;
  porte: string;
  cle_du_refus: string;
}

const laTour = (db: pg.PoolClient, operateur: string) =>
  enPersonne(
    db,
    operateur,
    async () =>
      // Un paiement mis en solde laisse un solde créditeur à rembourser : une autre famille de la tour,
      // qui n'est pas la ligne de ce paiement.
      (
        await db.query<DeLaTour>(
          "select * from plateforme.a_traiter() where famille = 'paiement_a_regulariser'",
        )
      ).rows,
  );

/** Une PME qui a une demande à payer (une montée vers Solo). */
async function unePmeAvecUneDemande(db: pg.PoolClient) {
  const s = await socle(db);
  const ancre = await jourDe(db, -10);
  const d = await decor(db, "basic", ancre);
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, ancre);
  const demande = await demander(db, d, "solo");
  const { rows } = await db.query<{ unites: string }>(
    `select trunc(v.montant_ttc * power(10::numeric, x.exposant))::bigint::text as unites
       from facturation.paiements_en_ligne_v v join ref.devises x on x.code = v.devise
      where v.paiement_id = $1`,
    [demande.paiement_id],
  );
  return { s, d, paiement: demande.paiement_id, unites: BigInt(rows[0]!.unites) };
}

const signalerUneAnomalie = (
  db: pg.PoolClient,
  qui: string,
  paiement: string,
  reference: string,
  detail: Record<string, unknown>,
) =>
  // Le constat vient de l'API (RC-3) : la porte n'est accordée qu'à son rôle, sous les claims de la personne.
  enPersonne(db, qui, () =>
    commeLApi(db, async () => {
      await db.query("select public.paiement_signaler_anomalie($1, 'clictopay', $2, $3::jsonb)", [
        paiement,
        reference,
        JSON.stringify(detail),
      ]);
    }),
  );

const trancher = (
  db: pg.PoolClient,
  qui: string,
  paiement: string,
  decision: string,
  motif: string,
  reference: string | null = null,
  unites: bigint | null = null,
) =>
  enPersonne(db, qui, async () => {
    const { rows } = await db.query<{ r: Record<string, unknown> }>(
      "select plateforme.paiement_trancher_anomalie($1, $2, $3, $4, $5) as r",
      [paiement, decision, motif, reference, unites === null ? null : unites.toString()],
    );
    return rows[0]!.r;
  });

describe("un argent chez le prestataire", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une anomalie du prestataire est une ligne à trancher : mise en solde, une seule fois", async () => {
    await aBlanc(async (db) => {
      const { s, d, paiement, unites } = await unePmeAvecUneDemande(db);
      const dit = unites - 500n;
      await signalerUneAnomalie(db, d.titulaire, paiement, "REF-ANO", {
        unites_encaissees: Number(dit),
      });

      const tour = await laTour(db, s.operateur);
      assert.equal(tour.length, 1, "la tour la voit");
      assert.equal(tour[0]!.objet_id, paiement);
      assert.equal(tour[0]!.cle_du_refus, "refus.paiement.montant_different");
      assert.equal(tour[0]!.porte, "plateforme.paiement_trancher_anomalie");
      assert.equal(
        (
          await db.query(
            "select 1 from audit.event_log where object_id = $1 and action = 'paiement.a_regulariser'",
            [paiement],
          )
        ).rowCount,
        1,
        "l'audit dit la ligne",
      );
      // Rien n'est solde tant que personne n'a tranché : le paiement n'est pas payé.
      assert.equal(
        (
          await db.query(
            "select 1 from facturation.paiement_evenements where etat = 'paye' and paiement_id = $1",
            [paiement],
          )
        ).rowCount,
        0,
      );

      // Signalée de nouveau (chaque vérification la revoit) : toujours UNE ligne.
      await signalerUneAnomalie(db, d.titulaire, paiement, "REF-ANO", {
        unites_encaissees: Number(dit),
      });
      assert.equal((await laTour(db, s.operateur)).length, 1);

      // La porte exige un opérateur, un motif, une décision connue.
      await assert.rejects(
        () => trancher(db, d.titulaire, paiement, "mettre_en_solde", "je veux"),
        /refus\.reserve\.plateforme/,
      );
      await assert.rejects(
        () => trancher(db, s.operateur, paiement, "mettre_en_solde", " "),
        /refus\.saisie\.incomplete/,
      );
      await assert.rejects(
        () => trancher(db, s.operateur, paiement, "effacer", "x"),
        /refus\.anomalie\.decision_inconnue/,
      );
      await assert.rejects(
        () => trancher(db, s.operateur, paiement, "rembourser", "x"),
        /refus\.saisie\.incomplete/,
        "rembourser exige la référence du remboursement",
      );

      const r = await trancher(
        db,
        s.operateur,
        paiement,
        "mettre_en_solde",
        "Montant lu au tableau de bord du prestataire",
      );
      assert.equal(
        Number(r["montant"]),
        Number(dit) / 1000,
        "le montant que le prestataire a encaissé",
      );
      const solde = await db.query<{ s: string }>(
        "select facturation.solde_crediteur($1)::text as s",
        [d.licence],
      );
      assert.equal(
        Number(solde.rows[0]!.s) >= Number(dit) / 1000,
        true,
        "l'argent est un solde créditeur de la PME",
      );
      assert.equal((await laTour(db, s.operateur)).length, 0, "la ligne est close");
      await assert.rejects(
        () => trancher(db, s.operateur, paiement, "mettre_en_solde", "encore"),
        /refus\.reprise\.rien_a_reprendre/,
        "jamais deux fois",
      );
      assert.equal(
        (
          await db.query("select 1 from facturation.paiements_en_double where paiement_id = $1", [
            paiement,
          ])
        ).rowCount,
        1,
        "un seul solde né",
      );
    });
  });

  it("une anomalie se rembourse d'un trait, avec la référence du remboursement", async () => {
    await aBlanc(async (db) => {
      const { s, d, paiement, unites } = await unePmeAvecUneDemande(db);
      await signalerUneAnomalie(db, d.titulaire, paiement, "REF-ANO2", {
        unites_encaissees: Number(unites) + 1000,
      });
      const r = await trancher(
        db,
        s.operateur,
        paiement,
        "rembourser",
        "Montant erroné rendu au client",
        "VIR-RETOUR-9",
      );
      assert.equal(Number(r["montant"]), Number(unites + 1000n) / 1000);
      const rendu = await db.query<{ total: string }>(
        `select coalesce(sum(r.montant), 0)::text as total from facturation.remboursements r
           join facturation.paiements_en_double x on x.id = r.double_id where x.paiement_id = $1`,
        [paiement],
      );
      assert.equal(Number(rendu.rows[0]!.total), Number(unites + 1000n) / 1000);
      const solde = await db.query<{ s: string }>(
        "select facturation.solde_crediteur($1)::text as s",
        [d.licence],
      );
      assert.equal(Number(solde.rows[0]!.s), 0, "rien ne reste en solde : l'argent est rendu");
      assert.equal((await laTour(db, s.operateur)).length, 0);
    });
  });

  it("un montant que le prestataire ne dit pas se nomme ; l'opérateur le lit chez lui et le signe", async () => {
    await aBlanc(async (db) => {
      const { s, d, paiement, unites } = await unePmeAvecUneDemande(db);
      await signalerUneAnomalie(db, d.titulaire, paiement, "REF-ANO3", { unites_encaissees: null });
      await assert.rejects(
        () => trancher(db, s.operateur, paiement, "mettre_en_solde", "sans montant"),
        /refus\.paiement\.unites_illisibles/,
      );
      assert.equal((await laTour(db, s.operateur)).length, 1, "rien n'a changé");
      const r = await trancher(
        db,
        s.operateur,
        paiement,
        "mettre_en_solde",
        "Montant lu chez le prestataire",
        null,
        unites,
      );
      assert.equal(Number(r["montant"]), Number(unites) / 1000);
    });
  });

  it("un argent encaissé que rien n'a constaté se constate par la porte de la tour", async () => {
    await aBlanc(async (db) => {
      const { s, d, paiement, unites } = await unePmeAvecUneDemande(db);
      await ouvrirLeLien(db, d, paiement, "REF-PERDU");
      const constater = (qui: string, reference: string, u: bigint, motif: string) =>
        enPersonne(db, qui, async () => {
          const { rows } = await db.query<{ r: Record<string, unknown> }>(
            "select plateforme.paiement_constater($1, $2, $3, $4) as r",
            [paiement, reference, u.toString(), motif],
          );
          return rows[0]!.r;
        });

      await assert.rejects(
        () => constater(d.titulaire, "REF-PERDU", unites, "x"),
        /refus\.reserve\.plateforme/,
      );
      await assert.rejects(
        () => constater(s.operateur, "REF-PERDU", unites, " "),
        /refus\.saisie\.incomplete/,
      );
      await assert.rejects(
        () => constater(s.operateur, "REF-INCONNUE", unites, "x"),
        /refus\.paiement\.prestataire_du_lien/,
        "une référence que le prestataire n'a pas rendue pour ce paiement ne se constate pas",
      );
      await assert.rejects(
        () => constater(s.operateur, "REF-PERDU", unites - 1n, "x"),
        /refus\.paiement\.montant_different/,
        "un autre montant se tranche (anomalie), il ne se constate pas",
      );

      await constater(
        s.operateur,
        "REF-PERDU",
        unites,
        "Notification perdue ; encaissé le jour même chez le prestataire",
      );
      const etats = await db.query<{ etat: string }>(
        "select etat from facturation.paiement_evenements where paiement_id = $1 order by etat",
        [paiement],
      );
      assert.deepEqual(
        etats.rows.map((r) => r.etat),
        ["lien_cree", "paye"],
        "le paiement est constaté",
      );
      const periode = await db.query(
        "select 1 from facturation.periodes_payees where paiement_id = $1",
        [paiement],
      );
      assert.equal(periode.rowCount, 1, "et ses effets suivent, comme pour tout paiement");
      const audit = await db.query<{ actor: string }>(
        "select actor from audit.event_log where object_id = $1 and action = 'paiement.constate_par_la_tour'",
        [paiement],
      );
      assert.equal(audit.rowCount, 1);
      assert.equal(
        audit.rows[0]!.actor,
        s.operateur,
        "nominatif : l'opérateur, jamais un compte de service",
      );
      await assert.rejects(
        () => constater(s.operateur, "REF-PERDU", unites, "encore"),
        /refus\.reprise\.rien_a_reprendre/,
        "constaté une fois, jamais deux",
      );
    });
  });

  it("la réconciliation liste les liens d'argent réel restés sans conclusion, et eux seuls", async () => {
    await aBlanc(async (db) => {
      const { paiement, d } = await unePmeAvecUneDemande(db);
      await ouvrirLeLien(db, d, paiement, "REF-OUVERT");
      const lister = async () =>
        (
          await db.query<{ paiement_id: string }>(
            "select * from fabrique.paiements_a_reconcilier()",
          )
        ).rows.map((r) => r.paiement_id);
      assert.equal(
        (await lister()).includes(paiement),
        false,
        "un lien tout neuf attend son client",
      );

      // Le lien date de plus longtemps que sa page ne vit : il est à constater.
      await db.query(
        "alter table facturation.paiement_evenements disable trigger paiement_evenements_ne_se_reecrit_pas",
      );
      await db.query(
        "update facturation.paiement_evenements set le = now() - interval '3 hours' where paiement_id = $1",
        [paiement],
      );
      assert.equal(
        (await lister()).includes(paiement),
        true,
        "une page fermée sans conclusion se réinterroge",
      );

      // Trop ancien pour les délais que la tour a réglés : on ne réinterroge pas indéfiniment.
      await db.query(
        "update facturation.paiement_evenements set le = now() - interval '400 days' where paiement_id = $1",
        [paiement],
      );
      assert.equal(
        (await lister()).includes(paiement),
        false,
        "la fenêtre est celle des délais de la tour",
      );

      // Conclu par « refusé » : plus rien à constater.
      await db.query(
        "update facturation.paiement_evenements set le = now() - interval '3 hours' where paiement_id = $1",
        [paiement],
      );
      await db.query(
        "alter table facturation.paiement_evenements enable trigger paiement_evenements_ne_se_reecrit_pas",
      );
      await enPersonne(db, d.titulaire, () =>
        commeLApi(db, async () => {
          await db.query(
            "select public.paiement_refus_de_l_api($1, 'clictopay', 'REF-OUVERT', '{}'::jsonb)",
            [paiement],
          );
        }),
      );
      assert.equal(
        (await lister()).includes(paiement),
        false,
        "un lien conclu ne se réinterroge pas",
      );
    });
  });
});
