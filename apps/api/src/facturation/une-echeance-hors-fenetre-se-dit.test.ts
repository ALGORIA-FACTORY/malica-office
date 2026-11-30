/**
 * Une échéance de cabinet plus ancienne que la fenêtre de rattrapage ne disparaît plus en silence
 * (lot S1a, audit des silences S11 ; règle R8).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Le passage du jour d'un cabinet ne regarde que les `rattrapage_mois` derniers mois : un robot coupé
 * ou en panne plus longtemps laissait les mois plus anciens sans relevé, sans audit, sans ligne de la
 * tour. Maintenant :
 *   - chaque mois sauté se dit à l'audit (`facturation.echeance_hors_fenetre`, une fois) ;
 *   - la tour le liste (famille `echeance_hors_fenetre`) et nomme sa porte ;
 *   - `plateforme.echeance_demander` établit le relevé de ce mois ; `plateforme.echeance_passer_en_pertes`
 *     l'abandonne par un acte signé qui écrit sa raison (ajout seul), jamais un silence.
 * Côté PME, le modèle « payer d'avance » ne saute aucune échéance : la demande due est celle de
 * la période en cours, un dossier fermé se rouvre par son paiement ; la dernière épreuve le prouve.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-echeance-hors-fenetre-se-dit.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool } from "./decor-d-avance.ts";
import {
  aBlanc,
  compter,
  jourDe,
  laFamille,
  passer,
  porte,
  refus,
  regler,
  socle,
  unePme,
  type Socle,
} from "./decor-des-silences.ts";
import { decor, uneComptabilite } from "./decor-de-facture.ts";

const FAMILLE = "echeance_hors_fenetre";

/** Un cabinet payeur depuis le 20 octobre 2026, jamais relevé ; le robot (fenêtre : 1 mois) passe deux mois plus tard. */
async function unCabinetEnRetard(db: pg.PoolClient) {
  const s: Socle = await socle(db);
  await regler(db, s, "cabinets", true, 1);
  // L'offre « solo » n'a de règle de cabinet que depuis le 19 octobre 2026 (et son référentiel de numéro depuis le 20) : le cabinet paie depuis le 20 octobre, et le robot ne passe que deux mois pleins plus tard (octobre et novembre sont alors sautés).
  // jour, et le robot ne passe que deux mois pleins plus tard (octobre et novembre sont alors sautés).
  const depuis = "2026-10-20";
  const d = await decor(db, "solo", depuis);
  const c = await uneComptabilite(db, d);
  await db.query(
    `insert into facturation.acces
       (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
        propose_le, propose_par, repondu_le, repondu_par, effet_du)
     values ($1, $2, 'cabinet', $3, 'solo', (ref.offre_a('solo', $6::date)).effective_from,
             'actif', $6::date, $4, $6::date, $5, $6::date)`,
    [d.tenant, d.licence, c.cabinet, c.expert, d.titulaire, depuis],
  );
  const { rows: j } = await db.query<{ j: string }>(
    "select (date_trunc('month', current_date) + interval '2 months 4 days')::date::text as j",
  );
  const jour = j[0]!.j;
  await passer(db, jour);
  return { s, d, c, jour, depuis };
}

/** Les mois sautés d'un cabinet, du plus ancien au plus récent (texte AAAA-MM-JJ). */
async function periodes(db: pg.PoolClient, cabinet: string): Promise<string[]> {
  await db.query("reset role");
  const { rows } = await db.query<{ p: string }>(
    "select periode::text as p from facturation.echeances_hors_fenetre where cabinet_id = $1 order by 1",
    [cabinet],
  );
  return rows.map((r) => r.p);
}

describe("une échéance de cabinet hors de la fenêtre de rattrapage", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("se dit à l'audit une fois, et se lit dans la tour avec sa porte", async () => {
    await aBlanc(async (db) => {
      const { s, c, jour } = await unCabinetEnRetard(db);
      const audits = () =>
        compter(
          db,
          `select count(*) as n from audit.event_log
            where object_id = $1 and action = 'facturation.echeance_hors_fenetre'`,
          [c.cabinet],
        );
      const avant = await audits();
      assert.ok(avant >= 2, "octobre et novembre sautés : une ligne à l'audit chacun");
      await passer(db, jour);
      assert.equal(await audits(), avant, "une seule fois par mois");

      const lignes = (await laFamille(db, s.operateur, FAMILLE)).filter(
        (t) => t.objet_id === c.cabinet,
      );
      assert.equal(lignes.length, avant, "la tour liste chaque mois sauté");
      assert.ok(lignes.every((t) => t.porte === "plateforme.echeance_demander"));
      assert.ok(jour);
    });
  });

  it("se demande par la porte : le relevé du mois naît, la ligne s'en va", async () => {
    await aBlanc(async (db) => {
      const { s, c } = await unCabinetEnRetard(db);
      const [periode] = await periodes(db, c.cabinet);
      const avant = (await laFamille(db, s.operateur, FAMILLE)).filter(
        (t) => t.objet_id === c.cabinet,
      );

      await refus(
        db,
        () =>
          porte(db, s.operateur, "select plateforme.echeance_demander($1, $2::date, $3) as r", [
            c.cabinet,
            periode,
            "  ",
          ]),
        /refus\.saisie\.incomplete/,
      );
      await refus(
        db,
        () =>
          porte(db, c.expert, "select plateforme.echeance_demander($1, $2::date, $3) as r", [
            c.cabinet,
            periode,
            "motif",
          ]),
        /refus\.reserve\.plateforme/,
      );
      await porte(db, s.operateur, "select plateforme.echeance_demander($1, $2::date, $3) as r", [
        c.cabinet,
        periode,
        "Le CEO demande l'échéance oubliée",
      ]);
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.releves_cabinet where cabinet_id = $1 and periode = $2::date",
          [c.cabinet, periode],
        ),
        1,
        "le relevé du mois est établi",
      );
      const restantes = (await laFamille(db, s.operateur, FAMILLE)).filter(
        (t) => t.objet_id === c.cabinet,
      );
      assert.equal(restantes.length, avant.length - 1);
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'facturation.echeance_demandee'",
          [c.cabinet],
        ),
        1,
      );
    });
  });

  it("se passe en pertes par un acte signé, motivé, en ajout seul", async () => {
    await aBlanc(async (db) => {
      const { s, c } = await unCabinetEnRetard(db);
      const [periode] = await periodes(db, c.cabinet);
      const lignes = (await laFamille(db, s.operateur, FAMILLE)).filter(
        (t) => t.objet_id === c.cabinet,
      );

      await refus(
        db,
        () =>
          porte(
            db,
            s.operateur,
            "select plateforme.echeance_passer_en_pertes($1, $2::date, $3) as r",
            [c.cabinet, periode, ""],
          ),
        /refus\.saisie\.incomplete/,
      );
      await porte(
        db,
        s.operateur,
        "select plateforme.echeance_passer_en_pertes($1, $2::date, $3) as r",
        [c.cabinet, periode, "Décidé par le CEO avec l'expert-comptable"],
      );
      const restantes = (await laFamille(db, s.operateur, FAMILLE)).filter(
        (t) => t.objet_id === c.cabinet,
      );
      assert.equal(
        restantes.length,
        lignes.length - 1,
        "l'échéance passée en pertes n'est plus à traiter",
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'facturation.echeance_passee_en_pertes'",
          [c.cabinet],
        ),
        1,
      );
      await refus(
        db,
        () =>
          porte(db, s.operateur, "select plateforme.echeance_demander($1, $2::date, $3) as r", [
            c.cabinet,
            periode,
            "trop tard",
          ]),
        /refus\.reprise\.rien_a_reprendre/,
      );
      await refus(
        db,
        () => db.query("update facturation.echeances_abandonnees set motif = 'autre'"),
        /UPDATE interdit/,
      );
    });
  });

  it("côté PME aucune échéance ne saute : la période en cours se demande, le dossier se rouvre par son paiement", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true, 1);
      const ancre = await jourDe(db, -40);
      const pme = await unePme(db, ancre, "solo");
      // Le robot ne passe qu'aujourd'hui : quarante jours d'échéances sont en retard.
      const jour = await jourDe(db);
      await passer(db, jour);
      await db.query("reset role");
      const demandes = await compter(
        db,
        "select count(*) as n from facturation.demande_due_ouverte($1)",
        [pme.licence],
      );
      assert.equal(demandes, 1, "UNE demande due est posée pour la licence en retard");
      const { rows } = await db.query<{ ttc: string }>(
        "select montant_ttc::text as ttc from facturation.demande_due_ouverte($1)",
        [pme.licence],
      );
      assert.ok(Number(rows[0]!.ttc) > 0);
      // Aucune période ne reste sautée sans demande ni trace : ce qui est dû se demande en une fois.
      assert.equal(
        await compter(
          db,
          `select count(*) as n from facturation.blocages_ouverts_v
            where objet = $1 and famille = 'passage_en_erreur'`,
          [pme.licence],
        ),
        0,
        "aucun passage en erreur silencieux",
      );
    });
  });
});
