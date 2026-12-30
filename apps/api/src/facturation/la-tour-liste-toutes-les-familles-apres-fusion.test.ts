/**
 * Après la fusion des lots P1b, S1, S1a et S1b, la liste « à traiter » de la tour porte TOUTES les familles
 * (R8 : aucun silence). Trois lots redéfinissent `plateforme.a_traiter` (et deux la complètent par remplacement
 * de texte) : une famille perdue à l'ordre des migrations ne se verrait nulle part, d'où cette épreuve de
 * l'ENSEMBLE, lue dans le catalogue de la base migrée à neuf :
 *   - `a_traiter` rend elle-même les familles de S0/P1/P1b/S1 (paiements à régulariser, blocages « demande
 *     non posée » et « passage en erreur », liens non constatés, relevés non réglés, descentes refusées,
 *     courriels en échec, licences sans tarif, soldes créditeurs), la suite de S1a et les familles de S1b ;
 *   - sa branche des blocages ne rend QUE les deux familles de S1 (les autres ont leur fonction et leur
 *     porte : sans ce filtre, une licence sans société, un dossier fermé… seraient listés deux fois) ;
 *   - `a_traiter_suite` réunit les huit fonctions de S1a et celle de la société sans licence, chacune avec sa famille ;
 *   - `a_traiter_s1b` rend les cinq familles de S1b ;
 *   - le compteur du menu (`a_traiter_resume`) lit la même liste.
 * Les comportements de chaque famille sont éprouvés par les épreuves de leur lot ; celle-ci prouve qu'aucune
 * n'a quitté la liste.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-tour-liste-toutes-les-familles-apres-fusion.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, aBlanc, pool } from "./decor-d-avance.ts";
import { decor, enPersonne } from "./decor-de-facture.ts";

const definition = async (db: Parameters<Parameters<typeof aBlanc>[0]>[0], fonction: string) =>
  (await db.query<{ d: string }>("select pg_get_functiondef($1::regprocedure) as d", [fonction]))
    .rows[0]!.d;

/** Les familles que `a_traiter` rend elle-même. */
const FAMILLES_DE_A_TRAITER = [
  "paiement_a_regulariser",
  "lien_non_constate",
  "releve_non_regle",
  "descente_refusee",
  "courriel_en_echec",
  "licence_sans_tarif",
  "solde_crediteur",
];

/** Les familles des blocages que `a_traiter` garde pour elle (S1). */
const BLOCAGES_DE_S1 = ["demande_non_posee", "passage_en_erreur"];

/** S1a : une fonction par famille, réunies par `a_traiter_suite`. */
const SUITE_DE_S1A: Record<string, string[]> = {
  "plateforme.a_traiter_du_dossier_ferme()": ["dossier_ferme_impaye"],
  "plateforme.a_traiter_du_releve_partiel()": ["releve_partiel"],
  "plateforme.a_traiter_de_la_licence_sans_societe()": ["licence_sans_societe"],
  "plateforme.a_traiter_de_la_licence_sans_titulaire()": ["licence_sans_titulaire"],
  "plateforme.a_traiter_de_l_echeance_hors_fenetre()": ["echeance_hors_fenetre"],
  "plateforme.a_traiter_du_perimetre_coupe()": ["perimetre_coupe_"],
  "plateforme.a_traiter_du_courriel_transactionnel()": ["courriel_transactionnel_abandonne"],
  "plateforme.a_traiter_de_la_notification_inconnue()": ["notification_inconnue"],
  // Décision du CEO du 30/11/2026 (S23) : une société sans licence est bloquée et listée.
  "plateforme.a_traiter_de_la_societe_sans_licence()": ["societe_sans_licence"],
  // Une base neuve (11 décembre 2026) : ce que la tour doit encore régler.
  "plateforme.a_traiter_des_reglages_manquants()": ["reglage_manquant_"],
  // Un cabinet a atteint un plafond de vérification de matricules : la tour le regarde.
  "plateforme.a_traiter_des_verifications()": ["verification_depassee"],
};

/** S1b : cinq familles, rendues par `a_traiter_s1b`. */
const FAMILLES_DE_S1B = [
  "notification_sans_destinataire",
  "echeance_sans_fuseau",
  "courriel_bloque",
  "recharge_automatique_inoperante",
  "notification_paiement_rejetee",
];

describe("la tour liste toutes les familles après la fusion des lots", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("`a_traiter` rend ses familles, filtre ses blocages, appelle la suite de S1a et les familles de S1b", async () => {
    await aBlanc(async (db) => {
      const d = await definition(db, "plateforme.a_traiter()");
      for (const f of FAMILLES_DE_A_TRAITER) {
        assert.ok(d.includes(`'${f}'`), `a_traiter ne rend plus la famille ${f}`);
      }
      assert.ok(d.includes("plateforme.a_traiter_suite()"), "la suite de S1a n'est plus appelée");
      assert.ok(
        d.includes("plateforme.a_traiter_s1b()"),
        "les familles de S1b ne sont plus appelées",
      );
      const filtre = /where b\.famille in \(([^)]*)\)/.exec(d);
      assert.ok(filtre, "la branche des blocages n'est plus restreinte à ses deux familles");
      assert.deepEqual(
        filtre[1]!.split(",").map((x) => x.trim().replaceAll("'", "")),
        BLOCAGES_DE_S1,
      );
      // Les portes des deux familles de blocages et des descentes/courriels reprises de S1b.
      for (const porte of [
        "plateforme.demande_reposer",
        "plateforme.facturation_rejouer",
        "plateforme.notification_reposter",
        "plateforme.descente_reprogrammer",
        "plateforme.solde_rembourser",
        "plateforme.paiement_constater",
        "plateforme.virement_constater",
      ]) {
        assert.ok(d.includes(porte), `la porte ${porte} a disparu de a_traiter`);
      }
    });
  });

  it("`a_traiter_suite` réunit les huit fonctions de S1a, chacune avec sa famille", async () => {
    await aBlanc(async (db) => {
      const suite = await definition(db, "plateforme.a_traiter_suite()");
      for (const [fonction, familles] of Object.entries(SUITE_DE_S1A)) {
        assert.ok(
          suite.includes(fonction.replace(/\(\)$/, "")),
          `a_traiter_suite n'appelle plus ${fonction}`,
        );
        const d = await definition(db, fonction);
        for (const f of familles) {
          assert.ok(d.includes(f), `${fonction} ne rend plus la famille ${f}`);
        }
      }
    });
  });

  it("`a_traiter_s1b` rend les cinq familles de S1b, et le compteur du menu lit la même liste", async () => {
    await aBlanc(async (db) => {
      const d = await definition(db, "plateforme.a_traiter_s1b()");
      for (const f of FAMILLES_DE_S1B) {
        assert.ok(d.includes(`'${f}'`), `a_traiter_s1b ne rend plus la famille ${f}`);
      }
      const resume = await definition(db, "plateforme.a_traiter_resume()");
      assert.ok(resume.includes("plateforme.a_traiter()"), "le compteur ne lit plus la liste");
    });
  });

  it("la liste s'exécute en entier pour un opérateur (toutes ses branches), et se refuse à tout autre", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const lignes = await enPersonne(db, d.operateur, async () => {
        const { rows } = await db.query<{ famille: string }>(
          "select famille from plateforme.a_traiter()",
        );
        const { rows: r } = await db.query<{ r: { n: number } }>(
          "select plateforme.a_traiter_resume() as r",
        );
        assert.equal(r[0]!.r.n, rows.length, "le compteur du menu compte la même liste");
        return rows;
      });
      assert.ok(Array.isArray(lignes));
      await assert.rejects(
        () =>
          enPersonne(db, d.titulaire, () =>
            db.query("select count(*) from plateforme.a_traiter()"),
          ),
        /refus\.reserve\.plateforme/,
      );
    });
  });
});
