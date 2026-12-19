/**
 * La PME paie d'avance, à sa date anniversaire ; le cabinet reste au mois
 * (décisions du dirigeant, 4 novembre 2026, migration 20261128090000).
 *
 * Le robot passe sous le VRAI rôle de l'API (`malica_api`), le titulaire,
 * l'opérateur et l'intrus sous `authenticated` avec leurs claims, sur une
 * vraie base migrée, dans une transaction ANNULÉE. Le robot reçoit le jour
 * qu'il passe, mais la base lit l'horloge pour ce qui est « en cours » (la
 * période payée d'une descente, l'émission d'une facture née au paiement) :
 * un scénario dont toutes les dates sont passées, ou toutes à venir, ne
 * l'éprouve pas. Les jours sont donc des littéraux de calendrier (le 20
 * novembre, le 5 décembre…) décalés d'un nombre entier de MOIS (`M`) pour que
 * le jour de la plateforme tombe dans la première période, comme le 1er
 * décembre 2026 : le jour du mois est gardé, la longueur des mois se lit au
 * calendrier (`longueurs`). Les tests du 31 se décalent d'années entières
 * (`AN`) : ils ne veulent que des jours à venir. Les prix se lisent dans la
 * grille (`ref.offre_a`) : aucun montant n'est écrit ici.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-pme-paie-d-avance-a-sa-date-anniversaire.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { constaterLArgent, monterLe, payerEnLigne } from "./decor-de-facture.ts";
import { payerLesDus, resteDu } from "./decor-d-avance.ts";
import type { BilanDuJour } from "./demarrer-la-facturation.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

/** Exécute `corps` dans une transaction qu'on annule toujours. */
async function aBlanc<T>(corps: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool!.connect();
  try {
    /*
     * Un instantané fixe : les autres fichiers de la suite tournent en même
     * temps et créent des PME (chacune naît avec sa licence). En lecture
     * validée, une licence née entre deux passages du robot était facturée
     * au troisième, et « aucun numéro tiré » tombait sans que ce fichier y
     * soit pour rien (CI de #269, 8 novembre 2026). Ce fichier juge SES
     * licences ; il ne voit plus que le monde tel qu'il était à son début.
     */
    await db.query("begin isolation level repeatable read");
    return await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function enPersonne(db: pg.PoolClient, id: string): Promise<void> {
  await db.query("reset role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
}

/**
 * Le robot de l'API, le jour `jour` ; la PME paie le jour même ce qu'il a rendu dû. Depuis
 * D7 (25 novembre 2026), le robot ne facture plus : il pose une demande à payer, et la
 * facture naît au paiement, datée du jour de la demande.
 */
async function passer(db: pg.PoolClient, jour: string): Promise<BilanDuJour> {
  const bilan = await passerSeul(db, jour);
  await payerLesDus(db);
  return bilan;
}

/** Le robot de l'API seul, le jour `jour`. */
async function passerSeul(db: pg.PoolClient, jour: string): Promise<BilanDuJour> {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claim.sub', '', true)");
  await db.query("set local role malica_api");
  const { rows } = await db.query<{ r: BilanDuJour }>(
    "select fabrique.facturation_du_jour($1::date) as r",
    [jour],
  );
  await db.query("reset role");
  return rows[0]!.r;
}

interface Socle {
  operateur: string;
  intrus: string;
}

async function socle(db: pg.PoolClient): Promise<Socle> {
  const [operateur, intrus] = [randomUUID(), randomUUID()];
  await personnesDEssai(db, operateur, intrus);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  const { rows: em } = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
     values ('pme', 'Emetteur d''essai', 'TN', 'TND', $1, $2) returning id`,
    [matriculeDEssai(), ADRESSE_D_ESSAI],
  );
  await db.query(
    `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
     values ($1, date '2026-01-01', $2) on conflict (valide_des) do nothing`,
    [em[0]!.id, operateur],
  );
  return { operateur, intrus };
}

/** La tour ouvre (ou coupe) un périmètre, sous l'opérateur. */
async function regler(
  db: pg.PoolClient,
  s: Socle,
  perimetre: "cabinets" | "pme",
  actif: boolean,
  rattrapage = 1,
) {
  await enPersonne(db, s.operateur);
  await db.query("select plateforme.facturation_auto_regler($1, $2, $3, $4)", [
    perimetre,
    actif,
    rattrapage,
    "Staging : essai de la facturation anniversaire",
  ]);
  await db.query("reset role");
}

interface Pme {
  titulaire: string;
  tenant: string;
  licence: string;
}

/** Une PME, son dirigeant titulaire, sa licence née le `depuis`, et `places` collaborateurs. */
async function unePme(db: pg.PoolClient, depuis: string, offre = "solo", places = 0): Promise<Pme> {
  const titulaire = randomUUID();
  await personnesDEssai(db, titulaire);
  await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
    titulaire,
    "Selim Ben Amor",
  ]);
  const { rows: o } = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
     values ('pme', 'PME anniversaire', 'TN', 'TND', $1, $2) returning id`,
    [matriculeDEssai(), ADRESSE_D_ESSAI],
  );
  const tenant = o[0]!.id;
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, titulaire],
  );
  const licence = randomUUID();
  await db.query(
    `insert into facturation.licences (id, titulaire, offre_code, offre_depuis)
     values ($1, $2, $3, $4::date)`,
    [licence, titulaire, offre, depuis],
  );
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [licence, tenant],
  );
  for (let i = 0; i < places; i++) await unePlace(db, tenant);
  return { titulaire, tenant, licence };
}

/** Une place de plus : un collaborateur entre dans la PME. */
async function unePlace(db: pg.PoolClient, tenant: string) {
  const qui = randomUUID();
  await personnesDEssai(db, qui);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
    [tenant, qui],
  );
}

/** Un cabinet paie la base de la licence (`offre`) depuis le `depuis` (D9). */
/**
 * Un cabinet qui paie depuis `depuis`. `acceptee` : il a accepté ce jour-là une société dont la
 * période est déjà payée ; sa prise en charge attend la frontière (R6, D4), le robot la pose.
 */
async function unCabinetPaie(
  db: pg.PoolClient,
  p: Pme,
  depuis: string,
  offre = "solo",
  acceptee = false,
) {
  const expert = randomUUID();
  await personnesDEssai(db, expert);
  const { rows: c } = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
     values ('cabinet', 'Cabinet du mois', 'TN', 'TND', $1, $2) returning id`,
    [matriculeDEssai(), ADRESSE_D_ESSAI],
  );
  const cabinet = c[0]!.id;
  await db.query(
    `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
     values ($1, $2, 'actif', $3::date)`,
    [p.tenant, cabinet, depuis],
  );
  await db.query(
    `insert into facturation.acces
       (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
        propose_le, propose_par, repondu_le, repondu_par, effet_du)
     values ($1, $2, 'cabinet', $3, $4, $5::date, $8, $5::date, $6, $5::date, $7,
             case when $8 = 'actif' then $5::date end)`,
    [
      p.tenant,
      p.licence,
      cabinet,
      offre,
      depuis,
      expert,
      p.titulaire,
      acceptee ? "accepte" : "actif",
    ],
  );
  return cabinet;
}

/** Le titulaire change d'offre, à la date `le`. */
async function changer(db: pg.PoolClient, p: Pme, offre: string, le: string) {
  // R2 (règle simple du 28 novembre 2026) : une montée se paie et la période repart ce jour-là ;
  // R3 : une descente ne se paie pas, elle prend effet à l'échéance.
  const { rows } = await db.query<{ monte: boolean }>(
    `select (ref.offre_a($2, $3::date)).rang > (ref.offre_a(c.offre_code, $3::date)).rang as monte
       from facturation.forfait_courant_v c where c.licence_id = $1`,
    [p.licence, offre, le],
  );
  if (rows[0]!.monte) {
    await monterLe(db, p, offre, le);
    return;
  }
  // Une descente se programme (jamais de facture ni d'avoir) ; redemander l'offre payée annule la descente.
  await enPersonne(db, p.titulaire);
  await db.query("select public.forfait_demander($1, $2)", [offre, p.tenant]);
  await db.query("reset role");
}

/** La valeur non utilisée d'une période (R2) : floor((2·P·r + n) / (2·n)), en millièmes, sur le BRUT. */
const vnu = (prixMensuel: number, restants: number, jours: number) => {
  const p = BigInt(Math.round(prixMensuel * 1000));
  return Number((2n * p * BigInt(restants) + BigInt(jours)) / (2n * BigInt(jours))) / 1000;
};

interface Facture {
  id: string;
  numero: string;
  nature: string;
  periode: string;
  emise_le: string;
  couvre_du: string;
  couvre_au: string;
  montant_ht: string;
  timbre: string;
  inclut_la_base: boolean;
  libelle: string;
}

/** Les factures du titulaire d'une licence, lues en administrateur. */
async function facturesDuTitulaire(db: pg.PoolClient, licence: string): Promise<Facture[]> {
  await db.query("reset role");
  const { rows } = await db.query<Facture>(
    `select f.id, f.numero, f.nature, f.periode::text, f.emise_le::text, f.couvre_du::text,
            f.couvre_au::text, f.montant_ht::text, f.timbre::text, f.inclut_la_base,
            (select string_agg(l.libelle, ' | ' order by l.ordinal)
               from facturation.facture_lignes l where l.facture_id = f.id) as libelle
       from facturation.factures f
      where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.avoir_de is null
      order by f.couvre_du, f.nature`,
    [licence],
  );
  return rows;
}

/** Le prix mensuel HT d'une offre, lu dans la grille (avec `places` en plus). */
async function prix(db: pg.PoolClient, offre: string, le: string, places = 0): Promise<number> {
  const { rows } = await db.query<{ p: string }>(
    `select (o.prix_mensuel_ht + o.prix_siege_sup * greatest(0, $3::int - o.sieges_inclus))::text as p
       from ref.offre_a($1, $2::date) o`,
    [offre, le, places],
  );
  return Number(rows[0]!.p);
}

/** Au millime, comme la base. */
const millimes = (n: number) => (Math.round(n * 1000) / 1000).toFixed(3);

const fenetre = (f: Facture) => [f.nature, f.couvre_du, f.couvre_au, f.emise_le];

/**
 * Le jour d'émission d'une facture payée le jour `jour` : elle naît au paiement (D7), et un
 * paiement ne se date pas avant l'horloge — un jour passé du robot se paie aujourd'hui.
 */
let AUJOURDHUI = "";
const paye = (jour: string) => (jour < AUJOURDHUI ? AUJOURDHUI : jour);

/** Décalage en mois (`M`) et en années (`AN`) des jours de calendrier de l'essai (voir l'en-tête). */
let MOIS = 0;
let ANNEES = 0;

/** `jour` + `n` mois, le jour du mois gardé (les jours de l'essai ne dépassent jamais 28, sauf le 31). */
const decaler = (jour: string, n: number): string => {
  const [a, m, j] = jour.split("-").map(Number) as [number, number, number];
  const i = a * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-${String(j).padStart(2, "0")}`;
};
const M = (jour: string) => decaler(jour, MOIS);
const AN = (jour: string) => decaler(jour, ANNEES * 12);

/** Le jour, au format de la facture (jj/mm/aaaa). */
const enFrancais = (jour: string) => jour.split("-").reverse().join("/");

/** Le nombre de jours entre deux jours, et celui d'un mois civil, lus au calendrier de la base. */
async function longueurs(db: pg.PoolClient, du: string, au: string, mois: string) {
  const { rows } = await db.query<{ periode: number; mois: number }>(
    `select ($2::date - $1::date)::int as periode,
            ((date_trunc('month', $3::date) + interval '1 month')::date - date_trunc('month', $3::date)::date)::int as mois`,
    [du, au, mois],
  );
  return rows[0]!;
}

describe("la PME paie d'avance, à sa date anniversaire", { skip: !ADMIN }, () => {
  before(async () => {
    const { rows } = await pool!.query<{ j: string }>(
      `select ((now() at time zone c.fuseau)::date)::text as j
         from ref.calendrier_juridiction c where c.jurisdiction = 'TN'`,
    );
    AUJOURDHUI = rows[0]!.j;
    const [a, m, j] = AUJOURDHUI.split("-").map(Number) as [number, number, number];
    // Le décalage en mois qui met aujourd'hui dans la période [20 novembre, 20 décembre) décalée.
    MOIS = Math.max(0, a * 12 + (m - 1) - (2026 * 12 + 10) - (j < 20 ? 1 : 0));
    // Le décalage en années qui met le 31 janvier de l'essai après aujourd'hui.
    ANNEES = Math.max(0, a - 2027 + (AUJOURDHUI >= `${a}-01-31` ? 1 : 0));
  });
  after(async () => {
    await pool?.end();
  });

  it("née le 20 novembre : facturée le 20 pour [20 nov., 20 déc.), rien le 1er, puis le 20 décembre", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const p = await unePme(db, M("2026-11-20"));
      await regler(db, s, "pme", true);

      const bilan = await passer(db, M("2026-11-20"));
      assert.equal(bilan.pme?.etat, "passee");
      const [f, ...autres] = await facturesDuTitulaire(db, p.licence);
      assert.equal(autres.length, 0);
      assert.deepEqual(fenetre(f!), [
        "base",
        M("2026-11-20"),
        M("2026-12-20"),
        paye(M("2026-11-20")),
      ]);
      assert.equal(f!.periode, M("2026-11-01"), "la période dit le mois de la facture");
      assert.equal(
        f!.montant_ht,
        millimes(await prix(db, "solo", M("2026-11-20"))),
        "sans prorata",
      );
      assert.ok(Number(f!.timbre) > 0, "le timbre vient du pack de l'émetteur");
      assert.ok(f!.inclut_la_base, "la PME paie aussi la base : aucun cabinet ne la paie");
      assert.ok(
        f!.libelle.includes(`du ${enFrancais(M("2026-11-20"))} au ${enFrancais(M("2026-12-19"))}`),
        f!.libelle,
      );
      assert.ok(!f!.libelle.includes("jours)"), "une période entière ne se dit pas au prorata");

      await passer(db, M("2026-12-01"));
      assert.equal((await facturesDuTitulaire(db, p.licence)).length, 1, "rien le 1er décembre");

      await passer(db, M("2026-12-20"));
      const toutes = await facturesDuTitulaire(db, p.licence);
      assert.deepEqual(toutes.map(fenetre), [
        ["base", M("2026-11-20"), M("2026-12-20"), paye(M("2026-11-20"))],
        ["base", M("2026-12-20"), M("2027-01-20"), M("2026-12-20")],
      ]);
    });
  });

  it("née un 31 : le dernier jour des mois courts, puis le 31 revient", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const p = await unePme(db, AN("2027-01-31"));
      await regler(db, s, "pme", true);
      // Le dernier jour de février de l'année décalée (le 28, ou le 29 d'une année bissextile).
      const { rows: f } = await db.query<{ dernier: string }>(
        "select (date_trunc('month', $1::date) + interval '1 month' - interval '1 day')::date::text as dernier",
        [AN("2027-02-01")],
      );
      const fevrier = f[0]!.dernier;
      for (const jour of [
        AN("2027-01-31"),
        AN("2027-02-27"),
        fevrier,
        AN("2027-03-30"),
        AN("2027-03-31"),
      ]) {
        await passer(db, jour);
      }
      assert.deepEqual((await facturesDuTitulaire(db, p.licence)).map(fenetre), [
        ["base", AN("2027-01-31"), fevrier, AN("2027-01-31")],
        ["base", fevrier, AN("2027-03-31"), fevrier],
        ["base", AN("2027-03-31"), AN("2027-04-30"), AN("2027-03-31")],
      ]);
      // Une année bissextile : le 29 février.
      const { rows } = await db.query<{ debut: string; fin: string }>(
        `select debut::text, fin::text from facturation.echeance_de('2028-01-31', '2028-02-29')`,
      );
      assert.deepEqual(rows[0], { debut: "2028-02-29", fin: "2028-03-31" });
    });
  });

  it("un paiement tardif repart d'une période neuve ancrée au jour de paiement (né un 31, vu le 30 mars, D2)", async () => {
    await aBlanc(async (db) => {
      // Relevé de revue (#228) : 30 mars - 1 mois = 28 février, qui ramenait
      // le plancher à [28 févr., 31 mars) et sautait [31 janv., 28 févr.).
      const s = await socle(db);
      const p = await unePme(db, AN("2027-01-31"));
      await regler(db, s, "pme", true, 2);
      await passer(db, AN("2027-03-30"));
      // Règle simple du 28 novembre 2026, D2 : un paiement tardif ouvre une période NEUVE ancrée
      // au jour où il se fait. Plus de rattrapage des échéances manquées : un jour non servi ne se
      // facture jamais, aucun jour n'est couvert deux fois (la TVA est celle du jour de départ, R5).
      assert.deepEqual((await facturesDuTitulaire(db, p.licence)).map(fenetre), [
        ["base", AN("2027-03-30"), AN("2027-04-30"), AN("2027-03-30")],
      ]);
    });
  });

  it("une montée le 5 décembre : la période repart ce jour-là, un cycle neuf moins la valeur non utilisée (R2)", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const p = await unePme(db, M("2026-11-20"));
      await regler(db, s, "pme", true);
      await passer(db, M("2026-11-20"));
      await changer(db, p, "team", M("2026-12-05"));
      await passer(db, M("2026-12-05"));

      // R2 : UNE facture, UN timbre ; la facture du 20 novembre reste intacte (R7), la déduction est
      // une LIGNE de la facture neuve. L'ancienne période s'arrête le jour du devis, la neuve court un cycle.
      const [base, montee, ...autres] = await facturesDuTitulaire(db, p.licence);
      assert.equal(autres.length, 0, "ni double facture ni avoir");
      assert.deepEqual(fenetre(base!), [
        "base",
        M("2026-11-20"),
        M("2026-12-20"),
        paye(M("2026-11-20")),
      ]);
      assert.deepEqual(fenetre(montee!), [
        "montee",
        M("2026-12-05"),
        M("2027-01-05"),
        paye(M("2026-12-05")),
      ]);
      const solo = await prix(db, "solo", M("2026-11-20"));
      const team = await prix(db, "team", M("2026-12-05"));
      // La valeur non utilisée : les jours restants de la période du 20 sur sa longueur, lus au calendrier.
      const L = await longueurs(db, M("2026-11-20"), M("2026-12-20"), M("2026-11-01"));
      const restants = (await longueurs(db, M("2026-12-05"), M("2026-12-20"), M("2026-11-01")))
        .periode;
      const deduit = vnu(solo, restants, L.periode);
      assert.equal(
        montee!.montant_ht,
        millimes(team - deduit),
        "un cycle d'Équipe moins la VNU des jours restants",
      );
      assert.ok(montee!.libelle.includes("|"), "la déduction est une ligne de la facture");
      assert.notEqual(montee!.numero, base!.numero);

      // Le 20 décembre, plus rien n'est dû : la période neuve court jusqu'au 5 janvier.
      await passer(db, M("2026-12-20"));
      assert.equal(
        (await facturesDuTitulaire(db, p.licence)).length,
        2,
        "aucun jour couvert deux fois",
      );
      await passer(db, M("2027-01-05"));
      const toutes = await facturesDuTitulaire(db, p.licence);
      assert.equal(toutes.length, 3);
      assert.deepEqual(fenetre(toutes[2]!), [
        "base",
        M("2027-01-05"),
        M("2027-02-05"),
        M("2027-01-05"),
      ]);
      assert.equal(toutes[2]!.montant_ht, millimes(await prix(db, "team", M("2027-01-05"))));
    });
  });

  it("une place de plus en cours de période : la période repart ce jour-là au nouveau prix (R2)", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const { rows: inclus } = await db.query<{ n: number }>(
        "select (ref.offre_a('team', $1::date)).sieges_inclus::int as n",
        [M("2026-11-20")],
      );
      const places = inclus[0]!.n;
      const p = await unePme(db, M("2026-11-20"), "team", places);
      await regler(db, s, "pme", true);
      await passer(db, M("2026-11-20"));
      await unePlace(db, p.tenant);
      await passer(db, M("2026-12-05"));

      const [base, montee, ...autres] = await facturesDuTitulaire(db, p.licence);
      assert.equal(autres.length, 0);
      assert.equal(base!.montant_ht, millimes(await prix(db, "team", M("2026-11-20"), places)));
      const avant = await prix(db, "team", M("2026-11-20"), places);
      const apres = await prix(db, "team", M("2026-11-20"), places + 1);
      assert.ok(apres > avant, "la grille fait payer la place de plus");
      assert.equal(montee!.nature, "montee");
      assert.equal(montee!.couvre_du, M("2026-12-05"));
      assert.equal(
        montee!.montant_ht,
        millimes(
          apres -
            vnu(
              avant,
              (await longueurs(db, M("2026-12-05"), M("2026-12-20"), M("2026-11-01"))).periode,
              (await longueurs(db, M("2026-11-20"), M("2026-12-20"), M("2026-11-01"))).periode,
            ),
        ),
        "un cycle au nouveau prix, moins la valeur non utilisée de l'ancien",
      );
    });
  });

  it("une descente le 5 décembre : rien de rendu, l'échéance du 20 au prix plus bas", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const p = await unePme(db, M("2026-11-20"), "team");
      await regler(db, s, "pme", true);
      await passer(db, M("2026-11-20"));
      await changer(db, p, "solo", M("2026-12-05"));
      await passer(db, M("2026-12-05"));

      const apres = await facturesDuTitulaire(db, p.licence);
      assert.equal(apres.length, 1, "ni complément ni avoir : la période facturée reste due");
      const { rows: avoirs } = await db.query(
        "select 1 from facturation.factures where licence_id = $1 and avoir_de is not null",
        [p.licence],
      );
      assert.equal(avoirs.length, 0);

      // Remonter dans la même période ne refacture rien : elle est déjà payée au prix haut.
      await changer(db, p, "team", M("2026-12-10"));
      await passer(db, M("2026-12-10"));
      assert.equal((await facturesDuTitulaire(db, p.licence)).length, 1);
      await changer(db, p, "solo", M("2026-12-12"));

      await passer(db, M("2026-12-20"));
      const toutes = await facturesDuTitulaire(db, p.licence);
      assert.equal(toutes.length, 2);
      assert.equal(toutes[1]!.montant_ht, millimes(await prix(db, "solo", M("2026-12-12"))));
    });
  });

  it("deux payeurs : le cabinet a la base au mois, la PME son complément le 10 décembre, puis le 10 janvier", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const p = await unePme(db, M("2026-11-20"));
      const cabinet = await unCabinetPaie(db, p, M("2026-11-20"));
      await regler(db, s, "cabinets", true);
      await regler(db, s, "pme", true);

      await passer(db, M("2026-11-20"));
      assert.deepEqual(await facturesDuTitulaire(db, p.licence), [], "le cabinet paie tout");

      await changer(db, p, "team", M("2026-12-10"));
      await passer(db, M("2026-12-10"));
      const base = await prix(db, "solo", M("2026-11-20"));
      const ecart = (await prix(db, "team", M("2026-12-10"))) - base;
      const [c, ...autres] = await facturesDuTitulaire(db, p.licence);
      assert.equal(autres.length, 0);
      // R2 : la PME n'a aucune période à elle (le cabinet paie la base) : sa montée ouvre sa première
      // période, un cycle de l'écart, sans rien déduire (aucune valeur non utilisée de son côté).
      assert.deepEqual(fenetre(c!), [
        "base",
        M("2026-12-10"),
        M("2027-01-10"),
        paye(M("2026-12-10")),
      ]);
      assert.equal(c!.montant_ht, millimes(ecart), "l'écart d'une période entière");
      assert.equal(c!.inclut_la_base, false, "la base reste au cabinet");

      // Le cabinet : décembre, à terme échu, la base seule, au prix public.
      const jan = await passer(db, M("2027-01-01"));
      assert.equal(jan.cabinets?.etat, "passee");
      const { rows: duCabinet } = await db.query<{
        periode: string;
        montant_ht: string;
        n: number;
      }>(
        // D8 : le mois de la comptabilité se dit par un relevé ; sa facture naît au paiement.
        `select f.periode::text, f.montant_ht::text,
                (select count(*)::int from facturation.releve_lignes l where l.releve_id = f.id) as n
           from facturation.releves_cabinet f
          where f.cabinet_id = $1 order by f.periode`,
        [cabinet],
      );
      // Novembre au prorata : du 20 à la fin du mois, sur la longueur du mois (lue au calendrier).
      const premier = await longueurs(db, M("2026-11-20"), M("2026-12-20"), M("2026-11-01"));
      assert.deepEqual(
        duCabinet.map((f) => [f.periode, f.montant_ht, f.n]),
        [
          [M("2026-11-01"), millimes((base * (premier.mois - 19)) / premier.mois), 1],
          [M("2026-12-01"), millimes(base), 1],
        ],
        "novembre au prorata (passé le 10 décembre), décembre entier : la base seule, rien de la montée",
      );
      assert.equal((await facturesDuTitulaire(db, p.licence)).length, 1, "rien pour la PME le 1er");

      await passer(db, M("2027-01-10"));
      const toutes = await facturesDuTitulaire(db, p.licence);
      assert.deepEqual(fenetre(toutes[1]!), [
        "base",
        M("2027-01-10"),
        M("2027-02-10"),
        M("2027-01-10"),
      ]);
      assert.equal(toutes[1]!.montant_ht, millimes(ecart));
    });
  });

  it("une PME qui passe au cabinet en cours de période : le cabinet ne reprend qu'après ce qu'elle a payé d'avance", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const p = await unePme(db, M("2026-11-20"), "team");
      await regler(db, s, "cabinets", true);
      await regler(db, s, "pme", true);
      await passer(db, M("2026-11-20"));
      const cabinet = await unCabinetPaie(db, p, M("2026-12-05"), "solo", true);
      await passer(db, M("2026-12-05"));
      assert.equal((await facturesDuTitulaire(db, p.licence)).length, 1, "aucun complément");

      await passer(db, M("2026-12-20"));
      await passer(db, M("2027-01-01"));
      const base = await prix(db, "solo", M("2026-12-05"));
      const team = await prix(db, "team", M("2026-11-20"));
      const { rows } = await db.query<{ montant_ht: string; libelle: string }>(
        `select f.montant_ht::text, l.libelle
           from facturation.releves_cabinet f join facturation.releve_lignes l on l.releve_id = f.id
          where f.cabinet_id = $1 and f.periode = $2::date`,
        [cabinet, M("2026-12-01")],
      );
      assert.equal(rows.length, 1);
      const decembre = await longueurs(db, M("2026-12-20"), M("2027-01-20"), M("2026-12-01"));
      const jours = decembre.mois - 19;
      assert.equal(
        rows[0]!.montant_ht,
        millimes((base * jours) / decembre.mois),
        "du 20 à la fin du mois",
      );
      assert.ok(rows[0]!.libelle.includes(`(${jours}/${decembre.mois} jours)`), rows[0]!.libelle);

      const toutes = await facturesDuTitulaire(db, p.licence);
      assert.deepEqual(fenetre(toutes[1]!), [
        "base",
        M("2026-12-20"),
        M("2027-01-20"),
        M("2026-12-20"),
      ]);
      assert.equal(toutes[1]!.montant_ht, millimes(team - base), "la PME ne paie plus que l'écart");
      assert.equal(toutes[1]!.inclut_la_base, false);
    });
  });

  it("trois passages le même jour : aucun doublon, aucun numéro tiré par le robot", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const p = await unePme(db, M("2026-11-20"));
      await regler(db, s, "pme", true);
      assert.equal((await passer(db, M("2026-11-20"))).pme?.etat, "passee");
      assert.equal((await passer(db, M("2026-11-20"))).pme?.etat, "deja_passee");

      await regler(db, s, "pme", true);
      const { rows: avant } = await db.query<{ n: string }>(
        "select coalesce(sum(dernier), 0)::text as n from facturation.compteurs_factures",
      );
      const troisieme = await passer(db, M("2026-11-20"));
      assert.equal(troisieme.pme?.etat, "passee");
      assert.equal(troisieme.pme?.emises, 0, "rien de neuf : aucune facture, aucun numéro");
      const { rows: apres } = await db.query<{ n: string }>(
        "select coalesce(sum(dernier), 0)::text as n from facturation.compteurs_factures",
      );
      assert.equal(apres[0]!.n, avant[0]!.n);
      assert.equal((await facturesDuTitulaire(db, p.licence)).length, 1);
    });
  });

  it("les périmètres sont indépendants : PME coupée, le cabinet a son relevé seul ; et l'inverse", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const seule = await unePme(db, M("2026-12-01"));
      // Elle existe depuis sa naissance : le retard de D2 se compte depuis le plus tard de la naissance
      // et de l'inscription. Inscrite aujourd'hui, elle ne serait en retard qu'à partir d'aujourd'hui
      // + le délai, et le 2 janvier décalé tombe dans ce délai quand l'essai tourne autour du 19.
      await db.query(
        `update facturation.licences
            set created_at = ($2::date)::timestamp at time zone plateforme.fuseau_de_la_plateforme()
          where id = $1`,
        [seule.licence, M("2026-12-01")],
      );
      const p = await unePme(db, M("2026-11-20"));
      const cabinet = await unCabinetPaie(db, p, M("2026-11-20"));
      await regler(db, s, "cabinets", true);

      const j1 = await passer(db, M("2027-01-01"));
      assert.equal(j1.pme?.etat, "coupee");
      assert.equal(j1.cabinets?.etat, "passee");
      assert.deepEqual(await facturesDuTitulaire(db, seule.licence), []);
      const { rows: c1 } = await db.query(
        "select 1 from facturation.releves_cabinet where cabinet_id = $1",
        [cabinet],
      );
      assert.equal(c1.length, 1, "son relevé du mois (D8)");

      await regler(db, s, "cabinets", false);
      await regler(db, s, "pme", true);
      const j2 = await passerSeul(db, M("2027-01-02"));
      // Antidatée, elle échappe à `payerLesDus` (qui ne paie que les licences nées dans l'essai) :
      // son titulaire paie sa demande lui-même, le jour même.
      const { rows: due } = await db.query<{ paiement: string }>(
        "select paiement_id as paiement from facturation.demande_due_ouverte($1)",
        [seule.licence],
      );
      assert.equal(due.length, 1, "le passage du 2 janvier lui a posé une demande");
      await payerEnLigne(db, seule.titulaire, due[0]!.paiement);
      await payerLesDus(db);
      assert.equal(j2.cabinets?.etat, "coupee");
      assert.equal(j2.pme?.etat, "passee");
      assert.deepEqual((await facturesDuTitulaire(db, seule.licence)).map(fenetre), [
        // D2 : née le 1er décembre sans avoir payé, vue le 2 janvier, elle repart d'une période neuve.
        ["base", M("2027-01-02"), M("2027-02-02"), M("2027-01-02")],
      ]);

      // La tour voit les deux périmètres, chacun sa décision et son passage.
      await enPersonne(db, s.operateur);
      const { rows: etat } = await db.query<{
        r: Record<"cabinets" | "pme", { reglage: { actif: boolean }; dernier: { jour: string } }>;
      }>("select plateforme.facturation_auto_etat() as r");
      assert.equal(etat[0]!.r.cabinets.reglage.actif, false);
      assert.equal(etat[0]!.r.cabinets.dernier.jour, M("2027-01-01"));
      assert.equal(etat[0]!.r.pme.reglage.actif, true);
      assert.equal(etat[0]!.r.pme.dernier.jour, M("2027-01-02"));
    });
  });

  it("le jour même, sans le robot : la souscription est due, la montée paie son complément", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await db.query("select set_config('TimeZone', plateforme.fuseau_de_la_plateforme(), true)");
      const { rows: j } = await db.query<{ jour: string }>("select current_date::text as jour");
      const jour = j[0]!.jour;
      await regler(db, s, "pme", true);
      const p = await unePme(db, jour);
      // La validation de la transaction : les déclencheurs différés passent.
      await db.query("set constraints all immediate");
      assert.deepEqual(
        await facturesDuTitulaire(db, p.licence),
        [],
        "rien n'est facturé avant le paiement",
      );
      await payerLesDus(db);
      const [f, ...autres] = await facturesDuTitulaire(db, p.licence);
      assert.equal(autres.length, 0);
      assert.equal(f!.nature, "base");
      assert.equal(f!.couvre_du, jour);
      assert.equal(f!.emise_le, jour);
      await db.query("set constraints all deferred");

      await enPersonne(db, p.titulaire);
      const { rows: paye } = await db.query<{
        p: { paiement_id: string; montant_ttc: string; objet: string } | null;
      }>("select (public.forfait_demander('team', $1) -> 'paiement') as p", [p.tenant]);
      await db.query("reset role");
      assert.equal(paye[0]!.p!.objet, "montee_demandee", "la montée est due, pas facturée (R1)");
      assert.deepEqual(
        (await facturesDuTitulaire(db, p.licence)).map((x) => x.nature),
        ["base"],
      );

      await payerEnLigne(db, p.titulaire, paye[0]!.p!.paiement_id);
      await db.query("set constraints all immediate");
      const toutes = await facturesDuTitulaire(db, p.licence);
      assert.deepEqual(
        toutes.map((x) => x.nature),
        ["base", "montee"],
      );
      const { rows: ttc } = await db.query<{ t: string }>(
        "select montant_ttc::text as t from facturation.factures where id = $1",
        [toutes[1]!.id],
      );
      assert.equal(
        Number(ttc[0]!.t),
        Number(paye[0]!.p!.montant_ttc),
        "la facture vaut le paiement",
      );
      assert.equal(await resteDu(db, toutes[1]!.id), 0, "la facture de montée naît réglée");
      const { rows: acomptes } = await db.query(
        "select 1 from facturation.paiements_en_ligne where licence_id = $1 and objet = 'montee'",
        [p.licence],
      );
      assert.equal(acomptes.length, 0, "aucun acompte de montée, périmètre ouvert");
      await enPersonne(db, p.titulaire);
      const { rows: mes } = await db.query("select numero from public.mes_factures()");
      await db.query("reset role");
      assert.equal(mes.length, 2, "les deux factures, réglées");
    });
  });

  // Payer d'abord, partout (22 novembre 2026) : sous la facturation immédiate, la montée par la
  // porte du produit paie le complément du jour AVANT de s'ouvrir ; au paiement, la facture
  // complémentaire s'émet et l'acompte s'y impute — elle ne reste pas due une seconde fois.
  it("payer d'abord : le complément se paie, puis l'offre s'ouvre et la facture est soldée", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await db.query("select set_config('TimeZone', plateforme.fuseau_de_la_plateforme(), true)");
      const { rows: j } = await db.query<{ jour: string }>("select current_date::text as jour");
      await regler(db, s, "pme", true);
      const p = await unePme(db, j[0]!.jour);
      await db.query("set constraints all immediate");
      await payerLesDus(db);
      await db.query("set constraints all deferred");

      await enPersonne(db, p.titulaire);
      const { rows: d } = await db.query<{ devis: { a_regler_ttc: number } }>(
        "select public.montee_devis('team', $1) as devis",
        [p.tenant],
      );
      const { rows: r } = await db.query<{
        r: {
          change: boolean;
          paiement: { paiement_id: string; objet: string; montant_ttc: string };
        };
      }>("select public.forfait_demander('team', $1) as r", [p.tenant]);
      await db.query("reset role");
      assert.equal(r[0]!.r.change, false);
      assert.equal(r[0]!.r.paiement.objet, "montee_demandee");
      assert.equal(Number(r[0]!.r.paiement.montant_ttc), Number(d[0]!.devis.a_regler_ttc));
      assert.deepEqual(
        (await facturesDuTitulaire(db, p.licence)).map((x) => x.nature),
        ["base"],
        "rien n'est facturé avant le paiement",
      );

      await enPersonne(db, p.titulaire);
      const id = r[0]!.r.paiement.paiement_id;
      await db.query(
        "with cgv as (select public.paiement_cgv_accepter($1, (plateforme.cgv_en_vigueur()).id)) select public.paiement_inscrire($1, 'lien_cree', 'clictopay', 'REF-0', 'https://test.clictopay.com/pay/REF-0', '{}', 'visa') from cgv",
        [id],
      );
      await constaterLArgent(db, id, "REF-0");
      await db.query("reset role");
      await db.query("set constraints all immediate");

      const { rows: f } = await db.query<{ offre_code: string }>(
        "select offre_code from facturation.forfait_courant_v where licence_id = $1",
        [p.licence],
      );
      assert.equal(f[0]!.offre_code, "team", "payée, la montée s'ouvre");
      const toutes = await facturesDuTitulaire(db, p.licence);
      assert.deepEqual(
        toutes.map((x) => x.nature),
        ["base", "montee"],
      );
      const { rows: du } = await db.query<{ reste: string }>(
        "select reste_du::text as reste from facturation.encours_v where facture_id = $1",
        [toutes[1]!.id],
      );
      assert.equal(Number(du[0]!.reste), 0, "le complément est soldé par l'acompte payé d'abord");
    });
  });

  it("un « payé » du simulateur n'ouvre pas la montée : aucun argent n'est entré", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await db.query("select set_config('TimeZone', plateforme.fuseau_de_la_plateforme(), true)");
      const { rows: j } = await db.query<{ jour: string }>("select current_date::text as jour");
      await regler(db, s, "pme", true);
      const p = await unePme(db, j[0]!.jour);
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");

      await enPersonne(db, p.titulaire);
      const { rows: r } = await db.query<{ r: { paiement: { paiement_id: string } } }>(
        "select public.forfait_demander('team', $1) as r",
        [p.tenant],
      );
      const id = r[0]!.r.paiement.paiement_id;
      await db.query("select set_config('malica.paiement_simulateur', 'oui', true)");
      await db.query(
        "with cgv as (select public.paiement_cgv_accepter($1, (plateforme.cgv_en_vigueur()).id)) select public.paiement_inscrire($1, 'lien_cree', 'simulateur', 'sim-1', 'https://staging.exemple.tn/?simulateur=1', '{}', 'visa') from cgv",
        [id],
      );
      await db.query("select public.paiement_inscrire($1, 'paye', 'simulateur', 'sim-1')", [id]);
      await db.query("reset role");
      await db.query("set constraints all immediate");

      const { rows: f } = await db.query<{ offre_code: string }>(
        "select offre_code from facturation.forfait_courant_v where licence_id = $1",
        [p.licence],
      );
      assert.notEqual(f[0]!.offre_code, "team", "l'offre supérieure ne s'ouvre pas sans argent");
    });
  });

  it("l'année repart le jour où elle se paie (D5), s'y facture une fois, d'avance, moins la valeur non utilisée", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await db.query("select set_config('TimeZone', plateforme.fuseau_de_la_plateforme(), true)");
      const { rows: j } = await db.query<{ jour: string }>("select current_date::text as jour");
      await regler(db, s, "pme", true);
      const p = await unePme(db, j[0]!.jour);
      await db.query("set constraints all immediate");
      await payerLesDus(db);
      const [premiere] = await facturesDuTitulaire(db, p.licence);
      assert.ok(premiere, "la souscription a sa facture le jour même, à son paiement");

      await enPersonne(db, p.titulaire);
      const { rows: m } = await db.query<{
        r: { ferme: string | null; proposition: { du: string; ttc: string } };
      }>("select public.mon_annuel($1) as r", [p.tenant]);
      assert.equal(m[0]!.r.ferme, null);
      // D5 : passer à l'annuel en cours de période est une montée ; l'année repart aujourd'hui.
      assert.equal(m[0]!.r.proposition.du, j[0]!.jour, "l'année repart le jour de la demande");
      const { rows: dem } = await db.query<{ r: { paiement: string } }>(
        "select public.annuel_souscrire($1) as r",
        [p.tenant],
      );
      await db.query("reset role");
      await payerEnLigne(db, p.titulaire, dem[0]!.r.paiement);
      await db.query("set constraints all immediate");

      const [, annee, ...autres] = await facturesDuTitulaire(db, p.licence);
      assert.equal(autres.length, 0, "une seule facture de plus, un seul timbre");
      assert.equal(annee!.nature, "montee");
      assert.equal(annee!.emise_le, j[0]!.jour);
      assert.equal(annee!.couvre_du, j[0]!.jour);
      assert.match(annee!.libelle, /Abonnement annuel Solo — du /);
      const { rows: an } = await db.query<{ ttc: string }>(
        "select montant_ttc::text as ttc from facturation.factures where id = $1",
        [annee!.id],
      );
      assert.equal(
        Number(an[0]!.ttc),
        Number(m[0]!.r.proposition.ttc),
        "ce qui s'affiche est ce qui se paie",
      );
      assert.equal(await resteDu(db, annee!.id), 0, "née réglée");

      // L'échéance du mois suivant ne facture plus rien : l'année couvre ces jours-là.
      await passer(db, annee!.couvre_du.replace(/-\d\d$/, "-28"));
      assert.equal((await facturesDuTitulaire(db, p.licence)).length, 2);
    });
  });

  it("seule la plateforme règle les périmètres ; seuls le robot et la base émettent", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const p = await unePme(db, M("2026-11-20"));
      const refuse = async (sql: string, args: unknown[], motif: RegExp) => {
        await db.query("savepoint essai");
        await assert.rejects(db.query(sql, args), motif);
        await db.query("rollback to savepoint essai");
      };
      for (const qui of [s.intrus, p.titulaire]) {
        await enPersonne(db, qui);
        await refuse(
          "select plateforme.facturation_auto_regler('pme', true, 1, 'je me facture')",
          [],
          /refus\.reserve\.plateforme$/,
        );
        await refuse(
          "select plateforme.facturation_auto_etat()",
          [],
          /refus\.reserve\.plateforme$/,
        );
        await refuse(
          "select fabrique.facturation_du_jour($1::date)",
          [M("2026-11-20")],
          /permission denied/,
        );
        await refuse(
          "select facturation.du_a_payer($1, $3::date, $2)",
          [p.licence, qui, M("2026-11-20")],
          /permission denied/,
        );
        await refuse(
          "select facturation.facturer_sur_le_champ($1, null)",
          [p.licence],
          /permission denied/,
        );
        await refuse(
          "select facturation.periode_ouvrir($1, '{}'::jsonb, null, $3::date, $2)",
          [p.licence, qui, M("2026-11-20")],
          /permission denied/,
        );
        await refuse("update facturation.factures set nature = 'montee'", [], /permission denied/);
      }

      await enPersonne(db, s.operateur);
      await refuse(
        "select plateforme.facturation_auto_regler('tout', true, 1, 'un troisième')",
        [],
        /refus\.facturation_auto\.perimetre_inconnu$/,
      );
      await refuse(
        "select fabrique.facturation_des_pme($1::date)",
        [M("2026-11-20")],
        /permission denied/,
      );

      await db.query("reset role");
      await db.query("set local role malica_api");
      await refuse(
        "select plateforme.facturation_auto_regler('pme', true, 1, 'le robot s''ouvre')",
        [],
        /permission denied/,
      );
      await db.query("reset role");
      const { rows } = await db.query<{ r: BilanDuJour }>(
        "select fabrique.facturation_du_jour($1::date) as r",
        [M("2026-11-20")],
      );
      assert.equal(rows[0]!.r.etat, "coupee", "les deux périmètres sont restés coupés");
    });
  });
});
