/**
 * Une demande due, non réglée dans son délai, ferme le dossier : la tour le dit, et lui donne deux
 * portes de sortie hors paiement en ligne (lot S1a, audit des silences S08 ; règle R8).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Prestataire en panne, carte refusée, client qui préfère un virement : le dossier d'une PME se
 * fermait à `ferme_le` et rien, côté tour, ne permettait ni d'inscrire un règlement hors ligne ni de
 * prolonger le délai ; le seul geste était de rembourser. Maintenant :
 *   - la fermeture se dit (audit `abonnement.dossier_ferme`) et se lit dans la tour (famille
 *     `dossier_ferme_impaye`, qui nomme sa porte) ;
 *   - `plateforme.demande_regler_hors_ligne` inscrit le virement reçu, au montant exact, dans LE MÊME
 *     chemin que le paiement en ligne (mêmes effets : la période s'ouvre, UNE facture naît réglée) ;
 *   - `plateforme.demande_prolonger` accorde un délai exceptionnel, écrit, daté, signé, en ajout seul.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-demande-due-se-regle-hors-ligne-ou-se-prolonge.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool } from "./decor-d-avance.ts";
import {
  aBlanc,
  compter,
  dossierOuvert,
  enTour,
  jourDe,
  laFamille,
  passer,
  porte,
  refus,
  unePmeFermeePourImpaye,
  type PmeFermee,
} from "./decor-des-silences.ts";
import { facturesDuTitulaire } from "./decor-d-avance.ts";

const FAMILLE = "dossier_ferme_impaye";

const regler = (db: pg.PoolClient, f: PmeFermee, montant: string, le: string, ref: string) =>
  porte<{ facture_id: string }>(
    db,
    f.s.operateur,
    "select plateforme.demande_regler_hors_ligne($1, $2::numeric, $3::date, $4, $5) as r",
    [f.demande, montant, le, ref, "Virement reçu : le prestataire était en panne"],
  );

describe("une demande due qui ferme le dossier", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("la fermeture se dit à l'audit et se lit dans la tour, avec sa porte", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      assert.equal(await dossierOuvert(db, f.pme.tenant), false, "le délai est passé : fermé");

      await passer(db, await jourDe(db));
      const audit = await db.query(
        "select payload from audit.event_log where object_id = $1 and action = 'abonnement.dossier_ferme'",
        [f.demande],
      );
      assert.equal(audit.rowCount, 1, "la fermeture est écrite à l'audit");
      await passer(db, await jourDe(db, 1));
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'abonnement.dossier_ferme'",
          [f.demande],
        ),
        1,
        "une seule fois par demande",
      );

      const lignes = await laFamille(db, f.s.operateur, FAMILLE);
      assert.equal(lignes.length, 1, "la tour liste le dossier fermé");
      assert.equal(lignes[0]!.objet_id, f.demande);
      assert.equal(lignes[0]!.societe, f.pme.tenant);
      assert.equal(Number(lignes[0]!.montant), Number(f.ttc));
      assert.equal(lignes[0]!.cle_du_refus, "refus.abonnement.dossier_ferme_impaye");
      assert.equal(lignes[0]!.porte, "plateforme.demande_regler_hors_ligne");
    });
  });

  it("le règlement hors ligne passe par le chemin du paiement : période ouverte, UNE facture réglée", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const aujourdhui = await jourDe(db);
      const ref = "VIR-2026-0042";

      // Les refus, nommés, avant tout effet.
      const SQL = "select plateforme.demande_regler_hors_ligne($1, $2::numeric, $3::date, $4, $5)";
      const refuse = async (qui: string, valeurs: unknown[], attendu: RegExp) =>
        assert.match(
          (await enTour(db, qui, () => refus(db, SQL, valeurs)))?.message ?? "(accepté)",
          attendu,
        );
      const op = f.s.operateur;
      await refuse(
        f.pme.titulaire,
        [f.demande, f.ttc, aujourdhui, ref, "m"],
        /refus\.reserve\.plateforme/,
      );
      await refuse(
        op,
        [f.demande, "1.000", aujourdhui, ref, "m"],
        /refus\.virement\.montant_inexact/,
      );
      await refuse(op, [f.demande, f.ttc, "2099-01-01", ref, "m"], /refus\.virement\.date/);
      await refuse(op, [f.demande, f.ttc, aujourdhui, "  ", "m"], /refus\.virement\.reference/);
      await refuse(op, [f.demande, f.ttc, aujourdhui, ref, " "], /refus\.saisie\.incomplete/);
      assert.equal(await dossierOuvert(db, f.pme.tenant), false, "aucun refus n'a rien ouvert");

      const r = await regler(db, f, f.ttc, aujourdhui, ref);
      assert.ok(r.facture_id, "la facture est née");
      assert.equal(await dossierOuvert(db, f.pme.tenant), true, "le paiement rouvre le dossier");
      const factures = await facturesDuTitulaire(db, f.pme.licence);
      assert.equal(factures.length, 1, "UNE facture");
      const enc = await db.query<{ moyen: string; reference: string; montant: string; le: string }>(
        `select e.moyen, e.reference, e.montant::text, e.encaisse_le::text as le
           from facturation.encaissements e where e.facture_id = $1`,
        [factures[0]!.id],
      );
      assert.equal(enc.rowCount, 1, "un encaissement");
      assert.equal(enc.rows[0]!.moyen, "virement");
      assert.match(enc.rows[0]!.reference, new RegExp(ref));
      assert.equal(Number(enc.rows[0]!.montant), Number(f.ttc));
      assert.equal(enc.rows[0]!.le, aujourdhui, "daté du jour du virement");
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'paiement.constate_hors_ligne'",
          [f.paiement],
        ),
        1,
        "l'acte est audité, au nom de la personne",
      );
      assert.equal(
        (await laFamille(db, f.s.operateur, FAMILLE)).length,
        0,
        "la tour ne le liste plus",
      );

      // Rejouée, la porte ne fait rien de plus ; une référence ne se constate qu'une fois.
      await refuse(
        op,
        [f.demande, f.ttc, aujourdhui, ref, "m"],
        /refus\.reprise\.rien_a_reprendre/,
      );
      assert.equal(
        (await facturesDuTitulaire(db, f.pme.licence)).length,
        1,
        "toujours UNE facture",
      );
    });
  });

  it("une référence de virement déjà constatée se refuse", async () => {
    await aBlanc(async (db) => {
      const a = await unePmeFermeePourImpaye(db);
      const aujourdhui = await jourDe(db);
      await regler(db, a, a.ttc, aujourdhui, "VIR-UNIQUE");
      const b = await unePmeFermeePourImpaye(db);
      const refuse = await enTour(db, b.s.operateur, () =>
        refus(
          db,
          "select plateforme.demande_regler_hors_ligne($1, $2::numeric, $3::date, $4, $5)",
          [b.demande, b.ttc, aujourdhui, "VIR-UNIQUE", "m"],
        ),
      );
      assert.match(refuse?.message ?? "", /refus\.virement\.reference_deja_utilisee/);
    });
  });

  it("la prolongation est écrite, datée, signée ; elle rouvre le dossier jusqu'à son terme et refuse l'inutile", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const aujourdhui = await jourDe(db);
      const dans3 = await jourDe(db, 3);
      const SQL = "select plateforme.demande_prolonger($1, $2::date, $3)";
      const essayer = (qui: string, jusqu: string, motif: string) =>
        enTour(db, qui, () => refus(db, SQL, [f.demande, jusqu, motif]));

      assert.match(
        (await essayer(f.pme.titulaire, dans3, "m"))?.message ?? "",
        /refus\.reserve\.plateforme/,
      );
      assert.match(
        (await essayer(f.s.operateur, dans3, " "))?.message ?? "",
        /refus\.saisie\.incomplete/,
      );
      assert.match(
        (await essayer(f.s.operateur, await jourDe(db, -1), "m"))?.message ?? "",
        /refus\.demande\.prolongation_inutile/,
        "un terme passé n'accorde rien",
      );

      await porte(db, f.s.operateur, SQL + " as r", [
        f.demande,
        dans3,
        "Client en déplacement, virement annoncé",
      ]);
      assert.equal(await dossierOuvert(db, f.pme.tenant), true, "le dossier est rouvert");
      assert.equal(
        (await laFamille(db, f.s.operateur, FAMILLE)).length,
        0,
        "ouvert, il n'attend plus rien de la tour",
      );
      const ligne = await db.query<{ jusqu_au: string; motif: string; accorde_par: string }>(
        "select jusqu_au::text, motif, accorde_par from facturation.delais_prolonges where demande_id = $1",
        [f.demande],
      );
      assert.equal(ligne.rowCount, 1);
      assert.equal(ligne.rows[0]!.jusqu_au, dans3);
      assert.equal(ligne.rows[0]!.accorde_par, f.s.operateur, "signée");
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'abonnement.delai_prolonge'",
          [f.demande],
        ),
        1,
      );
      assert.match(
        (await refus(db, "update facturation.delais_prolonges set motif = 'x'"))?.message ?? "",
        /UPDATE interdit/,
        "ajout seul",
      );
      // Un terme qui n'allonge pas le délai en vigueur ne fait rien de plus.
      assert.match(
        (await essayer(f.s.operateur, aujourdhui, "m"))?.message ?? "",
        /refus\.demande\.prolongation_inutile/,
      );
    });
  });
});
