/**
 * Le décor des épreuves de la facturation d'avance (périmètre « PME » ouvert) : un émetteur,
 * un opérateur, une PME et sa licence née à une date donnée, le robot du jour, les gestes du
 * titulaire (devis, demande, paiement confirmé). Partagé par les épreuves de la recette Flouci
 * du 24 novembre 2026 — la montée chiffrée, les CGV, le reçu de paiement — pour qu'aucune ne
 * recopie l'autre.
 */
import { randomUUID } from "node:crypto";

import pg from "pg";

import { ClientEnFile } from "../client-en-file.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { payerEnLigne, payerLesDus, uneOrganisation } from "./decor-de-facture.ts";
import { ouvrirLOffre } from "./ouvrir-une-offre.ts";

export { payerLesDus };

import type { BilanDuJour } from "./demarrer-la-facturation.ts";

export const ADMIN = process.env["DATABASE_URL_ADMIN"];
export const pool = ADMIN
  ? new pg.Pool({ Client: ClientEnFile, connectionString: ADMIN, max: 1 })
  : null;

/** Exécute `corps` dans une transaction qu'on annule toujours. */
export async function aBlanc<T>(corps: (db: pg.PoolClient) => Promise<T>): Promise<T> {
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

export async function enPersonne(db: pg.PoolClient, id: string): Promise<void> {
  await db.query("reset role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
}

/** Le robot de l'API, le jour `jour`. */
export async function passer(db: pg.PoolClient, jour: string): Promise<BilanDuJour> {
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

export interface Socle {
  operateur: string;
  intrus: string;
}

export async function socle(db: pg.PoolClient): Promise<Socle> {
  const [operateur, intrus] = [randomUUID(), randomUUID()];
  await personnesDEssai(db, operateur, intrus);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  const { rows: designe } = await db.query(
    "select 1 from facturation.emetteurs where valide_des = date '2026-01-01'",
  );
  if (designe.length === 0) {
    const emetteur = await uneOrganisation(db, "pme", "Emetteur d'essai");
    await db.query(
      `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
       values ($1, date '2026-01-01', $2)`,
      [emetteur, operateur],
    );
  }
  return { operateur, intrus };
}

/** La tour ouvre (ou coupe) un périmètre, sous l'opérateur. */
export async function regler(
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

export interface Pme {
  titulaire: string;
  tenant: string;
  licence: string;
}

/** Une société et son dirigeant titulaire : la licence née le `depuis`, sur `offre` (une société sans licence est bloquée). */
export async function licencier(
  db: pg.PoolClient,
  tenant: string,
  titulaire: string,
  depuis: string,
  offre = "solo",
): Promise<string> {
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant') on conflict do nothing",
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
  return licence;
}

/** Une PME, son dirigeant titulaire, sa licence née le `depuis`, et `places` collaborateurs. */
export async function unePme(
  db: pg.PoolClient,
  depuis: string,
  offre = "solo",
  places = 0,
): Promise<Pme> {
  const titulaire = randomUUID();
  await personnesDEssai(db, titulaire);
  await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
    titulaire,
    "Selim Ben Amor",
  ]);
  const tenant = await uneOrganisation(db, "pme", "PME anniversaire");
  const licence = await licencier(db, tenant, titulaire, depuis, offre);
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

/** Le titulaire change d'offre, à la date `le`. */
export async function changer(db: pg.PoolClient, p: Pme, offre: string, le: string) {
  await ouvrirLOffre(db, p.titulaire, p.tenant, offre, le);
}

export interface Facture {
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
export async function facturesDuTitulaire(db: pg.PoolClient, licence: string): Promise<Facture[]> {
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
export async function prix(
  db: pg.PoolClient,
  offre: string,
  le: string,
  places = 0,
): Promise<number> {
  const { rows } = await db.query<{ p: string }>(
    `select (o.prix_mensuel_ht + o.prix_siege_sup * greatest(0, $3::int - o.sieges_inclus))::text as p
       from ref.offre_a($1, $2::date) o`,
    [offre, le, places],
  );
  return Number(rows[0]!.p);
}

/** Le jour de la plateforme, dans le fuseau de la transaction, décalé de `d` jours. */
export async function jourDe(db: pg.PoolClient, d = 0): Promise<string> {
  await db.query("select set_config('TimeZone', plateforme.fuseau_de_la_plateforme(), true)");
  const { rows } = await db.query<{ j: string }>("select (current_date + $1::int)::text as j", [d]);
  return rows[0]!.j;
}

export interface Devis {
  rien_a_regler: boolean;
  a_regler_ttc: number | null;
  au: string | null;
}
export interface Demande {
  change: boolean;
  paiement: { paiement_id: string; montant_ttc: string } | null;
  descente?: { offre: string; le: string } | { annulee: true; offre: string };
}

export async function devis(db: pg.PoolClient, p: Pme, offre: string): Promise<Devis> {
  await enPersonne(db, p.titulaire);
  const { rows } = await db.query<{ d: Devis }>("select public.montee_devis($1, $2) as d", [
    offre,
    p.tenant,
  ]);
  await db.query("reset role");
  return rows[0]!.d;
}

export async function demander(db: pg.PoolClient, p: Pme, offre: string): Promise<Demande> {
  await enPersonne(db, p.titulaire);
  const { rows } = await db.query<{ r: Demande }>("select public.forfait_demander($1, $2) as r", [
    offre,
    p.tenant,
  ]);
  await db.query("reset role");
  return rows[0]!.r;
}

/**
 * Pose le jour de la plateforme à `jour` le temps de `geste`, puis rétablit les fonctions d'origine.
 *
 * Pourquoi : la base ne lit l'heure que par `now()`, qu'un test ne peut pas avancer. Un geste du
 * client (réactivation, descente, montée) a lieu « ce jour » ; pour le jouer à une date littérale
 * de l'épreuve, sans dépendre du jour où elle tourne, on remplace les deux lectures du jour de la
 * plateforme : `facturation.jour_de_la_plateforme()` et `plateforme.jour_de_la_plateforme()`
 * (deux points de lecture que le moteur garde, tous deux nommés ici). Le remplacement est local à
 * la transaction du cas (elle est annulée avec lui) ; les définitions d'origine sont relues dans le
 * catalogue, jamais recopiées, puis rejouées. Tout le reste du moteur est celui qui tourne. LIMITE
 * dite : un moteur qui lirait `now()` ou `current_date` directement, au lieu du jour de la
 * plateforme, échapperait à ce décalage.
 */
const LECTURES_DU_JOUR = [
  "facturation.jour_de_la_plateforme()",
  "plateforme.jour_de_la_plateforme()",
] as const;

export async function auJourDeLaPlateforme<T>(
  db: pg.PoolClient,
  jour: string,
  geste: () => Promise<T>,
): Promise<T> {
  await db.query("reset role");
  const origines: string[] = [];
  for (const f of LECTURES_DU_JOUR) {
    const { rows } = await db.query<{ def: string }>(
      "select pg_get_functiondef($1::regprocedure) as def",
      [f],
    );
    const def = rows[0]!.def;
    if (!/jour_de_la_plateforme/.test(def)) throw new Error(`${f} introuvable`);
    origines.push(def);
  }
  const litteral = jour.replace(/[^0-9-]/g, "");
  for (const f of LECTURES_DU_JOUR) {
    await db.query(
      `create or replace function ${f.replace("()", "")}() returns date
         language sql stable security definer set search_path = ''
         as $$ select '${litteral}'::date $$`,
    );
  }
  try {
    return await geste();
  } finally {
    await db.query("reset role");
    for (const def of origines) await db.query(def);
  }
}

export async function offreEnCours(db: pg.PoolClient, p: Pme): Promise<string> {
  const { rows } = await db.query<{ o: string }>(
    "select offre_code as o from facturation.forfait_courant_v where licence_id = $1",
    [p.licence],
  );
  return rows[0]!.o;
}

/** Le prestataire confirme le paiement (un prestataire qui fait entrer l'argent). */
export async function payer(db: pg.PoolClient, p: Pme, id: string) {
  await payerEnLigne(db, p.titulaire, id);
  await db.query("reset role");
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
}

/** Le robot passe le `jour`, et la PME paie le jour même ce qu'il a rendu dû (D7). */
export async function passerEtPayer(db: pg.PoolClient, jour: string): Promise<BilanDuJour> {
  const bilan = await passer(db, jour);
  await payerLesDus(db);
  return bilan;
}

export async function resteDu(db: pg.PoolClient, facture: string): Promise<number> {
  const { rows } = await db.query<{ r: string }>(
    "select reste_du::text as r from facturation.encours_v where facture_id = $1",
    [facture],
  );
  return Number(rows[0]!.r);
}

/**
 * Un émetteur désigné, VALIDÉ en base, le temps d'un appel (retiré ensuite). Les portes `acces_*` datent leurs
 * effets du jour de la plateforme et se refusent sans émetteur ; une épreuve qui travaille en base validée (pas
 * dans une transaction annulée) et qui ne veut pas laisser d'émetteur aux autres désigne le sien ici.
 */
export async function leTempsDUnEmetteur<T>(
  admin: pg.Pool,
  organisation: string,
  corps: () => Promise<T>,
): Promise<T> {
  const c = await admin.connect();
  const operateur = randomUUID();
  let pose = false;
  try {
    await personnesDEssai(c, operateur);
    await c.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
    const { rowCount } = await c.query(
      `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
       values ($1, date '2026-01-01', $2) on conflict (valide_des) do nothing`,
      [organisation, operateur],
    );
    pose = rowCount === 1;
    return await corps();
  } finally {
    if (pose) {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query("delete from facturation.emetteurs where designe_par = $1", [operateur]);
      await c.query("commit");
    }
    c.release();
  }
}
