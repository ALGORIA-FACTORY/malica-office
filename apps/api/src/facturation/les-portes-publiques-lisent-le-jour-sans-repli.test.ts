/**
 * Les portes publiques ne devinent ni l'existence d'un émetteur ni le jour d'un fait de facturation (S1, T14).
 *
 * `plateforme.jour_de_la_plateforme()` retombait sur `current_date` (le jour de la session) quand aucun
 * émetteur n'est en vigueur. Désormais :
 *   - `facturation.emetteur_en_vigueur()` répond sans jour ; `facturation.jour_de_la_plateforme_ou_null()` rend
 *     le jour de la plateforme, ou `null` : jamais le jour de la session ;
 *   - sans émetteur, `forfait_demander` refuse `refus.forfait.paiement_indisponible`, `mon_annuel` dit l'état
 *     fermé `paiement_indisponible`, `annuel_souscrire` le refuse (`refus.annuel.ferme`) ;
 *   - le lecteur tolérant (jour de session) ne sert plus qu'à des lectures sans fait de facturation : une
 *     facture, une période, une demande, un devis ne peuvent pas naître sans émetteur (preuve ci-dessous), donc
 *     aucun fait de facturation ne peut porter un jour de session. Le catalogue garde la liste des fonctions
 *     qui le lisent encore : en ajouter une est un choix qui se voit.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/les-portes-publiques-lisent-le-jour-sans-repli.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, aBlanc, pool } from "./decor-d-avance.ts";
import { compter } from "./decor-des-silences.ts";
import { decor, enPersonne, ouvrirLePerimetrePme } from "./decor-de-facture.ts";

/** L'émetteur disparaît (la désignation est retirée) : aucun jour de plateforme n'existe plus. */
async function sansEmetteur(db: pg.PoolClient) {
  await db.query("set local session_replication_role = replica");
  await db.query("delete from facturation.emetteurs");
  await db.query("set local session_replication_role = origin");
}

describe("les portes publiques lisent le jour sans repli", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("sans émetteur, chaque porte se refuse par sa clé nommée, et ne date rien du jour de la session", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await ouvrirLePerimetrePme(db, d);
      await sansEmetteur(db);
      await assert.rejects(
        () =>
          enPersonne(db, d.titulaire, () =>
            db.query("select public.forfait_demander('team', $1)", [d.tenant]),
          ),
        /refus\.forfait\.paiement_indisponible/,
      );
      const { rows } = await db.query<{ r: { annuel_ouvert: boolean } }>(
        "select public.abonnement_reglage() as r",
      );
      if (rows[0]!.r.annuel_ouvert) {
        const etat = await enPersonne(db, d.titulaire, async () => {
          const { rows: e } = await db.query<{ r: { ferme: string | null; en_cours: unknown } }>(
            "select public.mon_annuel($1) as r",
            [d.tenant],
          );
          return e[0]!.r;
        });
        assert.equal(etat.ferme, "paiement_indisponible", "l'état fermé se dit, nommé");
        assert.equal(etat.en_cours, null);
        await assert.rejects(
          () =>
            enPersonne(db, d.titulaire, () =>
              db.query("select public.annuel_souscrire($1)", [d.tenant]),
            ),
          /refus\.annuel\.ferme.*paiement_indisponible|paiement_indisponible.*refus\.annuel\.ferme/s,
        );
      }
      // Aucun fait de facturation ne naît sans émetteur : ni devis, ni période due, ni demande à payer. Ce qui
      // peut encore lire le jour de la session ne date donc aucune facture.
      for (const [sql, valeurs] of [
        [
          "select facturation.devis_de_periode($1, 'montee', current_date, $2::jsonb)",
          [d.licence, JSON.stringify({ offre: "team" })],
        ],
        ["select facturation.du_a_payer($1, current_date, $2)", [d.licence, d.operateur]],
      ] as Array<[string, unknown[]]>) {
        await db.query("savepoint essai");
        await assert.rejects(() => db.query(sql, valeurs), /refus\./, sql);
        await db.query("rollback to savepoint essai");
      }
      assert.equal(
        await compter(db, "select count(*) as n from facturation.factures where licence_id = $1", [
          d.licence,
        ]),
        0,
        "aucune facture",
      );
    });
  });

  it("avec un émetteur, le jour lu est celui de la plateforme ; sans émetteur, `null`, jamais le jour de la session", async () => {
    await aBlanc(async (db) => {
      await decor(db, "solo");
      const lire = async () =>
        (
          await db.query<{ strict: string | null; ou_null: string | null; emetteur: boolean }>(
            `select facturation.jour_de_la_plateforme()::text as strict,
                    facturation.jour_de_la_plateforme_ou_null()::text as ou_null,
                    facturation.emetteur_en_vigueur() as emetteur`,
          )
        ).rows[0]!;
      const { rows } = await db.query<{ jour: string }>(
        "select (now() at time zone plateforme.fuseau_de_la_plateforme())::date::text as jour",
      );
      const avec = await lire();
      assert.equal(avec.emetteur, true);
      assert.equal(avec.strict, rows[0]!.jour);
      assert.equal(avec.ou_null, rows[0]!.jour);

      await sansEmetteur(db);
      assert.equal(
        (await db.query("select facturation.emetteur_en_vigueur() as e")).rows[0]!.e,
        false,
      );
      assert.equal(
        (await db.query("select facturation.jour_de_la_plateforme_ou_null() as j")).rows[0]!.j,
        null,
      );
      await db.query("savepoint essai");
      await assert.rejects(
        () => db.query("select facturation.jour_de_la_plateforme()"),
        /refus\.referentiel\.manquant/,
      );
    });
  });

  it("les seuls lecteurs tolérants sont listés, et aucun ne fait de fait de facturation", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ fonction: string }>(
        `select p.oid::regprocedure::text as fonction
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema', 'extensions')
            and p.prosrc ~ 'plateforme\\.jour_de_la_plateforme'
          order by p.oid::regprocedure::text collate "C"`,
      );
      // Chacune lit le jour de la plateforme sans repli propre : des lectures et des gestes qui doivent aussi
      // marcher avant la désignation d'un émetteur (création d'une société, état d'une échéance, calendrier,
      // pack d'honoraires, ce qui manque à un brouillon d'honoraires, référentiels datés des notifications, échéance déclarée faite par le dépôt de
      // son document, mois où la comptabilité prend la TVA d'une pièce, vérifications de matricules du jour, questions à Malica du mois). Un fait de facturation (facture, relevé,
      // virement, note d'honoraires, avoir) lit le lecteur STRICT : ceux-là ne figurent pas ici. En ajouter une
      // est un choix qui se voit.
      assert.deepEqual(
        rows.map((r) => r.fonction),
        [
          "app.compter_les_matricules(uuid,text[],uuid)",
          "app.depot_recu(uuid)",
          "app.honoraires_manques(uuid)",
          "app.honoraires_taux_du_pack(uuid,text)",
          "app.honoraires_totaux(uuid)",
          "app.licence_active(uuid)",
          "create_organization(text,text,app.validation_mode_t,text,text,text,boolean)",
          "echeance_marquer(uuid,boolean)",
          "echeances_deriver(uuid,date)",
          "facturation.descente_possible(uuid,text)",
          "facturation.dirigeant_arrive(uuid)",
          "facturation.dossiers_fermes_dire()",
          "facturation.entete_de_facture(uuid)",
          "facturation.ferme_par_une_dette_remplacee(uuid)",
          "facturation.invitee_pendant_un_package(uuid,uuid,uuid)",
          "facturation.le_statut_inscrit_le_service()",
          "facturation.licence_a_un_retard(uuid)",
          "facturation.numero_de_facture(date)",
          "facturation.questions_de_l_offre(uuid)",
          "facturation.recharge_automatique_inoperante(uuid)",
          "facturation.recharge_automatique_possible(uuid)",
          "facturation.recharge_inscrire(uuid,text,text,uuid)",
          "facturation.solde_des_questions(uuid,uuid)",
          "facturation.sources_de_questions(uuid,uuid)",
          "facturation.une_prise_en_charge_clot_l_essai()",
          "forfait_changer(text,uuid,date)",
          "forfait_demander(text,uuid)",
          "honoraires_mandat_clore(uuid)",
          "honoraires_mandat_definir(uuid,uuid,text,text,integer,numeric,numeric,integer,text[])",
          "honoraires_mandat_type_appliquer(uuid,uuid[],numeric)",
          "honoraires_prochaine_facturation(text,integer,date,date)",
          "honoraires_synthese_lire(uuid,text)",
          "lecture_consommer(uuid)",
          "licence_organisations_de(uuid)",
          "mandat_revoquer(uuid,text)",
          "mon_echeance(uuid)",
          "mon_essai(uuid)",
          "mon_report(uuid)",
          "montee_devis(text,uuid,date)",
          "notif.echeances_qui_approchent()",
          "notif.fenetre_de(text)",
          "notif.preavis_exige(text)",
          "notif.prevenir_les_abonnements()",
          "notif.propositions_traiter()",
          "offres_du_cabinet()",
          "paiement_inscrire(uuid,text,uuid,bigint,text,date,uuid,text,uuid)",
          "plateforme.a_traiter_des_reglages_manquants()",
          "plateforme.a_traiter_du_dossier_ferme()",
          "plateforme.a_traiter_du_perimetre_coupe()",
          "plateforme.abonnements_couverts()",
          "plateforme.accorder_lectures(uuid,integer,text,date,date)",
          "plateforme.banque_en_vigueur()",
          "plateforme.catalogue_lire(text,text,text,integer,integer)",
          "plateforme.cgv_en_vigueur(date)",
          "plateforme.cgv_regler(date,text,date,text)",
          "plateforme.demande_prolonger(uuid,date,text)",
          "plateforme.emetteur_designer(uuid,date,text)",
          "plateforme.emetteur_en_vigueur()",
          "plateforme.facturation_prerequis_manquants()",
          "plateforme.factures_regler(jsonb,date,text)",
          "plateforme.gabarits_lire()",
          "plateforme.organisation_de_la_plateforme()",
          "plateforme.questions_de_la_tour()",
          "plateforme_organisation_archiver(uuid,text)",
          "prix_ttc(numeric,date)",
          "question_reserver(uuid)",
          "questions_etat(uuid)",
          "questions_lot_acheter(integer,uuid)",
          "recharge_acheter(text,uuid)",
          "recharge_automatique_regler(boolean,text,numeric,uuid)",
          "tva_de_la_piece(uuid)",
          "tva_declarer(uuid,jsonb,jsonb,uuid[])",
          "tva_prendre(uuid,text)",
          "verifications_restantes(uuid)",
        ],
      );
    });
  });
});
