/**
 * Les moyens de paiement en ligne vivent en table (22 octobre 2026).
 *
 * « Sans hardcoding, sans doublons, sans résidus, et tout dans les tables. »
 * Les prestataires, les moyens (Visa, Mastercard, D17), ce que chacun accepte,
 * la devise et son exposant sont des LIGNES ; le code ne garde que les
 * adaptateurs. Ces épreuves tiennent le référentiel, la page de choix et
 * l'inscription d'un lien pour un moyen. Tout se passe dans une transaction
 * annulée.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { after, describe, it } from "node:test";

import pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { tour } from "../depots/tour.ts";
import { ADAPTATEURS } from "../paiement/prestataires.ts";
import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { BANQUE_D_ESSAI, constaterLArgent, uneMonteeAPayer } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;
const PUBLIC = new URL("../../../web/public", import.meta.url);

async function sous<T>(db: pg.PoolClient, qui: string, corps: () => Promise<T>): Promise<T> {
  await db.query("savepoint sous_role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
  try {
    const r = await corps();
    await db.query("reset role");
    await db.query("release savepoint sous_role");
    return r;
  } catch (erreur) {
    await db.query("rollback to savepoint sous_role");
    await db.query("reset role");
    throw erreur;
  }
}

async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

/** Une PME sur Solo qui monte sur Team : un paiement à régler. */
async function unPaiement(db: pg.PoolClient) {
  const principal = randomUUID();
  const operateur = randomUUID();
  await personnesDEssai(db, operateur);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  const o = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
     values ('pme', 'Moyens d''essai', 'TN', 'TND', $1, $2) returning id`,
    [matriculeDEssai(), ADRESSE_D_ESSAI],
  );
  const tenant = o.rows[0]!.id;
  await personnesDEssai(db, principal);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, principal],
  );
  await personnesDEssai(db, principal);
  await db.query("insert into identity.profiles (user_id, display_name) values ($1, 'Essai')", [
    principal,
  ]);
  const l = await db.query<{ id: string }>(
    `insert into facturation.licences (titulaire, offre_code, offre_depuis)
     values ($1, 'solo', current_date) returning id`,
    [principal],
  );
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [l.rows[0]!.id, tenant],
  );
  const e = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
     values ('pme', 'Émetteur d''essai', 'TN', 'TND', $1, $2) returning id`,
    [matriculeDEssai(), ADRESSE_D_ESSAI],
  );
  await db.query(
    `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
     values ($1, date '2026-01-01', $2)`,
    [e.rows[0]!.id, operateur],
  );
  // Une montée se paie avant de s'ouvrir : la tour ouvre le périmètre, le titulaire demande Team.
  const p = await uneMonteeAPayer(db, { operateur, titulaire: principal, tenant }, "team");
  return { principal, operateur, licence: l.rows[0]!.id, paiement: p.paiement_id };
}

const lien = (db: pg.PoolClient, paiement: string, prestataire: string, moyen: string | null) =>
  db.query(
    `with cgv as (select public.paiement_cgv_accepter($1, (plateforme.cgv_en_vigueur()).id)) select public.paiement_inscrire($1, 'lien_cree', $2, 'REF-1', 'https://test.clictopay.com/pay/REF-1', '{}', $3) from cgv`,
    [paiement, prestataire, moyen],
  );

describe("les moyens de paiement vivent en table", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le référentiel : Visa et Mastercard actifs, D17 inscrit mais inactif, tout traduit, tout illustré", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ code: string; actif: boolean; logo: string }>(
        "select code, actif, logo from facturation.moyens_paiement_v order by rang",
      );
      assert.deepEqual(
        rows.map((m) => [m.code, m.actif]),
        [
          ["visa", true],
          ["mastercard", true],
          ["d17", false],
        ],
      );
      for (const m of rows) {
        assert.ok(existsSync(new URL(`.${m.logo}`, `${PUBLIC}/`)), `logo servi : ${m.logo}`);
      }
      const p = await db.query<{ logo: string }>(
        "select logo from facturation.prestataires_paiement where logo is not null",
      );
      for (const x of p.rows) assert.ok(existsSync(new URL(`.${x.logo}`, `${PUBLIC}/`)), x.logo);

      const manquants = await db.query(
        `select ns, key, locale from (
           select 'moyen_en_ligne' as ns, code as key from facturation.moyens_paiement
           union all
           select 'prestataire_paiement', code from facturation.prestataires_paiement) c
         cross join (values ('fr'), ('en'), ('ar')) l(locale)
         where not exists (select 1 from ref.labels r
                            where r.ns = c.ns and r.key = c.key and r.locale = l.locale)`,
      );
      assert.deepEqual(manquants.rows, [], "chaque nom existe en fr, en, ar");
    });
  });

  it("chaque adaptateur de la table a son code, et rien d'autre n'en a", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ adaptateur: string }>(
        "select distinct adaptateur from facturation.prestataires_paiement where adaptateur is not null",
      );
      assert.deepEqual(rows.map((r) => r.adaptateur).sort(), Object.keys(ADAPTATEURS).sort());
    });
  });

  it("un prestataire ne traite que les devises que la table lui donne : Flouci, le dinar seul", async () => {
    await aBlanc(async (db) => {
      const admis = (prestataire: string, devise: string) =>
        sous(db, randomUUID(), () =>
          db.query("select public.paiement_moyen_admis('visa', $1, $2) as d", [
            prestataire,
            devise,
          ]),
        );
      const { rows } = await admis("flouci", "TND");
      assert.ok(rows[0]?.d, "le dinar passe chez Flouci");
      await assert.rejects(admis("flouci", "XOF"), /paiement\.moyen_indisponible/);
      // Les prestataires d'avant gardent toutes les devises du référentiel.
      await admis("clictopay", "XOF");
    });
  });

  it("un lien se crée pour un moyen actif que le prestataire accepte, et l'événement le garde", async () => {
    await aBlanc(async (db) => {
      const d = await unPaiement(db);
      await assert.rejects(
        sous(db, d.principal, () => lien(db, d.paiement, "clictopay", "d17")),
        /paiement\.moyen_indisponible/,
        "D17 est inactif",
      );
      await assert.rejects(
        sous(db, d.principal, () => lien(db, d.paiement, "clictopay", null)),
        /paiement\.moyen_indisponible/,
        "sans moyen, pas de lien",
      );
      await assert.rejects(
        sous(db, d.principal, () => lien(db, d.paiement, "aucun", "visa")),
        (e: { code?: string }) => e.code === "23514",
        "un prestataire qui n'ouvre rien n'inscrit rien",
      );
      await sous(db, d.principal, () => lien(db, d.paiement, "clictopay", "visa"));
      const e = await db.query<{ moyen: string }>(
        "select moyen from facturation.paiement_evenements where paiement_id = $1",
        [d.paiement],
      );
      assert.deepEqual(
        e.rows.map((r) => r.moyen),
        ["visa"],
      );
    });
  });

  it("payé, la facture inscrit le moyen d'encaissement du moyen choisi", async () => {
    await aBlanc(async (db) => {
      const d = await unPaiement(db);
      await sous(db, d.principal, async () => {
        await lien(db, d.paiement, "clictopay", "mastercard");
        await constaterLArgent(db, d.paiement, "REF-1");
      });
      // R1 (règle simple du 28 novembre 2026) : la facture naît au paiement ; il n'y a plus d'émission
      // ensuite. L'encaissement est celui que le paiement a posé sur sa propre facture.
      const enc = await db.query<{ moyen: string }>(
        `select en.moyen from facturation.encaissements en
           join facturation.paiement_imputations i on i.encaissement_id = en.id
          where i.paiement_id = $1`,
        [d.paiement],
      );
      const attendu = await db.query<{ m: string }>(
        "select moyen_encaissement as m from facturation.moyens_paiement where code = 'mastercard'",
      );
      assert.deepEqual(
        enc.rows.map((r) => r.moyen),
        [attendu.rows[0]!.m],
      );
    });
  });

  it("« payé » ne se constate que chez le prestataire qui a créé le lien", async () => {
    await aBlanc(async (db) => {
      const d = await unPaiement(db);
      const paye = (prestataire: string) => constaterLArgent(db, d.paiement, "REF-1", prestataire);
      await assert.rejects(
        sous(db, d.principal, () => paye("clictopay")),
        /paiement\.prestataire_du_lien/,
        "sans lien, rien à constater",
      );
      await sous(db, d.principal, () => lien(db, d.paiement, "clictopay", "visa"));
      await assert.rejects(
        sous(db, d.principal, async () => {
          await db.query("select set_config('malica.paiement_simulateur', 'oui', true)");
          await paye("simulateur");
        }),
        /paiement\.prestataire_du_lien/,
        "le simulateur ne solde pas un paiement parti chez ClicToPay",
      );
      await sous(db, d.principal, () => paye("clictopay"));
    });
  });

  it("un moyen d'encaissement inconnu est refusé au référentiel, pas à la facture", async () => {
    await aBlanc(async (db) => {
      await assert.rejects(
        db.query(
          "update facturation.moyens_paiement set moyen_encaissement = 'mobile' where code = 'd17'",
        ),
        (e: { code?: string }) => e.code === "23503",
      );
    });
  });

  it("un moyen ne s'active pas sans dire comment il s'encaisse", async () => {
    await aBlanc(async (db) => {
      await assert.rejects(
        db.query(
          "insert into facturation.moyens_paiement_etats (moyen, actif, motif) values ('d17', true, 'essai')",
        ),
        /refus\.paiement\.encaissement_requis$/,
      );
    });
  });

  it("la page de choix : noms traduits, les seuls moyens actifs, payables si le prestataire en service les accepte", async () => {
    await aBlanc(async (db) => {
      const d = await unPaiement(db);
      await sous(db, d.operateur, () =>
        db.query(
          "select plateforme.paiement_regler('simulateur', null, 'https://staging.exemple.tn', 'essai')",
        ),
      );
      const r = await sous(db, d.principal, () => facturation.moyensDePaiementEnLigne(db, "ar"));
      assert.equal(r.prestataire?.code, "simulateur");
      const parCode = Object.fromEntries(r.moyens.map((m) => [m["code"], m]));
      assert.equal(parCode["visa"]!["accepte"], true);
      assert.equal(parCode["visa"]!["actif"], true);
      assert.equal(parCode["visa"]!["libelle"] !== "visa", true, "le nom traduit");
      // Inactif, D17 ne se montre pas au client (24 novembre 2026).
      assert.equal(parCode["d17"], undefined);
    });
  });

  it("paiement fermé : aucun prestataire, aucun moyen payable", async () => {
    // Une autre transaction : deux réglages d'une même transaction auraient la
    // même date, et « la dernière décision » ne se départagerait pas.
    await aBlanc(async (db) => {
      const d = await unPaiement(db);
      await sous(db, d.operateur, () =>
        db.query("select plateforme.paiement_regler('aucun', null, null, 'fermé')"),
      );
      const ferme = await sous(db, d.principal, () =>
        facturation.moyensDePaiementEnLigne(db, "fr"),
      );
      assert.equal(ferme.prestataire, null, "paiement fermé : aucun prestataire");
      assert.ok(ferme.moyens.every((m) => m["accepte"] === false));
    });
  });

  it("paiement fermé : où virer se lit dans le réglage des factures, jamais dans le code (MAL-20)", async () => {
    await aBlanc(async (db) => {
      const d = await unPaiement(db);
      await sous(db, d.operateur, () =>
        db.query("select plateforme.paiement_regler('aucun', null, null, 'fermé')"),
      );
      const avant = await sous(db, d.principal, () =>
        facturation.moyensDePaiementEnLigne(db, "fr"),
      );
      assert.equal(avant.virement, null, "sans RIB ni IBAN réglé, rien n'est inventé");

      const { rows: j } = await db.query<{ d: string }>(
        "select plateforme.jour_de_la_plateforme()::text as d",
      );
      await sous(db, d.operateur, () =>
        tour.reglerFactures(db, BANQUE_D_ESSAI, j[0]!.d, "Coordonnées d'essai"),
      );
      const apres = await sous(db, d.principal, () =>
        facturation.moyensDePaiementEnLigne(db, "fr"),
      );
      assert.deepEqual(apres.virement, {
        titulaire: BANQUE_D_ESSAI.banque_titulaire,
        banque: BANQUE_D_ESSAI.banque_nom,
        agence: BANQUE_D_ESSAI.banque_agence,
        rib: BANQUE_D_ESSAI.banque_rib,
        iban: BANQUE_D_ESSAI.banque_iban,
        bic: BANQUE_D_ESSAI.banque_bic,
        devise: BANQUE_D_ESSAI.banque_devise,
      });
      // Le payeur lit où virer, pas le reste du réglage (série, motif, auteur).
      await assert.rejects(
        () =>
          sous(db, d.principal, async () => {
            const { rows } = await db.query("select * from plateforme.reglages_factures");
            if (rows.length === 0) throw new Error("réglage invisible");
          }),
        /réglage invisible/,
      );
    });
  });

  it("un virement ne se propose que pour ce que la tour sait inscrire à réception", async () => {
    await aBlanc(async (db) => {
      const d = await unPaiement(db);
      const p = await sous(db, d.principal, () => facturation.mesPaiements(db));
      const demande = p.find((x) => x.paiement_id === d.paiement);
      assert.equal(demande?.objet, "montee_demandee");
      assert.equal(demande?.par_virement, true, "la demande d'abonnement se règle par virement");
      const { rows } = await db.query<{ objet: string; oui: boolean; porte: string | null }>(
        `select o.objet, facturation.se_regle_par_virement(o.objet) as oui, o.porte
           from (values ('montee_demandee', 'plateforme.demande_regler_hors_ligne(uuid,numeric,date,text,text)'),
                        ('releve', 'plateforme.virement_constater(uuid,numeric,date,text,text)'),
                        ('recharge', null), ('facture', null), ('reglement', null)) as o(objet, porte)`,
      );
      for (const r of rows) {
        assert.equal(r.oui, r.porte !== null, r.objet);
        if (r.porte) {
          const { rows: g } = await db.query<{ ok: boolean }>(
            "select to_regprocedure($1) is not null as ok",
            [r.porte],
          );
          assert.equal(g[0]!.ok, true, `la porte qui inscrit le virement : ${r.porte}`);
        }
      }
    });
  });

  it("la banque de l'émetteur se choisit à un seul endroit : la facture, le relevé et la page de paiement la lisent", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ f: string }>(
        `select p.oid::regprocedure::text as f
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema', 'extensions')
            and p.prosrc ~ 'banque_rib'
          order by p.oid::regprocedure::text collate "C"`,
      );
      // La lecture : `banque_en_vigueur` ; l'écriture : la porte de la tour et son garde-fou.
      assert.deepEqual(
        rows.map((r) => r.f),
        [
          "plateforme.banque_en_vigueur()",
          "plateforme.factures_regler(jsonb,date,text)",
          "plateforme.un_reglage_des_factures_ne_se_double_pas()",
        ],
      );
      for (const lecteur of [
        "facturation.entete_de_facture(uuid)",
        "public.releves_du_cabinet(uuid)",
      ]) {
        const { rows: d } = await db.query<{ def: string }>(
          "select pg_get_functiondef($1::regprocedure) as def",
          [lecteur],
        );
        assert.match(d[0]!.def, /plateforme\.banque_en_vigueur\(\)/, lecteur);
      }
    });
  });
});
