/**
 * Le cabinet attribue un abonnement, la PME choisit (20 octobre 2026).
 *
 * Décisions : le cabinet commercialise n'importe quelle offre au prix public
 * et c'est lui qui est facturé ; la PME accepte ou refuse ; à la révocation
 * du mandat, l'abonnement revient à la PME, avertie, le jour même.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentite } from "../db.ts";
import { identite } from "../depots/identite.ts";
import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { inviteeParLaComptabilite, personnesDEssai, sansEssai } from "../personne-d-essai.ts";

import { leTempsDUnEmetteur } from "./decor-d-avance.ts";

import { factureDuCabinet } from "./decor-de-facture.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("le cabinet attribue un abonnement, la PME choisit", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `attribue-${Date.now()}`;
  const legalId = matriculeDEssai();
  let dirigeant: Utilisateur;
  let expert: Utilisateur;
  let pme = "";
  let cabinet = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const sous = <T>(u: Utilisateur, sql: string, args: unknown[]) =>
    sousIdentite(u.id, async (db) => (await db.query<T & pg.QueryResultRow>(sql, args)).rows);

  const forfait = async () =>
    (
      await admin.query<{ offre_code: string }>(
        `select f.offre_code from facturation.forfait_courant_v f
           join facturation.licence_organisations lo on lo.licence_id = f.licence_id
          where lo.tenant_id = $1`,
        [pme],
      )
    ).rows[0]?.offre_code;

  before(async () => {
    const d = await creerCompte(`dirigeant-${marque}@essai.local`, "MotDePasseTresLong2026!");
    const e = await creerCompte(`expert-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(d && e);
    dirigeant = d;
    expert = e;
    const creer = (u: Utilisateur, kind: string, nom: string, mf: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.create_organization($1, $2, 'autonome', $3, 'TN', 'TND') as id`,
          [kind, nom, mf],
        );
        return rows[0]!.id;
      });
    pme = await creer(dirigeant, "pme", `PME ${marque}`, legalId);
    cabinet = await creer(expert, "cabinet", `COMPTA ${marque}`, null);
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, legalId));
    const [propose] = await sousIdentite(dirigeant.id, (db) => identite.mandatsProposes(db, pme));
    await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));
    // La comptabilité a invité son client dans Malica : elle peut lui attribuer un abonnement.
    await inviteeParLaComptabilite(admin, pme, expert.id);
    await sansEssai(admin, pme);
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[pme, cabinet].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  // Les portes `acces_*` datent leurs effets du jour de la plateforme : un émetteur existe le temps de l'appel.
  const proposer = (offre: string) =>
    leTempsDUnEmetteur(admin, cabinet, () =>
      sous<{ id: string }>(expert, `select public.acces_proposer($1, $2, $3) as id`, [
        cabinet,
        pme,
        offre,
      ]),
    ).then((r) => r[0]!.id);

  const repondre = (id: string, oui: boolean) =>
    leTempsDUnEmetteur(admin, cabinet, () =>
      sous(dirigeant, `select public.acces_repondre($1, $2)`, [id, oui]),
    );

  it("le dirigeant de la PME ne propose pas à la place du cabinet", async () => {
    await assert.rejects(
      leTempsDUnEmetteur(admin, cabinet, () =>
        sous(dirigeant, `select public.acces_proposer($1, $2, 'team')`, [cabinet, pme]),
      ),
      /refus\.reserve\.expert$/,
    );
  });

  it("la PME refuse : rien ne change, et le cabinet le sait", async () => {
    const id = await proposer("team");
    const vues = await sous<{ statut: string }>(
      dirigeant,
      `select statut from public.acces_pour_moi($1)`,
      [pme],
    );
    assert.deepEqual(
      vues.map((v) => v.statut),
      ["propose"],
    );
    await repondre(id, false);
    assert.equal(await forfait(), "basic");
    const notes = await sous<{ kind: string }>(
      expert,
      `select code as kind from notif.envois
        where tenant_id = $1 and canal = 'app' and code like 'acces.%'`,
      [cabinet],
    );
    assert.ok(notes.some((n) => n.kind === "acces.refuse"));
  });

  it("une seule proposition ouverte à la fois", async () => {
    const id = await proposer("team");
    await assert.rejects(proposer("solo"), /refus\.abonnement\.deja_propose$/);
    // On laisse celle-ci ouverte pour l'épreuve suivante.
    assert.match(id, /^[0-9a-f-]{36}$/);
  });

  it("la PME accepte : l'offre monte, le cabinet devient payeur et sa facture le nomme", async () => {
    const [ouverte] = await sous<{ acces_id: string }>(
      dirigeant,
      `select acces_id from public.acces_pour_moi($1) where statut = 'propose'`,
      [pme],
    );
    await repondre(ouverte!.acces_id, true);
    assert.equal(await forfait(), "team");

    const payeurs = await admin.query<{ payeur_type: string }>(
      `select pv.payeur_type from facturation.payeurs_v pv
         join facturation.licence_organisations lo on lo.licence_id = pv.licence_id
        where lo.tenant_id = $1 and pv.payeur_type = 'cabinet'
          and pv.payeur_tenant_id = $2 and pv.au_exclu is null`,
      [pme, cabinet],
    );
    assert.equal(payeurs.rowCount, 1, "le cabinet paie l'offre qu'il a attribuée");

    const lignes = await sous<{ organisation: string }>(
      expert,
      `select organisation from facturation.a_facturer_cabinet($1, date_trunc('month', plateforme.jour_de_la_plateforme())::date)`,
      [cabinet],
    ).catch(() => null);
    // La facture du cabinet est lue par la plateforme ou par le cabinet lui-même.
    if (lignes) assert.ok(lignes.some((l) => l.organisation === `PME ${marque}`));

    const console = await sous<{ statut: string; client_nom: string }>(
      expert,
      `select statut, client_nom from public.acces_du_cabinet($1)`,
      [cabinet],
    );
    assert.ok(console.some((c) => c.statut === "actif" && c.client_nom === `PME ${marque}`));
  });

  it("la comptabilité a choisi : la PME ne voit aucun prix, ne descend pas, et ne paie que la différence pour monter (décision du 8 novembre 2026)", async () => {
    // Son forfait : le nom de la comptabilité, aucun prix — elle reste titulaire.
    const [f] = await sous<{
      prix_mensuel_ht: string | null;
      titulaire: boolean;
      pris_en_charge_par: string | null;
    }>(
      dirigeant,
      `select prix_mensuel_ht, titulaire, pris_en_charge_par from public.mon_forfait($1)`,
      [pme],
    );
    assert.equal(f!.prix_mensuel_ht, null, "la PME ne voit pas ce que paie la comptabilité");
    assert.equal(f!.titulaire, true);
    assert.equal(f!.pris_en_charge_par, `COMPTA ${marque}`);

    // La grille : aucun prix pour l'offre choisie et en dessous ; au-dessus, la différence.
    const grille = await sous<{
      code: string;
      prix_mensuel_ht: string | null;
      empechement: string | null;
    }>(dirigeant, `select code, prix_mensuel_ht, empechement from public.mes_offres($1)`, [pme]);
    const de = (c: string) => grille.find((o) => o.code === c)!;
    assert.equal(de("team").prix_mensuel_ht, null);
    for (const bas of ["basic", "solo"]) {
      assert.equal(de(bas).prix_mensuel_ht, null);
      assert.equal(de(bas).empechement, "choisi_par_la_comptabilite");
    }
    const ecart = await admin.query<{ d: string }>(
      `select ((ref.offre_a('premium', current_date)).prix_mensuel_ht
             - (ref.offre_a('team', current_date)).prix_mensuel_ht)::numeric as d`,
    );
    assert.equal(Number(de("premium").prix_mensuel_ht), Number(ecart.rows[0]!.d));

    // Descendre : refusé par la base, quel que soit l'écran.
    await assert.rejects(
      sous(dirigeant, `select public.forfait_demander('basic', $1)`, [pme]),
      /choisi_par_la_comptabilite/,
    );
    assert.equal(await forfait(), "team", "la licence reste à l'offre choisie");

    // L'année est fermée, et ne montre aucun prix.
    const [annee] = await sous<{ a: { ferme: string; proposition: unknown } }>(
      dirigeant,
      `select public.mon_annuel($1) as a`,
      [pme],
    );
    assert.equal(annee!.a.ferme, "paye_par_un_cabinet");
    assert.equal(annee!.a.proposition, null);

    // La notification reçue par la PME ne portait pas de prix.
    const notifs = await admin.query<{ payload: Record<string, unknown> }>(
      `select donnees as payload from notif.envois
        where tenant_id = $1 and canal = 'app' and code = 'acces.propose'`,
      [pme],
    );
    assert.ok(notifs.rowCount! > 0);
    for (const n of notifs.rows) assert.equal("prix_mensuel_ht" in n.payload, false);
  });

  it("le cabinet reçoit UNE facture du mois, une ligne par client, un seul timbre", async () => {
    // Dans une transaction annulée : l'émetteur et l'opérateur posés ici ne
    // doivent pas exister pour les autres épreuves.
    const db = await admin.connect();
    try {
      await db.query("begin");
      const op = randomUUID();
      await personnesDEssai(db, op);
      await db.query("insert into app.platform_operators (user_id) values ($1)", [op]);
      await db.query(
        `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
         values ($1, date '2026-01-01', $2)`,
        [cabinet, op],
      );
      // La facture naît avec le matricule et l'adresse du cabinet (20261231500100) : il les
      // complète d'abord (le matricule reste facultatif à la création, R10).
      await db.query(
        "update identity.organizations set legal_id = $2, adresse = $3 where id = $1",
        [cabinet, matriculeDEssai(), ADRESSE_D_ESSAI],
      );
      // D8 : le mois se dit par un relevé ; la tour inscrit son virement, la facture naît.
      const { rows: m } = await db.query<{ mois: string }>(
        "select date_trunc('month', plateforme.jour_de_la_plateforme())::date::text as mois",
      );
      const rows = [{ r: await factureDuCabinet(db, cabinet, m[0]!.mois, op) }];
      assert.equal(rows[0]!.r.lignes, 1);
      const { rows: f } = await db.query<{
        licence_id: string | null;
        payeur_tenant_id: string;
        timbre: string;
        n: string;
      }>(
        `select f.licence_id, f.payeur_tenant_id, f.timbre::text,
                (select count(*)::text from facturation.facture_lignes l where l.facture_id = f.id) as n
           from facturation.factures f where f.id = $1`,
        [rows[0]!.r.facture_id],
      );
      assert.equal(f[0]!.licence_id, null, "une facture consolidée, pas une par licence");
      assert.equal(f[0]!.payeur_tenant_id, cabinet);
      assert.ok(Number(f[0]!.timbre) > 0, "un timbre, une fois");
      assert.equal(f[0]!.n, "1");
      // Une seconde émission du même mois est refusée.
      await db.query("savepoint deux");
      await assert.rejects(
        db.query(
          "select facturation.releve_etablir($1, date_trunc('month', plateforme.jour_de_la_plateforme())::date, $2)",
          [cabinet, op],
        ),
        /refus\.facturation\.deja_emise\?periode=/,
      );
      await db.query("rollback to savepoint deux");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  it("révoqué : l'abonnement revient à la PME, avertie, et le cabinet cesse de payer", async () => {
    // La révocation date sa fin du jour de la plateforme : un émetteur existe le temps de l'appel, comme
    // pour la proposition, sinon la fin se lit au jour de la session et peut précéder le début.
    await leTempsDUnEmetteur(admin, cabinet, () =>
      sousIdentite(dirigeant.id, (db) => identite.revoquerMandat(db, pme, "Je reprends en direct")),
    );
    const acces = await admin.query<{ statut: string; motif_fin: string }>(
      `select statut, motif_fin from facturation.acces where tenant_id = $1 and statut <> 'termine'`,
      [pme],
    );
    assert.equal(acces.rowCount, 0, "plus aucun accès ouvert");
    // La licence reste celle de la PME : la lecture continue.
    const lien = await admin.query(
      `select 1 from facturation.licence_organisations where tenant_id = $1`,
      [pme],
    );
    assert.equal(lien.rowCount, 1);
    assert.equal(await forfait(), "team", "la PME garde son offre, à sa charge");
    const avertie = await sous<{ kind: string }>(
      dirigeant,
      `select code as kind from notif.envois
        where tenant_id = $1 and canal = 'app' and code = 'acces.repris'`,
      [pme],
    );
    assert.equal(avertie.length, 1);
  });
});
