/**
 * Une demande due, non réglée dans son délai, ferme le dossier : la tour le dit, et lui donne une
 * porte de sortie hors paiement en ligne (lot S1a, audit des silences S08 ; règle R8).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Prestataire en panne, carte refusée : le dossier d'une PME se fermait à `ferme_le` et rien, côté
 * tour, ne permettait de prolonger le délai ; le seul geste était de rembourser. Maintenant :
 *   - la fermeture se dit (audit `abonnement.dossier_ferme`) et se lit dans la tour (famille
 *     `dossier_ferme_impaye`, qui nomme sa porte) ;
 *   - `plateforme.demande_prolonger` accorde un délai exceptionnel, écrit, daté, signé, en ajout seul.
 *
 * Une société ne paie jamais par virement (décision du 11 décembre 2026) : la tour n'inscrit aucun
 * règlement hors ligne pour elle, la porte `demande_regler_hors_ligne` n'existe plus.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-demande-due-ferme-le-dossier-et-se-prolonge.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, auJourDeLaPlateforme, passerEtPayer, pool, unePlace } from "./decor-d-avance.ts";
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
  regler,
  reglerLAbonnement,
  socle,
  unePme,
  unePmeFermeePourImpaye,
} from "./decor-des-silences.ts";

const FAMILLE = "dossier_ferme_impaye";

/** Le travailleur des avis de l'API, un passage. */
async function prevenir(db: pg.PoolClient): Promise<void> {
  await db.query("reset role");
  await db.query("set local role malica_api");
  await db.query("select notif.prevenir_les_abonnements()");
  await db.query("reset role");
}

/** Le nombre de jours payés d'avance à partir de `jour`. */
async function joursPayes(db: pg.PoolClient, licence: string, jour: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    "select (c.fin_effective - $2::date)::int as n from facturation.periode_effective($1, $2::date) c",
    [licence, jour],
  );
  const n = rows[0]?.n ?? 0;
  assert.ok(n > 20, "un mois est payé d'avance");
  return n;
}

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
      assert.equal(lignes[0]!.porte, "plateforme.demande_prolonger");
    });
  });

  it("aucun règlement hors ligne pour une société : la porte n'existe plus", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ ok: boolean }>(
        "select to_regprocedure('plateforme.demande_regler_hors_ligne(uuid,numeric,date,text,text)') is null as ok",
      );
      assert.equal(rows[0]!.ok, true);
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
        "Client en déplacement, paiement en ligne annoncé",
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

  it("la prolongation suit la dette : la demande que le passage du jour remplace garde son délai", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const terme = await jourDe(db, 30);
      await porte(db, f.s.operateur, "select plateforme.demande_prolonger($1, $2::date, $3) as r", [
        f.demande,
        terme,
        "Client en déplacement, paiement en ligne annoncé",
      ]);
      // Passé le délai de la tour (compté ici depuis la naissance de la licence, ce jour), le devis
      // porte le jour : chaque passage remplace la demande.
      for (const n of [15, 16]) await passer(db, await jourDe(db, n));
      await db.query("reset role");
      const { rows } = await db.query<{ demande_id: string; dernier_jour: string }>(
        `select demande_id, (ferme_le - 1)::text as dernier_jour
           from facturation.demande_due_ouverte($1)`,
        [f.pme.licence],
      );
      assert.equal(rows.length, 1);
      assert.notEqual(rows[0]!.demande_id, f.demande, "le passage du jour a remplacé la demande");
      assert.equal(rows[0]!.dernier_jour, terme, "le délai accordé tient jusqu'à son terme");
      assert.equal(await dossierOuvert(db, f.pme.tenant), true, "le dossier reste ouvert");
      // Une demande remplacée au même montant est la même dette : l'avis « à payer » ne se répète pas.
      assert.equal(
        await compter(
          db,
          `select count(*) as n from notif.envois
            where tenant_id = $1 and code = 'abonnement.a_payer' and canal = 'app'`,
          [f.pme.tenant],
        ),
        1,
        "un seul avis pour une même dette",
      );
    });
  });

  it("changer d'offre pendant le délai accordé ne le raccourcit pas", async () => {
    await aBlanc(async (db) => {
      const f = await unePmeFermeePourImpaye(db);
      const terme = await jourDe(db, 60);
      await porte(db, f.s.operateur, "select plateforme.demande_prolonger($1, $2::date, $3) as r", [
        f.demande,
        terme,
        "Client en déplacement, paiement en ligne annoncé",
      ]);
      const dernierJour = async () => {
        await db.query("reset role");
        const { rows } = await db.query<{ j: string }>(
          "select (ferme_le - 1)::text as j from facturation.demande_due_ouverte($1)",
          [f.pme.licence],
        );
        return rows[0]?.j;
      };
      // Le titulaire choisit une autre offre : ce qui était dû se retire, le passage le repose.
      await enTour(db, f.pme.titulaire, () =>
        db.query("select public.forfait_demander('premium', $1)", [f.pme.tenant]),
      );
      assert.equal(await dernierJour(), undefined, "le choix du titulaire a retiré la demande due");
      await passer(db, await jourDe(db, 1));
      assert.equal(await dernierJour(), terme, "le délai accordé tient jusqu'à son terme");
    });
  });

  it("des collaborateurs de plus ne ferment pas un dossier dont la période payée court encore", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLAbonnement(db, s);
      const ancre = await jourDe(db);
      const { rows: o } = await db.query<{ inclus: number }>(
        "select sieges_inclus as inclus from ref.offre_a('team', $1::date)",
        [ancre],
      );
      const pme = await unePme(db, ancre, "team", o[0]!.inclus);
      const temoin = await unePme(db, ancre, "team", o[0]!.inclus);
      await passerEtPayer(db, ancre);
      const jours = await joursPayes(db, pme.licence, ancre);

      const fermes: string[] = [];
      for (let n = 4; n < jours; n++) {
        const jour = await jourDe(db, n);
        await auJourDeLaPlateforme(db, jour, async () => {
          if (n === 4) for (let i = 0; i < 3; i++) await unePlace(db, pme.tenant);
          await passer(db, jour);
          assert.equal(await dossierOuvert(db, temoin.tenant), true, `[${jour}] témoin ouvert`);
          if (!(await dossierOuvert(db, pme.tenant))) fermes.push(jour);
        });
      }
      assert.deepEqual(fermes, [], "le dossier reste ouvert chaque jour déjà payé");
    });
  });

  it("un abonnement non renouvelé dit une fois qu'il est fermé, pas chaque jour", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLAbonnement(db, s);
      const ancre = await jourDe(db);
      const pme = await unePme(db, ancre, "solo");
      await passerEtPayer(db, ancre);
      const jours = await joursPayes(db, pme.licence, ancre);
      const avis = (code: string, canal: string) =>
        compter(
          db,
          `select count(*) as n from notif.envois
            where tenant_id = $1 and destinataire = $2 and code = $3 and canal = $4`,
          [pme.tenant, pme.titulaire, code, canal],
        );
      const premiere = await avis("abonnement.a_payer", "app");
      // De l'échéance, jamais payée, à dix jours après la fermeture (délai de la tour : 14 jours).
      for (let n = 0; n <= 24; n++) {
        const jour = await jourDe(db, jours + n);
        await auJourDeLaPlateforme(db, jour, async () => {
          await passer(db, jour);
          await prevenir(db);
        });
      }
      assert.equal(
        (await avis("abonnement.a_payer", "app")) - premiere,
        1,
        "« à payer » : une fois pour l'échéance",
      );
      assert.equal(await avis("abonnement.fermeture_proche", "app"), 1, "« ferme bientôt » : une");
      assert.equal(await avis("abonnement.ferme", "app"), 1, "« fermé » : une fois");
      assert.equal(await avis("abonnement.ferme", "email"), 1, "et un seul courriel");

      // Tant que rien n'est payé, l'avis attend ; payé, il se tait de lui-même.
      const attendent = async () => {
        await db.query("set constraints all immediate");
        await db.query("set constraints all deferred");
        return compter(
          db,
          `select count(*) as n from notif.envois e
            where e.tenant_id = $1 and e.canal = 'app' and e.destinataire = $2
              and e.code in ('abonnement.a_payer', 'abonnement.fermeture_proche', 'abonnement.ferme')
              and not exists (select 1 from notif.suites x where x.envoi_id = e.id)`,
          [pme.tenant, pme.titulaire],
        );
      };
      assert.equal(await attendent(), 3, "l'échéance impayée : ses trois avis attendent");
      const dernier = await jourDe(db, jours + 24);
      await auJourDeLaPlateforme(db, dernier, () => passerEtPayer(db, dernier));
      assert.equal(await attendent(), 0, "le dû réglé : plus aucun avis n'attend");
    });
  });
});
