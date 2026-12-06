/**
 * La tour voit chaque licence et la solde sans trou (6 décembre 2026, migration 20261231650500).
 *
 * Constat du pilote : des demandes `montee_demandee` ouvertes sur des licences sans société, que la tour
 * ne nommait nulle part et qu'aucune porte ne retirait. Ici :
 *  - la licence sans société est listée (`tour.licences`, drapeau « sans_societe ») avec sa demande, et
 *    « à traiter » nomme la licence et sa demande ;
 *  - « Retirer la demande » : refusée à qui n'est pas opérateur, sans motif, sur une demande payée ;
 *    acceptée, le paiement devient « remplacé », l'acte est journalisé ; rejouée, rien ne change ;
 *  - « Résilier la licence » : refusée tant qu'une société active est servie ; acceptée sans société ;
 *  - une licence dont les sociétés sont toutes archivées se nomme à part s'il lui reste une demande
 *    impayée (décision du 6 décembre 2026 ; sinon elle est suspendue d'elle-même, hors « à traiter »),
 *    et se rend servie en réactivant.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-tour-solde-une-licence-sans-societe.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { tour } from "../depots/tour.ts";
import { ADMIN, pool } from "./decor-d-avance.ts";
import {
  aBlanc,
  compter,
  enTour,
  jourDe,
  laTour,
  porte,
  refus,
  unePmeFermeePourImpaye,
} from "./decor-des-silences.ts";

const MOTIF = "Licence restée sans société : la tour solde";

/** Une PME dont la demande due est ouverte, puis dont la société quitte la licence. */
async function uneLicenceOrpheline(db: pg.PoolClient) {
  const f = await unePmeFermeePourImpaye(db);
  await db.query("delete from facturation.licence_organisations where licence_id = $1", [
    f.pme.licence,
  ]);
  return f;
}

const etatDuPaiement = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<{ etat: string }>(
      "select etat from facturation.paiements_en_ligne_v where paiement_id = $1",
      [paiement],
    )
  ).rows[0]!.etat;

const essai = async (db: pg.PoolClient, qui: string, sql: string, valeurs: unknown[]) =>
  (await enTour(db, qui, () => refus(db, sql, valeurs)))?.message ?? "(accepté)";

describe("la tour solde une licence sans société", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("la licence sans société et sa demande impayée sont listées, et à traiter", async () => {
    await aBlanc(async (db) => {
      const f = await uneLicenceOrpheline(db);
      const licences = await enTour(db, f.s.operateur, () => tour.licences(db));
      const l = licences.find((x) => x.licence_id === f.pme.licence);
      assert.ok(l, "la licence sans société est listée");
      assert.equal(l.etat_societes, "sans_societe");
      assert.deepEqual(l.societes, []);
      assert.equal(l.titulaire, f.pme.titulaire);
      assert.equal(l.titulaire_nom, "Selim Ben Amor");
      assert.equal(l.demandes.length, 1);
      assert.equal(l.demandes[0]!.demande_id, f.demande);
      assert.equal(l.demandes[0]!.montant_ttc, f.ttc);

      const lignes = await laTour(db, f.s.operateur);
      const licence = lignes.filter((t) => t.objet_id === f.pme.licence);
      assert.deepEqual(
        licence.map((t) => [t.famille, t.porte, t.cle_du_refus]),
        [
          [
            "licence_sans_societe",
            "plateforme.licence_rattacher",
            "refus.facturation.licence_sans_societe",
          ],
        ],
        "une seule ligne pour la licence",
      );
      const demande = lignes.find(
        (t) => t.objet_id === f.demande && t.famille === "demande_sans_societe",
      );
      assert.ok(demande, "la demande impayée de la licence sans société est une ligne nommée");
      assert.equal(demande?.porte, "plateforme.demande_retirer");
      assert.equal(Number(demande?.montant), Number(f.ttc));

      // Un compte qui n'est pas opérateur ne lit rien.
      assert.match(
        await essai(db, f.pme.titulaire, "select * from plateforme.licences_de_la_tour()", []),
        /refus\.reserve\.plateforme/,
      );
    });
  });

  it("retirer la demande : refus nommés, puis « remplacé », journalisé, idempotent", async () => {
    await aBlanc(async (db) => {
      const f = await uneLicenceOrpheline(db);
      const SQL = "select plateforme.demande_retirer($1, $2) as r";
      assert.match(
        await essai(db, f.pme.titulaire, SQL, [f.demande, MOTIF]),
        /refus\.reserve\.plateforme/,
      );
      assert.match(
        await essai(db, f.s.operateur, SQL, [f.demande, " "]),
        /refus\.saisie\.incomplete/,
      );

      const r = await enTour(db, f.s.operateur, () => tour.demandeRetirer(db, f.demande, MOTIF));
      assert.deepEqual(r, { demande: f.demande, change: true, retirees: 1 });
      assert.equal(await etatDuPaiement(db, f.paiement), "remplace");
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.demandes_retirees where demande_id = $1 and motif = 'retiree_par_la_tour'",
          [f.demande],
        ),
        1,
      );
      assert.equal(
        await compter(
          db,
          `select count(*) as n from plateforme.interventions
            where licence_id = $1 and acte = 'retrait_demande' and motif = $2 and valeur_text = $3`,
          [f.pme.licence, MOTIF, f.demande],
        ),
        1,
        "le geste est au journal de la tour, motivé",
      );
      const journal = await enTour(db, f.s.operateur, () =>
        tour.journal(db, null, 50, "licence.retrait_demande"),
      );
      assert.ok(journal.some((j) => j.motif === MOTIF));

      const encore = await enTour(db, f.s.operateur, () =>
        tour.demandeRetirer(db, f.demande, MOTIF),
      );
      assert.deepEqual(encore, { demande: f.demande, change: false, retirees: 0 });
      assert.equal(
        (await laTour(db, f.s.operateur)).filter(
          (t) => t.objet_id === f.demande && t.famille === "demande_sans_societe",
        ).length,
        0,
        "la demande retirée quitte « à traiter »",
      );
    });
  });

  it("une demande payée ne se retire pas, et sa facture ne bouge pas", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const recu = await jourDe(db);
      await porte(
        db,
        f.s.operateur,
        "select plateforme.demande_regler_hors_ligne($1, $2::numeric, $3::date, $4, $5) as r",
        [f.demande, f.ttc, recu, "VIR-PAYE", "Virement reçu"],
      );
      assert.equal(await etatDuPaiement(db, f.paiement), "paye");
      assert.match(
        await essai(db, f.s.operateur, "select plateforme.demande_retirer($1, $2) as r", [
          f.demande,
          MOTIF,
        ]),
        /refus\.demande\.deja_payee/,
      );
      assert.equal(await etatDuPaiement(db, f.paiement), "paye");
    });
  });

  it("résilier : refusée à une licence servie, acceptée sans société, ses demandes retirées", async () => {
    await aBlanc(async (db) => {
      const servie = await unePmeFermeePourImpaye(db);
      const SQL = "select plateforme.licence_resilier($1, $2) as r";
      assert.match(
        await essai(db, servie.s.operateur, SQL, [servie.pme.licence, MOTIF]),
        /refus\.licence\.sert_une_societe/,
      );
      assert.match(
        await essai(db, servie.pme.titulaire, SQL, [servie.pme.licence, MOTIF]),
        /refus\.reserve\.plateforme/,
      );
    });
    await aBlanc(async (db) => {
      const f = await uneLicenceOrpheline(db);
      const r = (await enTour(db, f.s.operateur, () =>
        tour.licenceResilier(db, f.pme.licence, MOTIF),
      )) as Record<string, unknown>;
      assert.equal(r["resiliee"], true, "rien de payé ne court : la résiliation vaut le jour même");
      assert.equal(r["change"], true);
      assert.equal(r["demandes_retirees"], 1);
      assert.equal(await etatDuPaiement(db, f.paiement), "remplace");
      const { rows } = await db.query<{ statut: string }>(
        "select statut from facturation.licences where id = $1",
        [f.pme.licence],
      );
      assert.equal(rows[0]!.statut, "resiliee");
      assert.equal(
        await compter(
          db,
          "select count(*) as n from plateforme.interventions where licence_id = $1 and acte = 'resiliation'",
          [f.pme.licence],
        ),
        1,
      );
      const encore = (await enTour(db, f.s.operateur, () =>
        tour.licenceResilier(db, f.pme.licence, MOTIF),
      )) as Record<string, unknown>;
      assert.equal(encore["change"], false, "rejouée, rien ne change");
      assert.equal(
        (await laTour(db, f.s.operateur)).filter(
          (t) => t.objet_id === f.pme.licence || t.objet_id === f.demande,
        ).length,
        0,
        "la licence résiliée quitte « à traiter »",
      );
    });
  });

  /*
   * Avec 20261231650200 (une licence sans société vivante ne doit rien), archiver la dernière société
   * d'une licence active la suspend d'elle-même (`sans_societe_vivante`) et retire ses demandes
   * ouvertes. Décision du CEO du 6 décembre 2026 : une licence ainsi suspendue n'entre dans « à
   * traiter » QUE s'il lui reste une demande impayée.
   */
  it("toutes archivées, sans demande impayée : suspendue d'elle-même, hors « à traiter », reprise par la réactivation", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      await enTour(db, f.s.operateur, () => tour.archiverOrganisation(db, f.pme.tenant, MOTIF));
      const l = (await enTour(db, f.s.operateur, () => tour.licences(db))).find(
        (x) => x.licence_id === f.pme.licence,
      );
      assert.equal(l?.etat_societes, "toutes_archivees");
      assert.equal(l?.societes.length, 1);
      assert.ok(l?.societes[0]!.archivee_le);
      assert.equal(l?.statut, "suspendue");
      assert.equal(l?.motif_suspension, "sans_societe_vivante");
      assert.deepEqual(l?.demandes, [], "ses demandes ouvertes sont retirées");
      assert.equal(
        (await laTour(db, f.s.operateur)).filter((t) => t.objet_id === f.pme.licence).length,
        0,
        "suspendue sans demande impayée : rien à traiter",
      );

      await enTour(db, f.s.operateur, () => tour.reactiverOrganisation(db, f.pme.tenant, MOTIF));
      const apres = (await enTour(db, f.s.operateur, () => tour.licences(db))).find(
        (x) => x.licence_id === f.pme.licence,
      );
      assert.equal(apres?.etat_societes, "servie");
      assert.equal(apres?.statut, "active", "la licence reprend avec sa société");
      assert.equal(apres?.motif_suspension, null);
    });
  });

  it("toutes archivées, une demande impayée restante : la licence se nomme à part, et revient servie par la réactivation", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      // Déjà suspendue sans société vivante quand la demande est encore ouverte : l'archivage ne la
      // retire pas (seule une licence active est suspendue, et ses demandes avec elle).
      await db.query("reset role");
      await db.query(
        `update facturation.licences
            set statut = 'suspendue', suspendue_le = now(), motif_suspension = 'sans_societe_vivante'
          where id = $1`,
        [f.pme.licence],
      );
      await enTour(db, f.s.operateur, () => tour.archiverOrganisation(db, f.pme.tenant, MOTIF));
      const l = (await enTour(db, f.s.operateur, () => tour.licences(db))).find(
        (x) => x.licence_id === f.pme.licence,
      );
      assert.equal(l?.etat_societes, "toutes_archivees");
      assert.equal(l?.demandes.length, 1);
      const lignes = await laTour(db, f.s.operateur);
      const ligne = lignes.find((t) => t.objet_id === f.pme.licence);
      assert.equal(ligne?.famille, "licence_toutes_archivees");
      assert.equal(ligne?.porte, "plateforme.licence_resilier");
      assert.equal(ligne?.societe, f.pme.tenant, "la société à réactiver est nommée");
      assert.ok(
        lignes.find((t) => t.objet_id === f.demande && t.famille === "demande_sans_societe"),
        "la demande impayée restante est nommée",
      );

      await enTour(db, f.s.operateur, () => tour.reactiverOrganisation(db, f.pme.tenant, MOTIF));
      const apres = (await enTour(db, f.s.operateur, () => tour.licences(db))).find(
        (x) => x.licence_id === f.pme.licence,
      );
      assert.equal(apres?.etat_societes, "servie");
      assert.equal(
        (await laTour(db, f.s.operateur)).filter(
          (t) => t.famille === "licence_toutes_archivees" && t.objet_id === f.pme.licence,
        ).length,
        0,
      );
    });
  });
});
