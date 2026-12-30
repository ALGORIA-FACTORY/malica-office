/**
 * Les portes que le lot S1a ouvre à la tour, jointes par le DÉPÔT de la tour (`depots/tour.ts`), celui que
 * l'écran appelle : chaque méthode part vers sa fonction de la base avec ses arguments, sous l'opérateur ;
 * une saisie mal formée est refusée par une clé avant d'atteindre la base. Les gestes eux-mêmes (refus
 * nommés, audit, idempotence) sont éprouvés fichier par fichier ; celle-ci prouve le branchement.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/les-portes-de-la-tour-du-lot-s1a-par-le-depot.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import { tour } from "../depots/tour.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { ADMIN, pool } from "./decor-d-avance.ts";
import {
  aBlanc,
  compter,
  enTour,
  jourDe,
  passer,
  regler,
  reglerLAbonnement,
  socle,
  unCabinetEnRetard,
  unePme,
  unePmeFermeePourImpaye,
  unReleveAEncaisser,
} from "./decor-des-silences.ts";

const MOTIF = "Geste de la tour, éprouvé par le dépôt";

describe("les portes du lot S1a, par le dépôt de la tour", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("S08 : un délai se prolonge ; l'identifiant mal formé est refusé", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const jour = await jourDe(db);
      await assert.rejects(
        enTour(db, f.s.operateur, () => tour.demandeProlonger(db, "pas-un-uuid", jour, MOTIF)),
        /refus\.saisie\.mal_formee/,
      );
      await enTour(db, f.s.operateur, () =>
        tour.demandeProlonger(
          db,
          f.demande,
          new Date(Date.parse(jour) + 5 * 864e5).toISOString().slice(0, 10),
          MOTIF,
        ),
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.delais_prolonges where demande_id = $1",
          [f.demande],
        ),
        1,
      );
    });
  });

  it("S09 : un virement d'un autre montant se constate par le dépôt", async () => {
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      const recu = await jourDe(db);
      await enTour(db, r.d.operateur, () =>
        tour.virementConstater(db, r.releve, "1.000", recu, "VIR-D1", MOTIF),
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.virements_de_releve where releve_id = $1",
          [r.releve],
        ),
        1,
      );
    });
  });

  it("un virement se constate et s'encaisse au montant tapé avec sa virgule et ses espaces", async () => {
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      const recu = await jourDe(db);
      await enTour(db, r.d.operateur, () =>
        tour.virementConstater(db, r.releve, " 1,5 ", recu, "VIR-D1V", MOTIF),
      );
      const constate = await db.query<{ montant: string }>(
        "select montant::numeric(18,3)::text as montant from facturation.virements_de_releve where releve_id = $1",
        [r.releve],
      );
      assert.deepEqual(constate.rows, [{ montant: "1.500" }]);
    });
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      const recu = await jourDe(db);
      const { rows } = await db.query<{ montant: string }>(
        "select montant_ttc::numeric(18,3)::text as montant from facturation.releves_cabinet where id = $1",
        [r.releve],
      );
      // « 1 234,500 » : ce que l'écran affiche et que la personne recopie.
      const tape = rows[0]!.montant.replace(".", ",").replace(/\B(?=(\d{3})+,)/gu, " ");
      const facture = await enTour(db, r.d.operateur, () =>
        tour.encaisserVirement(db, r.releve, tape, recu, "VIR-D1E"),
      );
      assert.ok(facture.numero);
      await assert.rejects(
        enTour(db, r.d.operateur, () =>
          tour.encaisserVirement(db, r.releve, "mille", recu, "VIR-D1F"),
        ),
        /refus\.saisie\.mal_formee/,
      );
    });
  });

  it("S10 : une licence sans société se rattache par le dépôt", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLAbonnement(db, s);
      const ancre = await jourDe(db, -3);
      const pme = await unePme(db, ancre);
      await db.query("delete from facturation.licence_organisations where licence_id = $1", [
        pme.licence,
      ]);
      await passer(db, ancre);
      await enTour(db, s.operateur, () =>
        tour.licenceRattacher(db, pme.licence, pme.tenant, MOTIF),
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.licence_organisations where licence_id = $1",
          [pme.licence],
        ),
        1,
      );
    });
  });

  it("S10 : un autre titulaire se désigne par le dépôt", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLAbonnement(db, s);
      const ancre = await jourDe(db, -3);
      const pme = await unePme(db, ancre, "team");
      const autre = randomUUID();
      await personnesDEssai(db, autre);
      await db.query(
        "insert into identity.profiles (user_id, display_name) values ($1, 'Wafa Trabelsi')",
        [autre],
      );
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [pme.tenant, autre],
      );
      await db.query("delete from identity.profiles where user_id = $1", [pme.titulaire]);
      await passer(db, ancre);
      await enTour(db, s.operateur, () =>
        tour.licenceDesignerTitulaire(db, pme.licence, autre, MOTIF),
      );
      const { rows } = await db.query<{ titulaire: string }>(
        "select titulaire from facturation.licences where id = $1",
        [pme.licence],
      );
      assert.equal(rows[0]!.titulaire, autre);
    });
  });

  it("S11 : une échéance hors fenêtre se demande ou se passe en pertes par le dépôt", async () => {
    await aBlanc(async (db) => {
      const { s, c } = await unCabinetEnRetard(db);
      await db.query("reset role");
      const { rows } = await db.query<{ p: string }>(
        "select periode::text as p from facturation.echeances_hors_fenetre where cabinet_id = $1 order by 1",
        [c.cabinet],
      );
      assert.ok(rows.length >= 2);
      await enTour(db, s.operateur, () => tour.echeanceDemander(db, c.cabinet, rows[0]!.p, MOTIF));
      await enTour(db, s.operateur, () =>
        tour.echeancePasserEnPertes(db, c.cabinet, rows[1]!.p, MOTIF),
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.releves_cabinet where cabinet_id = $1 and periode = $2::date",
          [c.cabinet, rows[0]!.p],
        ),
        1,
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.echeances_abandonnees where cabinet_id = $1",
          [c.cabinet],
        ),
        1,
      );
    });
  });

  it("S12 : un périmètre se rouvre puis se rattrape par le dépôt ; un périmètre inconnu est refusé", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const pme = await unePme(db, await jourDe(db, -3));
      await regler(db, s, "pme", false);
      await assert.rejects(
        enTour(db, s.operateur, () => tour.facturationRattraper(db, "autre", MOTIF)),
        /refus\.saisie\.mal_formee/,
      );
      await enTour(db, s.operateur, () => tour.reglerFacturationAuto(db, "pme", true, 1, MOTIF));
      await enTour(db, s.operateur, () => tour.facturationRattraper(db, "pme", MOTIF));
      assert.equal(
        await compter(db, "select count(*) as n from facturation.demande_due_ouverte($1)", [
          pme.licence,
        ]),
        1,
      );
    });
  });

  it("S15 : la décision du CEO se pose et un courriel arrêté se transmet par le dépôt", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const elle = randomUUID();
      await personnesDEssai(db, elle);
      await db.query(
        "insert into notif.preferences (user_id, email_actif, cadence) values ($1, false, 'jamais')",
        [elle],
      );
      const { rows } = await db.query<{ r: { envoi_id: string } }>(
        "select notif.poster($1, 'impaye.rappel', 'F-DEPOT', '{}'::jsonb, null, 'email') as r",
        [elle],
      );
      await enTour(db, s.operateur, () => tour.courrielTransmettre(db, rows[0]!.r.envoi_id, MOTIF));
      assert.equal(
        await compter(
          db,
          "select count(*) as n from notif.envois where destinataire = $1 and decision = 'a_remettre'",
          [elle],
        ),
        1,
      );
      await enTour(db, s.operateur, () =>
        tour.reglerTransactionnel(db, rows[0]!.r.envoi_id, true, MOTIF),
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where action = 'notification.transactionnel_regle'",
        ),
        1,
      );
      await assert.rejects(
        enTour(db, s.operateur, () =>
          tour.reglerTransactionnel(db, rows[0]!.r.envoi_id, "oui" as unknown as boolean, MOTIF),
        ),
        /refus\.saisie\.mal_formee/,
      );
    });
  });

  it("S02 : une notification inconnue se clôt par le dépôt ; une décision inconnue est refusée", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await db.query("select public.paiement_notification_inconnue_dire('flouci', $1, 'S-DEPOT')", [
        randomUUID(),
      ]);
      const { rows } = await db.query<{ id: string }>(
        "select id from facturation.notifications_inconnues",
      );
      await assert.rejects(
        enTour(db, s.operateur, () =>
          tour.notificationInconnueClasser(db, rows[0]!.id, "peut_etre", MOTIF),
        ),
        /refus\.saisie\.mal_formee/,
      );
      await enTour(db, s.operateur, () =>
        tour.notificationInconnueClasser(db, rows[0]!.id, "constatee", MOTIF),
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.notifications_inconnues_classees",
          [],
        ),
        1,
      );
    });
  });
});
