/**
 * L'avoir se fait à la tour, à la main, et nulle part ailleurs (décisions du CEO, 28 novembre
 * 2026 ; revue D11 : forme légale INCERTAINE, donc tout est paramètre).
 *
 * Une facture émise ne change jamais : la correction est un avoir MANUEL, accessible à toute
 * personne admise à la tour, avec une raison, lié à sa facture, dans sa propre série, tracé au
 * nom de la personne, jamais au-delà du facturé moins les avoirs déjà émis, un par motif et par
 * facture. Aucun avoir automatique.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-avoir-se-fait-a-la-tour.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { tour } from "../depots/tour.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { ADMIN, aBlanc, enPersonne, passer, pool } from "./decor-d-avance.ts";
import { enTour, refus, uneFactureEmise } from "./decor-d-un-avoir.ts";
import { sansLaGarde } from "./decor-de-garde-levee.ts";

const ICI = dirname(fileURLToPath(import.meta.url));

interface Avoir {
  avoir_id: string;
  numero: string;
  origine_id: string;
  montant_ht: number;
  montant_tva: number;
  montant_ttc: number;
  devise: string;
  mois_tva: string;
  en_attente: boolean;
  demande_id?: string;
}

const RAISON = "Erreur de facturation : la période n'a pas été servie";
const GESTE = { erreur_de_notre_part: true, suite: "geste", arret_le: null };

async function origine(db: pg.PoolClient, id: string) {
  await db.query("reset role");
  const { rows } = await db.query<{
    numero: string;
    ht: string;
    tva: string;
    timbre: string;
    ttc: string;
    taux: string;
    devise: string;
    lignes: string;
  }>(
    `select f.numero, f.montant_ht::text as ht, f.montant_tva::text as tva, f.timbre::text as timbre,
            f.montant_ttc::text as ttc, f.taux_tva::text as taux, f.devise,
            (select count(*)::text from facturation.facture_lignes l where l.facture_id = f.id) as lignes
       from facturation.factures f where f.id = $1`,
    [id],
  );
  return rows[0]!;
}

/** Émet un avoir sous l'opérateur ; `montant` absent = tout ce qui reste. */
async function emettre(
  db: pg.PoolClient,
  operateur: string,
  facture: string,
  raison: string,
  montant: number | null = null,
): Promise<Avoir> {
  return enTour(db, operateur, async () => {
    const { rows } = await db.query<{ r: Avoir }>(
      "select plateforme.avoir_emettre($1, $2, $3::numeric, true, 'geste') as r",
      [facture, raison, montant],
    );
    return rows[0]!.r;
  });
}

async function refuseEnTour(
  db: pg.PoolClient,
  operateur: string,
  facture: string,
  raison: string,
  montant: number | null = null,
): Promise<string> {
  await enPersonne(db, operateur);
  const r = await refus(db, "select plateforme.avoir_emettre($1, $2, $3::numeric, true, 'geste')", [
    facture,
    raison,
    montant,
  ]);
  await db.query("reset role");
  assert.ok(r, "le refus attendu n'a pas eu lieu");
  return r.message;
}

/** Un réglage d'avoirs de plus, daté d'aujourd'hui (annulé avec la transaction). */
async function reglerLesAvoirs(
  db: pg.PoolClient,
  operateur: string,
  modif: Partial<{
    timbre: string;
    seconde_personne_des: number;
    raison_min: number;
    imputation_tva: string;
  }>,
) {
  await db.query("reset role");
  await db.query(
    `insert into plateforme.reglages_avoirs
       (serie, chiffres, intitule, mention, timbre, imputation_tva, raison_min, seconde_personne_des,
        valide_des, motif, decide_par)
     select serie, chiffres, intitule, mention, coalesce($2, timbre), coalesce($3, imputation_tva),
            coalesce($4, raison_min), coalesce($5, seconde_personne_des),
            facturation.jour_de_la_plateforme(), 'réglage d''essai', $1
       from plateforme.reglages_avoirs order by valide_des desc, rang desc limit 1`,
    [
      operateur,
      modif.timbre ?? null,
      modif.imputation_tva ?? null,
      modif.raison_min ?? null,
      modif.seconde_personne_des ?? null,
    ],
  );
}

/** Un second opérateur de la tour ; rend son identité. */
async function unAutreOperateur(db: pg.PoolClient): Promise<string> {
  const id = randomUUID();
  await db.query("reset role");
  await personnesDEssai(db, id);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [id]);
  return id;
}

describe("un avoir se fait à la tour", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le succès : un avoir total, négatif, lié, dans sa série, avec les lignes de la facture", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const o = await origine(db, facture.id);
      const a = await emettre(db, s.operateur, facture.id, RAISON);

      assert.equal(a.en_attente, false);
      assert.equal(a.origine_id, facture.id);
      assert.match(a.numero, /^MO-TN-AV-\d{4}-\d{6}$/, "sa série propre, lue au réglage");
      assert.ok(!a.numero.includes("I11"), "elle ne reprend pas le code de type de la facture");
      assert.equal(a.montant_ht, -Number(o.ht));
      assert.equal(a.montant_tva, -Number(o.tva));
      assert.equal(a.devise, o.devise);

      const { rows } = await db.query<{
        avoir_de: string;
        nature: string;
        montant_ht: string;
        montant_tva: string;
        timbre: string;
        montant_ttc: string;
        taux_tva: string;
        statut: string;
        lignes: string;
        somme_lignes: string;
      }>(
        `select f.avoir_de, f.nature, f.montant_ht::text, f.montant_tva::text, f.timbre::text,
                f.montant_ttc::text, f.taux_tva::text, f.statut,
                (select count(*)::text from facturation.facture_lignes l where l.facture_id = f.id) as lignes,
                (select sum(l.montant_ht::numeric)::text from facturation.facture_lignes l where l.facture_id = f.id) as somme_lignes
           from facturation.factures f where f.id = $1`,
        [a.avoir_id],
      );
      const r = rows[0]!;
      assert.equal(r.avoir_de, facture.id);
      assert.equal(r.nature, "avoir");
      assert.equal(Number(r.montant_ht), -Number(o.ht));
      assert.equal(r.taux_tva, o.taux, "le taux de la facture d'origine, pas celui du jour");
      assert.equal(
        Number(r.timbre),
        0,
        "le timbre de l'avoir reste à notre charge, hors du document",
      );
      assert.equal(Number(r.montant_ttc), Number(r.montant_ht) + Number(r.montant_tva));
      assert.equal(r.statut, "emise");
      assert.equal(r.lignes, o.lignes, "un avoir total reprend les lignes de la facture");
      assert.equal(Number(r.somme_lignes), Number(r.montant_ht));

      // L'origine ne bouge pas, et se lit désormais soldée.
      const apres = await origine(db, facture.id);
      assert.deepEqual(apres, o);
      const { rows: e } = await db.query<{ etat: string; reste_du: string; credite: string }>(
        "select etat, reste_du::text, credite::text from facturation.encours_v where facture_id = $1",
        [facture.id],
      );
      assert.equal(e[0]!.etat, "annulee", "l'état se dérive d'un avoir total");
      assert.equal(Number(e[0]!.reste_du), 0);
      assert.ok(Number(e[0]!.credite) > 0);
      const { rows: v } = await db.query<{ v: boolean }>(
        "select facturation.facture_vivante($1) as v",
        [facture.id],
      );
      assert.equal(v[0]!.v, false);

      // Rien n'est transmis à TTN ; le client est prévenu une fois, sans qu'on lui demande de payer.
      const { rows: m } = await db.query<{ transmission_ttn: string; intitule: string }>(
        "select transmission_ttn, intitule from facturation.avoirs_manuels where avoir_id = $1",
        [a.avoir_id],
      );
      assert.equal(m[0]!.transmission_ttn, "non_requise");
      assert.equal(m[0]!.intitule, "Facture d'avoir");
      const { rows: envois } = await db.query<{ code: string; canal: string; texte: string }>(
        `select code, canal, coalesce(corps_rendu, donnees ->> 'corps') as texte
           from notif.envois where code like 'facture.%' and sujet_cle like '%' || $1 order by canal`,
        [a.avoir_id],
      );
      assert.deepEqual(
        envois.map((e) => [e.code, e.canal]),
        [
          ["facture.avoir.pme", "app"],
          ["facture.avoir.pme", "email"],
        ],
      );
      for (const e of envois) assert.doesNotMatch(e.texte, /à régler|à payer|\{\{/);
    });
  });

  it("une facture reste vivante après un avoir partiel ; un avoir, un inconnu ne le sont jamais", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const vivante = async (id: string) =>
        (await db.query<{ v: boolean }>("select facturation.facture_vivante($1) as v", [id]))
          .rows[0]!.v;
      assert.equal(await vivante(facture.id), true, "une facture émise est vivante");
      assert.equal(
        await vivante("00000000-0000-0000-0000-000000000000"),
        false,
        "un inconnu ne l'est pas",
      );

      const { rows: ht } = await db.query<{ ht: string }>(
        "select montant_ht::text as ht from facturation.factures where id = $1",
        [facture.id],
      );
      const moitie = Number(ht[0]!.ht) / 2;
      const partiel = await emettre(db, s.operateur, facture.id, RAISON, moitie);
      assert.equal(await vivante(facture.id), true, "un avoir partiel ne la solde pas");
      assert.equal(
        await vivante(partiel.avoir_id),
        false,
        "un avoir n'est jamais une facture vivante",
      );
    });
  });

  it("renvoyer une facture annulée, ou son avoir, ne dit jamais au client qu'il lui reste à régler", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await uneFactureEmise(db);
      // Le renvoi se juge hors de la fenêtre du doublon : l'avis de naissance date d'une semaine.
      // Aucune porte ne vieillit un avis : la garde se lève le temps de cette fixture, annulée après.
      await db.query("alter table notif.envois disable trigger notif_envois_no_upd");
      await db.query(
        "update notif.envois set cree_le = cree_le - interval '7 days' where destinataire = $1",
        [pme.titulaire],
      );
      await db.query("alter table notif.envois enable trigger notif_envois_no_upd");

      /** Ce que le client lit de plus après un renvoi, qu'il soit admis ou refusé. */
      const luApresRenvoi = async (id: string): Promise<string[]> => {
        const envois = async () =>
          (
            await db.query<{ id: string; texte: string }>(
              `select e.id, concat_ws(' ', e.donnees ->> 'titre', e.donnees ->> 'corps',
                                      e.titre_rendu, e.corps_rendu) as texte
                 from notif.envois e where e.destinataire = $1 and e.sujet_cle = $2`,
              [pme.titulaire, `facture:${id}`],
            )
          ).rows;
        const avant = new Set((await envois()).map((e) => e.id));
        await enPersonne(db, s.operateur);
        await db.query("savepoint renvoi");
        try {
          await db.query("select plateforme.facture_renvoyer($1, 'Le client ne la trouve plus')", [
            id,
          ]);
        } catch {
          await db.query("rollback to savepoint renvoi");
        }
        await db.query("reset role");
        return (await envois()).filter((e) => !avant.has(e.id)).map((e) => e.texte);
      };
      const demandeDePayer = async (id: string) =>
        (await luApresRenvoi(id)).filter((texte) => /à régler/.test(texte));

      const avoir = await emettre(db, s.operateur, facture.id, RAISON);
      assert.deepEqual(
        {
          facture_annulee: await demandeDePayer(facture.id),
          avoir: await demandeDePayer(avoir.avoir_id),
        },
        { facture_annulee: [], avoir: [] },
        "rien n'est dû, ni sur l'une ni sur l'autre",
      );
    });
  });

  it("un montant illisible ne crédite rien ; seul un montant lu s'émet", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      await enPersonne(db, s.operateur);
      for (const montant of ["abc", "12 abc", Number.NaN]) {
        await db.query("savepoint saisie");
        await assert.rejects(
          tour.emettreAvoir(db, facture.id, RAISON, montant as number, GESTE),
          `« ${montant} » n'est pas un montant`,
        );
        await db.query("rollback to savepoint saisie");
      }
      const lu = (await tour.emettreAvoir(db, facture.id, RAISON, 1, GESTE)) as Avoir;
      assert.equal(lu.montant_ht, -1);
      await db.query("reset role");
    });
  });

  it("la trace est nominative : qui, quand, pourquoi, quel mois de TVA ; et le journal d'audit", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const a = await emettre(db, s.operateur, facture.id, `  ${RAISON}  `);
      const { rows } = await db.query<{
        emis_par: string;
        valide_par: string | null;
        raison: string;
        mois_tva: string;
        emis_le: string;
      }>(
        `select emis_par, valide_par, raison, mois_tva::text, emis_le::text
           from facturation.avoirs_manuels where avoir_id = $1`,
        [a.avoir_id],
      );
      assert.equal(rows[0]!.emis_par, s.operateur);
      assert.equal(rows[0]!.valide_par, null);
      assert.equal(rows[0]!.raison, RAISON, "la raison est gardée sans blancs en bordure");
      assert.match(rows[0]!.mois_tva, /^\d{4}-\d{2}-01$/);
      assert.equal(rows[0]!.mois_tva, a.mois_tva);

      const { rows: j } = await db.query<{ actor: string; payload: Record<string, unknown> }>(
        `select actor, payload from audit.event_log
          where action = 'avoir.emis' and object_id = $1`,
        [a.avoir_id],
      );
      assert.equal(j.length, 1);
      assert.equal(j[0]!.actor, s.operateur, "un compte nominatif, jamais un compte de service");
      assert.equal(j[0]!.payload["raison"], RAISON);

      // La trace ne se réécrit pas.
      for (const sql of [
        "update facturation.avoirs_manuels set raison = 'autre'",
        "delete from facturation.avoirs_manuels",
      ])
        assert.equal((await refus(db, sql))?.code, "23001", sql);
    });
  });

  it("le mois d'imputation de la TVA est un paramètre : mois d'émission, ou mois de la facture", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      await reglerLesAvoirs(db, s.operateur, { imputation_tva: "mois_de_la_facture" });
      const a = await emettre(db, s.operateur, facture.id, RAISON, 1);
      const { rows } = await db.query<{ m: string }>(
        "select date_trunc('month', emise_le)::date::text as m from facturation.factures where id = $1",
        [facture.id],
      );
      assert.equal(a.mois_tva, rows[0]!.m);
    });
  });

  it("les refus nommés : facture inexistante, avoir pris pour facture, raison vide ou courte, réservé à la tour", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await uneFactureEmise(db);
      assert.match(
        await refuseEnTour(db, s.operateur, randomUUID(), RAISON),
        /^refus\.introuvable\.facture$/,
      );

      for (const raison of ["", "   ", "court"]) {
        assert.match(
          await refuseEnTour(db, s.operateur, facture.id, raison),
          /^refus\.avoir\.raison_trop_courte\?min=\d+$/,
          JSON.stringify(raison),
        );
      }

      // Un client, même titulaire de la licence, n'émet rien : la porte est celle de la tour.
      await enPersonne(db, pme.titulaire);
      const client = await refus(db, "select plateforme.avoir_emettre($1, $2, null)", [
        facture.id,
        RAISON,
      ]);
      assert.match(client!.message, /^refus\.reserve\.plateforme$/);
      await enPersonne(db, s.intrus);
      const intrus = await refus(db, "select plateforme.avoir_emettre($1, $2, null)", [
        facture.id,
        RAISON,
      ]);
      assert.match(intrus!.message, /^refus\.reserve\.plateforme$/);
      await db.query("reset role");

      // Un avoir n'est pas une facture émise : on ne le corrige pas par un avoir.
      const a = await emettre(db, s.operateur, facture.id, RAISON);
      assert.match(
        await refuseEnTour(db, s.operateur, a.avoir_id, "Un avoir de l'avoir, par erreur"),
        /^refus\.avoir\.facture_non_emise$/,
      );
    });
  });

  it("une facture dont le statut dit qu'elle n'est pas émise (valeur historique) ne se crédite pas", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      await sansLaGarde(db, "une_facture_emise_ne_change_jamais", () =>
        db.query("update facturation.factures set statut = 'annulee' where id = $1", [facture.id]),
      );
      assert.match(
        await refuseEnTour(db, s.operateur, facture.id, RAISON),
        /^refus\.avoir\.facture_non_emise$/,
      );
    });
  });

  it("le plafond : jamais plus que le facturé moins les avoirs déjà émis ; le dernier solde la TVA au millime", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const o = await origine(db, facture.id);
      const ht = Number(o.ht);
      const partie = Math.round(ht * 0.4 * 1000) / 1000;

      assert.match(
        await refuseEnTour(db, s.operateur, facture.id, RAISON, ht + 0.001),
        /^refus\.avoir\.depasse_le_reste\?reste=[\d.]+&devise=\w+$/,
      );
      for (const montant of [0, -5, 1.0005]) {
        assert.match(
          await refuseEnTour(db, s.operateur, facture.id, RAISON, montant),
          /^refus\.avoir\.montant_invalide$/,
          String(montant),
        );
      }

      const a1 = await emettre(
        db,
        s.operateur,
        facture.id,
        "Remise commerciale accordée après coup",
        partie,
      );
      assert.equal(a1.montant_ht, -partie);
      const { rows: l1 } = await db.query<{ n: string; ht: string }>(
        `select count(*)::text as n, sum(montant_ht::numeric)::text as ht
           from facturation.facture_lignes where facture_id = $1`,
        [a1.avoir_id],
      );
      assert.equal(l1[0]!.n, "1", "un avoir partiel dit sa part en une ligne");
      assert.equal(Number(l1[0]!.ht), -partie);

      // Ce qui reste : le plafond se lit sur ce que le premier avoir a écrit.
      assert.match(
        await refuseEnTour(
          db,
          s.operateur,
          facture.id,
          "Service non rendu sur la période",
          ht - partie + 0.001,
        ),
        /^refus\.avoir\.depasse_le_reste\?reste=/,
      );
      const a2 = await emettre(db, s.operateur, facture.id, "Service non rendu sur la période");
      assert.equal(
        a2.montant_ht,
        -Math.round((ht - partie) * 1000) / 1000,
        "par défaut : tout le reste",
      );
      assert.equal(a1.montant_ht + a2.montant_ht, -ht);
      assert.equal(
        Math.round((a1.montant_tva + a2.montant_tva) * 1000),
        -Math.round(Number(o.tva) * 1000),
        "la somme des avoirs porte exactement la TVA de la facture",
      );

      // Tout est crédité : plus rien à créditer, quel que soit le motif.
      assert.match(
        await refuseEnTour(db, s.operateur, facture.id, "Un troisième avoir, sans objet"),
        /^refus\.avoir\.depasse_le_reste\?reste=0(\.0+)?&/,
      );
    });
  });

  it("un seul avoir par motif et par facture (sans égard à la casse ni aux blancs) ; un autre motif passe", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const { rows } = await db.query<{ ht: string }>(
        "select montant_ht::text as ht from facturation.factures where id = $1",
        [facture.id],
      );
      const ht = Number(rows[0]!.ht);
      await emettre(db, s.operateur, facture.id, "Double facturation constatée", ht / 4);
      for (const meme of ["Double facturation constatée", "  double   FACTURATION   constatée "]) {
        assert.match(
          await refuseEnTour(db, s.operateur, facture.id, meme, 1),
          /^refus\.avoir\.motif_deja_credite$/,
          meme,
        );
      }
      const autre = await emettre(db, s.operateur, facture.id, "Geste commercial du dirigeant", 1);
      assert.equal(autre.montant_ht, -1);
    });
  });

  it("création directe fermée : le propriétaire, la plateforme (RLS et droits), la facture déguisée", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const colonnes = `licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
         sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise,
         payeur_type, payeur_personne, destinataire_nom, nature, couvre_du, couvre_au, client_nom, avoir_de`;
      const faux = (nature: string, avoirDe: string) =>
        `insert into facturation.factures (${colonnes})
         select f.licence_id, 'AVOIR-DIRECT', f.periode, f.emise_le, f.echeance_le, f.offre_code,
                f.organisations, f.sieges_payants, -1, f.taux_tva, 0, 0, -1, f.devise, f.payeur_type,
                f.payeur_personne, f.destinataire_nom, '${nature}', f.couvre_du, f.couvre_au,
                f.client_nom, ${avoirDe}
           from facturation.factures f where f.id = '${facture.id}'`;

      // Le propriétaire de la base : même lui ne crée pas d'avoir hors de la porte.
      const direct = await refus(db, faux("avoir", `'${facture.id}'::uuid`));
      assert.match(direct!.message, /^refus\.avoir\.creation_directe$/);
      // Une facture qui ne dit pas qu'elle est un avoir, mais porte `avoir_de` : refusée aussi.
      const deguise = await refus(db, faux("base", `'${facture.id}'::uuid`));
      assert.ok(deguise, "refusée");
      assert.ok(
        /creation_directe|factures_avoir_a_sa_nature/.test(deguise.message),
        deguise.message,
      );
      // La nature `avoir` sans facture d'origine : refusée.
      assert.ok(await refus(db, faux("avoir", "null")));

      // La plateforme : aucun droit d'insertion, et la politique ne couvre plus les avoirs.
      await enPersonne(db, s.operateur);
      const plateforme = await refus(db, faux("avoir", `'${facture.id}'::uuid`));
      assert.equal(plateforme?.code, "42501", "permission refusée au rôle authenticated");
      await db.query("reset role");
      const { rows: priv } = await db.query<{ a: boolean; b: boolean }>(
        `select has_table_privilege('authenticated', 'facturation.factures', 'INSERT') as a,
                has_table_privilege('malica_api', 'facturation.factures', 'INSERT') as b`,
      );
      assert.deepEqual(priv[0], { a: false, b: false });
      const { rows: pol } = await db.query<{ w: string }>(
        `select with_check as w from pg_policies
          where schemaname = 'facturation' and tablename = 'factures' and policyname = 'facturation_factures_ins'`,
      );
      assert.match(pol[0]!.w, /avoir_de IS NULL/, "la politique d'insertion exclut les avoirs");

      // La porte de création n'est pas appelable par un client.
      const { rows: x } = await db.query<{ a: boolean; b: boolean }>(
        `select has_function_privilege('authenticated', 'facturation.avoir_creer(uuid,text,numeric,uuid,uuid,uuid,boolean,text,date)', 'EXECUTE') as a,
                has_function_privilege('malica_api', 'facturation.avoir_creer(uuid,text,numeric,uuid,uuid,uuid,boolean,text,date)', 'EXECUTE') as b`,
      );
      assert.deepEqual(x[0], { a: false, b: false });
    });
  });

  it("aucun avoir automatique : le robot, les paiements et les jours qui passent n'en font naître aucun", async () => {
    await aBlanc(async (db) => {
      const { facture, pme } = await uneFactureEmise(db);
      for (const j of [1, 10, 25, 40, 70])
        await passer(
          db,
          (await db.query<{ j: string }>("select (current_date + $1::int)::text as j", [j]))
            .rows[0]!.j,
        );
      const { rows } = await db.query<{ n: string }>(
        "select count(*)::text as n from facturation.factures where avoir_de is not null and licence_id = $1",
        [pme.licence],
      );
      assert.equal(rows[0]!.n, "0");
      const { rows: o } = await db.query<{ etat: string }>(
        "select etat from facturation.encours_v where facture_id = $1",
        [facture.id],
      );
      assert.notEqual(o[0]!.etat, "annulee");
    });
  });

  it("aucun autre chemin n'écrit `avoir_de` : une seule fonction de la base, aucun code de l'application", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ f: string }>(
        `select n.nspname || '.' || p.proname as f
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema')
            and p.prosrc ~* 'insert\\s+into\\s+facturation\\.factures\\s*\\([^)]*\\mavoir_de\\M'
          order by 1`,
      );
      assert.deepEqual(
        rows.map((r) => r.f),
        ["facturation.avoir_creer"],
      );
    });
    const fautes: string[] = [];
    const parcourir = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const chemin = join(dir, e.name);
        if (e.isDirectory()) parcourir(chemin);
        else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) && !/^decor-/.test(e.name)) {
          const t = readFileSync(chemin, "utf8");
          if (/insert\s+into\s+facturation\.factures[^;]*avoir_de/i.test(t)) fautes.push(chemin);
        }
      }
    };
    parcourir(join(ICI, ".."));
    assert.deepEqual(fautes, []);
  });

  it("la numérotation est sans trou, même après un rollback ; la série des avoirs n'est pas celle des factures", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const numero = (a: Avoir) => Number(a.numero.slice(a.numero.lastIndexOf("-") + 1));

      const premier = await emettre(db, s.operateur, facture.id, "Premier motif d'avoir ici", 1);

      // Un avoir émis puis annulé (rollback) ne laisse aucun trou : le compteur revient.
      await db.query("savepoint essai");
      const annule = await emettre(db, s.operateur, facture.id, "Motif d'un avoir annulé", 1);
      assert.equal(numero(annule), numero(premier) + 1);
      await db.query("rollback to savepoint essai");
      const second = await emettre(db, s.operateur, facture.id, "Motif d'un avoir gardé", 1);
      assert.equal(numero(second), numero(premier) + 1, "le numéro de l'avoir annulé est rendu");
      assert.equal(
        second.numero.slice(0, second.numero.lastIndexOf("-")),
        premier.numero.slice(0, premier.numero.lastIndexOf("-")),
      );

      // Aucun trou, du premier au dernier de la série de l'année.
      const { rows } = await db.query<{ n: number }>(
        `select split_part(numero, '-', 5)::int as n from facturation.factures
          where nature = 'avoir' and numero like 'MO-TN-AV-%' order by 1`,
      );
      assert.deepEqual(
        rows.map((r) => r.n),
        rows.map((_, i) => rows[0]!.n + i),
        "des numéros qui se suivent",
      );
      const { rows: f } = await db.query<{ numero: string }>(
        "select numero from facturation.factures where id = $1",
        [facture.id],
      );
      assert.match(f[0]!.numero, /^MO-TN-I11-/, "la série des factures est restée la sienne");
    });
  });

  it("sans réglage de série d'avoir en vigueur : refus nommé, aucun avoir, aucun repli", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      await db.query(
        "alter table plateforme.reglages_avoirs disable trigger reglages_avoirs_ne_se_reecrivent_pas",
      );
      await db.query("delete from plateforme.reglages_avoirs");
      assert.match(
        await refuseEnTour(db, s.operateur, facture.id, RAISON),
        /^refus\.facturation\.serie_absente$/,
      );
    });
  });

  it("le timbre d'un avoir est un paramètre : identique ou extourné sur demande, une fois", async () => {
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const o = await origine(db, facture.id);
      assert.ok(Number(o.timbre) > 0);
      await reglerLesAvoirs(db, s.operateur, { timbre: "reverse" });
      const total = await emettre(db, s.operateur, facture.id, RAISON);
      const { rows } = await db.query<{ timbre: string; ttc: string }>(
        "select timbre::text, montant_ttc::text as ttc from facturation.factures where id = $1",
        [total.avoir_id],
      );
      assert.equal(
        Number(rows[0]!.timbre),
        -Number(o.timbre),
        "le timbre est extourné par l'avoir total",
      );
      assert.equal(Number(rows[0]!.ttc), -Number(o.ttc), "l'avoir total rend tout le TTC");
      const { rows: e } = await db.query<{ reste_du: string }>(
        "select reste_du::text from facturation.encours_v where facture_id = $1",
        [facture.id],
      );
      assert.equal(Number(e[0]!.reste_du), 0);
    });
    await aBlanc(async (db) => {
      const { s, facture } = await uneFactureEmise(db);
      const o = await origine(db, facture.id);
      await reglerLesAvoirs(db, s.operateur, { timbre: "identique" });
      const a1 = await emettre(db, s.operateur, facture.id, "Premier avoir de la facture", 1);
      const a2 = await emettre(db, s.operateur, facture.id, "Second avoir de la facture", 1);
      const { rows } = await db.query<{ numero: string; timbre: string }>(
        `select numero, timbre::text from facturation.factures
          where avoir_de = $1 order by numero`,
        [facture.id],
      );
      assert.deepEqual(
        rows.map((r) => [r.numero, Number(r.timbre)]),
        [
          [a1.numero, Number(o.timbre)],
          [a2.numero, 0],
        ],
        "le timbre n'est repris qu'une fois par facture",
      );
    });
  });

  describe("la seconde personne (éteinte par défaut)", () => {
    it("éteinte : l'avoir naît du premier geste", async () => {
      await aBlanc(async (db) => {
        const { s, facture } = await uneFactureEmise(db);
        const { rows } = await db.query<{ d: string | null }>(
          `select seconde_personne_des::text as d from plateforme.reglages_avoirs
            order by valide_des desc, rang desc limit 1`,
        );
        assert.equal(rows[0]!.d, null);
        const a = await emettre(db, s.operateur, facture.id, RAISON, 1);
        assert.equal(a.en_attente, false);
      });
    });

    it("ne s'allume qu'avec deux opérateurs, et se rend vide", async () => {
      await aBlanc(async (db) => {
        const { s } = await uneFactureEmise(db);
        await db.query("delete from app.platform_operators where user_id <> $1", [s.operateur]);
        await db.query("savepoint seul");
        await enPersonne(db, s.operateur);
        await assert.rejects(
          tour.reglerSecondePersonne(db, "5", "essai"),
          /refus\.avoir\.un_seul_operateur$/,
        );
        await db.query("rollback to savepoint seul");
        await db.query("reset role");
        await unAutreOperateur(db);
        const regler = (des: string | null) =>
          enTour(db, s.operateur, () => tour.reglerSecondePersonne(db, des, "essai"));
        assert.deepEqual(await regler("5"), { des: "5.000", operateurs: 2 });
        assert.deepEqual(await regler(null), { des: null, operateurs: 2 });
      });
    });

    it("au montant réglé, deux avoirs réunis compris, la demande attend un autre opérateur", async () => {
      await aBlanc(async (db) => {
        const { s, facture } = await uneFactureEmise(db);
        const second = await unAutreOperateur(db);
        await reglerLesAvoirs(db, s.operateur, { seconde_personne_des: 3 });
        const petit = await emettre(db, s.operateur, facture.id, RAISON, 1);
        assert.equal(petit.en_attente, false, "sous le montant, l'avoir part");
        const attend = await emettre(db, s.operateur, facture.id, `${RAISON}, suite`, 2);
        assert.equal(attend.en_attente, true, "1 + 2 atteint le montant");

        const lire = (qui: string) => enTour(db, qui, () => tour.avoirsAValider(db));
        const [chezLui] = await lire(second);
        assert.deepEqual(
          [chezLui!.demande_id, chezLui!.facture, chezLui!.raison, chezLui!.demandee_par_moi],
          [attend.demande_id, facture.numero, `${RAISON}, suite`, false],
        );
        assert.equal((await lire(s.operateur))[0]!.demandee_par_moi, true);
        const aTraiter = async () =>
          (await enTour(db, second, () => tour.aTraiter(db))).filter(
            (l) => l["famille"] === "avoir_a_valider",
          );
        assert.deepEqual(
          (await aTraiter()).map((l) => [l["objet_id"], Number(l["montant"]), l["porte"]]),
          [[attend.demande_id, 2, "plateforme.avoir_valider"]],
        );

        await db.query("savepoint soi");
        await enPersonne(db, s.operateur);
        await assert.rejects(
          tour.validerAvoir(db, attend.demande_id!, "ok"),
          /refus\.avoir\.validation_par_un_autre/,
        );
        await db.query("rollback to savepoint soi");
        const avoir = (await enTour(db, second, () =>
          tour.validerAvoir(db, attend.demande_id!, "vérifié"),
        )) as Avoir;
        assert.ok(avoir.numero, "l'avoir est émis");
        assert.deepEqual(await aTraiter(), []);
        await db.query("reset role");
        const { rows } = await db.query<{ emis_par: string; valide_par: string }>(
          "select emis_par, valide_par from facturation.avoirs_manuels where avoir_id = $1",
          [avoir.avoir_id],
        );
        assert.deepEqual(rows, [{ emis_par: s.operateur, valide_par: second }]);
      });
    });

    it("deux avoirs simultanés de la même facture se décident l'un après l'autre", async () => {
      await aBlanc(async (db) => {
        const { s, facture } = await uneFactureEmise(db);
        const autre = new pg.Client({ connectionString: ADMIN });
        await autre.connect();
        try {
          await autre.query("begin");
          await autre.query(
            "select pg_advisory_xact_lock(hashtextextended('avoir-decide:' || $1::text, 0))",
            [facture.id],
          );
          await db.query("set local lock_timeout = '200ms'");
          assert.match(await refuseEnTour(db, s.operateur, facture.id, RAISON, 1), /lock timeout/);
          await db.query("set local lock_timeout = 0");
        } finally {
          await autre.end();
        }
        assert.equal((await emettre(db, s.operateur, facture.id, RAISON, 1)).en_attente, false);
      });
    });

    it("refusée, la demande n'émet rien, ne se valide plus, et se refait pour la même raison", async () => {
      await aBlanc(async (db) => {
        const { s, facture } = await uneFactureEmise(db);
        const second = await unAutreOperateur(db);
        await reglerLesAvoirs(db, s.operateur, { seconde_personne_des: 0 });
        const demande = await emettre(db, s.operateur, facture.id, RAISON, 1);
        assert.match(
          await refuseEnTour(db, s.operateur, facture.id, RAISON, 1),
          /refus\.avoir\.motif_deja_credite/,
        );
        await enTour(db, second, () => tour.refuserAvoir(db, demande.demande_id!, "pas fondé"));
        await db.query("savepoint refusee");
        for (const geste of [tour.validerAvoir, tour.refuserAvoir]) {
          await enPersonne(db, second);
          await assert.rejects(
            geste(db, demande.demande_id!, "encore"),
            /refus\.avoir\.demande_deja_refusee/,
          );
          await db.query("rollback to savepoint refusee");
        }
        await db.query("reset role");
        const { rows } = await db.query("select 1 from facturation.factures where avoir_de = $1", [
          facture.id,
        ]);
        assert.equal(rows.length, 0);
        const refaite = await emettre(db, s.operateur, facture.id, RAISON, 1);
        assert.equal(refaite.en_attente, true);
        await enTour(db, s.operateur, () => tour.refuserAvoir(db, refaite.demande_id!, "retirée"));
        assert.deepEqual(await enTour(db, second, () => tour.avoirsAValider(db)), []);
      });
    });
  });

  it("le client retrouve dans ses factures l'avoir émis à son nom", async () => {
    await aBlanc(async (db) => {
      const { s, pme, facture } = await uneFactureEmise(db);
      const a = await emettre(db, s.operateur, facture.id, RAISON);
      await enPersonne(db, pme.titulaire);
      const miennes = await facturation.mesFactures(db);
      const detail = await facturation.factureDetail(db, facture.id);
      await db.query("reset role");
      assert.ok(
        miennes.some((f) => f["numero"] === facture.numero && f["etat"] === "annulee"),
        "la facture se lit annulée",
      );
      assert.ok(
        JSON.stringify([miennes, detail]).includes(a.numero),
        "l'avoir qui l'annule se lit aussi, par son numéro",
      );
    });
  });
});
