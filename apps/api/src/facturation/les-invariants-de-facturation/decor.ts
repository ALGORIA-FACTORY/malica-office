/**
 * Les gestes des scénarios : un monde (émetteur, opérateur, périmètres ouverts), une comptabilité
 * qui paie une offre sur une période, le robot du jour suivi du paiement, l'entrée d'une société
 * neuve. Tout passe par les décors du dépôt (`decor-d-avance.ts`, `decor-de-facture.ts`) ; ce
 * fichier n'ajoute que ce qui manquait : une comptabilité à date libre, et la boucle « le robot
 * passe, la société et la comptabilité paient ».
 */
import { randomUUID } from "node:crypto";

import type pg from "pg";

import { inviteeParLaComptabilite, personnesDEssai } from "../../personne-d-essai.ts";
import {
  auJourDeLaPlateforme,
  passer,
  payerLesDus,
  regler,
  socle,
  enPersonne,
} from "../decor-d-avance.ts";

import { payerEnLigne, uneOrganisation } from "../decor-de-facture.ts";

export { auJourDeLaPlateforme };

import type { Jour } from "./reference.ts";

export type Db = pg.PoolClient;

/** Une comptabilité qui paie `offre` à partir de `du` (et jusqu'à `au` exclu si fourni). */
export interface Comptabilite {
  cabinet: string;
  expert: string;
  acces: string;
}

/** Les contraintes différées se jouent maintenant : un déclencheur « au commit » s'exécute ici. */
export async function immediat(db: Db): Promise<void> {
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
}

/**
 * La tour ouvre le périmètre de la société (et, si demandé, celui des comptabilités).
 * `attendre` : le décor attend, la comptabilité s'inscrit avant l'ouverture des périmètres, sans
 * quoi la naissance de la licence pose déjà une demande de base.
 */
export async function armer(
  db: Db,
  s: Awaited<ReturnType<typeof socle>>,
  rattrapage = 1,
  cabinets = false,
): Promise<void> {
  await regler(db, s, "pme", true, rattrapage);
  if (cabinets) await regler(db, s, "cabinets", true, 1);
}

export async function monde(db: Db, rattrapage = 1, cabinets = false, arme = true) {
  const s = await socle(db);
  if (arme) await armer(db, s, rattrapage, cabinets);
  return s;
}

/**
 * Une comptabilité (son organisation, son expert, son mandat sur la société, l'invitation qui lui
 * donne le droit d'attribuer un abonnement), sans aucun accès : elle n'a encore rien attribué.
 */
export async function uneComptabiliteSansAcces(
  db: Db,
  p: { tenant: string },
  du: Jour,
): Promise<{ cabinet: string; expert: string }> {
  const expert = randomUUID();
  await personnesDEssai(db, expert);
  const cabinet = await uneOrganisation(db, "cabinet", "Comptabilité d'essai");
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
    [cabinet, expert],
  );
  await db.query(
    `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
     values ($1, $2, 'actif', $3::date)`,
    [p.tenant, cabinet, du],
  );
  await inviteeParLaComptabilite(db, p.tenant, expert);
  return { cabinet, expert };
}

/**
 * Une comptabilité qui paie `offre` à partir de `du` (et jusqu'à `au` exclu si fourni), inscrite
 * par écriture directe comme les épreuves du dépôt, avec des dates libres. Les accès créés par les
 * vraies portes (`acces_proposer` puis `acces_repondre`) sont datés du jour : ils servent là où
 * l'on éprouve la franchise.
 */
export async function uneComptabilite(
  db: Db,
  p: { tenant: string; licence: string; titulaire: string },
  du: Jour,
  offre: string,
  au?: Jour,
): Promise<Comptabilite> {
  const { cabinet, expert } = await uneComptabiliteSansAcces(db, p, du);
  const { rows } = await db.query<{ id: string }>(
    `insert into facturation.acces (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code,
        offre_depuis, statut, propose_le, propose_par, repondu_le, repondu_par, effet_du)
     values ($1, $2, 'cabinet', $3, $4, $5::date, 'actif', $5::date, $6, $5::date, $7, $5::date)
     returning id`,
    [p.tenant, p.licence, cabinet, offre, du, expert, p.titulaire],
  );
  const acces = rows[0]!.id;
  if (au) await arreterLaComptabilite(db, acces, au);
  return { cabinet, expert, acces };
}

/** La comptabilité cesse de payer à `au` (exclu). Écriture directe. */
async function arreterLaComptabilite(db: Db, acces: string, au: Jour): Promise<void> {
  await db.query("reset role");
  await db.query(
    `update facturation.acces set statut = 'termine', effet_au = $2::date,
            motif_fin = 'retrait_cabinet' where id = $1`,
    [acces, au],
  );
}

/** Une personne de plus dans la société : une place de plus (collaborateur). */
export async function unePlace(db: Db, tenant: string): Promise<void> {
  const qui = randomUUID();
  await personnesDEssai(db, qui);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
    [tenant, qui],
  );
  await immediat(db);
}

/** Une société de plus rattachée à la licence (l'organisation en plus, au-delà de l'incluse). */
export async function uneSocieteDePlus(db: Db, licence: string): Promise<string> {
  const tenant = await uneOrganisation(db, "pme", "Société en plus");
  // Le titulaire dirige la nouvelle société : sans cela, le rattachement est illégitime.
  await db.query(
    `insert into identity.memberships (tenant_id, user_id, role)
     select $1, titulaire, 'dirigeant' from facturation.licences where id = $2`,
    [tenant, licence],
  );
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [licence, tenant],
  );
  await immediat(db);
  return tenant;
}

/**
 * La plateforme archive la société par sa porte (motif obligatoire) : elle reste rattachée à sa
 * licence (R7), elle ne compte plus (SOC-05). Un refus remonte, il n'est jamais avalé.
 */
export async function archiverUneSociete(db: Db, operateur: string, tenant: string): Promise<void> {
  await enPersonne(db, operateur);
  try {
    await db.query(
      "select public.plateforme_organisation_archiver($1, 'société archivée par l''épreuve')",
      [tenant],
    );
  } finally {
    await db.query("reset role");
  }
}

/**
 * La plateforme rétablit la société archivée par sa porte (motif obligatoire) : elle recompte, et ce
 * que son retour rend dû devient une demande à payer, comme pour toute société qui arrive. Un refus
 * remonte, il n'est jamais avalé.
 */
export async function retablirUneSociete(db: Db, operateur: string, tenant: string): Promise<void> {
  await enPersonne(db, operateur);
  try {
    await db.query(
      "select public.plateforme_organisation_reactiver($1, 'société rétablie par l''épreuve')",
      [tenant],
    );
  } finally {
    await db.query("reset role");
  }
  await immediat(db);
}

/** Les sociétés que la licence compte aujourd'hui : celles que `places_v` dit, les archivées en moins. */
export async function societesComptees(db: Db, licence: string): Promise<number> {
  await db.query("reset role");
  return (
    await db.query<{ n: number }>(
      "select organisations as n from facturation.places_v where licence_id = $1",
      [licence],
    )
  ).rows[0]!.n;
}

/** Une personne de moins dans la société : la dernière place occupée se libère. */
export async function retirerUnePlace(db: Db, tenant: string): Promise<void> {
  await db.query(
    `delete from identity.memberships
      where id = (select id from identity.memberships
                   where tenant_id = $1 and role = 'collaborateur'
                   order by created_at desc, id desc limit 1)`,
    [tenant],
  );
  await immediat(db);
}

/** Un second dirigeant de la société : celui à qui le titulaire peut transmettre la licence. */
export async function unNouveauDirigeant(db: Db, tenant: string): Promise<string> {
  const qui = randomUUID();
  await personnesDEssai(db, qui);
  // Le nouveau titulaire a un nom de profil, comme tout titulaire : une facture de reprise le porte.
  await db.query(
    "insert into identity.profiles (user_id, display_name) values ($1, 'Karim Mansouri')",
    [qui],
  );
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, qui],
  );
  await immediat(db);
  return qui;
}

/** La tour fixe le fuseau de la plateforme : celui de l'émetteur en vigueur. */
export async function fixerLeFuseauDeLaPlateforme(db: Db, fuseau: string): Promise<void> {
  await db.query(
    `update identity.organizations set fuseau = $1
      where id in (select organisation_id from facturation.emetteurs)`,
    [fuseau],
  );
}

/**
 * Le même paiement réglé une seconde fois, sous une autre référence : de l'argent en trop que la
 * règle refuse ou impute. Rend « refuse » si la base répond par un refus, « recu » si elle garde
 * l'argent ; une tentative qui n'a laissé AUCUNE trace (ni refus, ni écriture) est une erreur du
 * rejeu, jamais un cas silencieux.
 */
export async function payerUneSecondeFois(
  db: Db,
  qui: string,
  paiement: string,
): Promise<"recu" | "refuse"> {
  const reference = `DOUBLE-${paiement.slice(0, 6)}`;
  await db.query("savepoint second_paiement");
  let refus: string | null = null;
  try {
    await payerEnLigne(db, qui, paiement, reference);
  } catch (e) {
    await db.query("rollback to savepoint second_paiement");
    refus = (e as Error).message.split("\n")[0]!;
  }
  await db.query("reset role");
  const { rows } = await db.query<{ n: number }>(
    "select count(*)::int as n from facturation.paiement_evenements where paiement_id = $1 and reference = $2",
    [paiement, reference],
  );
  if (refus === null && rows[0]!.n === 0)
    throw new Error("geste sans effet : le second paiement n'a été ni reçu ni refusé");
  await immediat(db);
  return refus === null ? "recu" : "refuse";
}

/** Le second paiement du même relevé : la comptabilité paie deux fois la même facture. */
export async function payerDeuxFoisUnReleve(db: Db, cab: Comptabilite): Promise<void> {
  await db.query("reset role");
  const { rows } = await db.query<{ id: string }>(
    `select id from facturation.paiements_en_ligne
      where objet = 'releve' and payeur_tenant_id = $1 order by cree_le limit 1`,
    [cab.cabinet],
  );
  if (!rows[0]) throw new Error("aucun relevé établi à payer deux fois");
  await payerUneSecondeFois(db, cab.expert, rows[0].id);
}

/** Le nombre de factures qui touchent la licence (société), et celles de sa comptabilité. */
export async function nombreDeFactures(db: Db, licence: string, cabinet?: string): Promise<number> {
  const t = await db.query<{ n: number }>(
    "select count(*)::int as n from facturation.factures where licence_id = $1",
    [licence],
  );
  const c = cabinet
    ? await db.query<{ n: number }>(
        "select count(*)::int as n from facturation.factures where payeur_tenant_id = $1",
        [cabinet],
      )
    : { rows: [{ n: 0 }] };
  return t.rows[0]!.n + c.rows[0]!.n;
}

/** La comptabilité paie ses relevés ouverts (son expert paie en ligne). */
async function payerLesReleves(db: Db, cab: Comptabilite): Promise<void> {
  await db.query("reset role");
  const { rows } = await db.query<{ id: string }>(
    `select p.id from facturation.paiements_en_ligne p
       join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
      where p.objet = 'releve' and p.payeur_tenant_id = $1
        and v.etat in ('a_payer', 'lien_cree', 'non_abouti', 'refuse')
      order by p.cree_le`,
    [cab.cabinet],
  );
  for (const r of rows) await payerEnLigne(db, cab.expert, r.id, `CAB-${r.id.slice(0, 6)}`);
  await immediat(db);
}

/**
 * Le robot passe `jour`, puis la société et la comptabilité paient ce qui est dû. Rend vrai si le
 * robot n'a fait naître AUCUNE facture : une facture ne naît qu'au paiement (I5).
 */
export async function tour(
  db: Db,
  licence: string,
  jour: Jour,
  cab?: Comptabilite,
  payer = true,
): Promise<boolean> {
  const avant = await nombreDeFactures(db, licence, cab?.cabinet);
  await passer(db, jour);
  const apres = await nombreDeFactures(db, licence, cab?.cabinet);
  if (payer) {
    // La société paie le jour joué, à l'horloge de la plateforme : payer plus tard rouvrirait un dossier fermé.
    await auJourDeLaPlateforme(db, jour, () => payerLesDus(db));
    if (cab) await payerLesReleves(db, cab);
  }
  return avant === apres;
}

/** Le titulaire règle tout ce que la licence a ouvert et qui reste à payer (annuel, place, réactivation). */
export async function payerCeQuiResteOuvert(
  db: Db,
  licence: string,
  titulaire: string,
): Promise<void> {
  await db.query("reset role");
  const { rows } = await db.query<{ id: string }>(
    `select p.id from facturation.paiements_en_ligne p
       join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
      where p.licence_id = $1 and p.objet <> 'releve'
        and v.etat in ('a_payer', 'lien_cree', 'non_abouti', 'refuse')
      order by p.cree_le`,
    [licence],
  );
  for (const r of rows) await payerEnLigne(db, titulaire, r.id, `OUV-${r.id.slice(0, 6)}`);
  const { rows: dus } = await db.query<{ paiement_id: string }>(
    "select paiement_id from facturation.demande_due_ouverte($1)",
    [licence],
  );
  for (const d of dus) await payerEnLigne(db, titulaire, d.paiement_id);
  await immediat(db);
}

/** La tour règle le délai de fermeture d'un dossier impayé ; les autres réglages ne bougent pas. */
export async function reglerLeDelaiDeFermeture(
  db: Db,
  operateur: string,
  jours: number,
): Promise<void> {
  await db.query("reset role");
  const { rows } = await db.query<{
    report_mois: number;
    annuel_ouvert: boolean;
    annuel_mois_offerts: number;
    essai_jours: number;
    releve_blocage_jours: number;
    releve_suspension_jours: number;
  }>(
    `select report_mois, annuel_ouvert, annuel_mois_offerts, essai_jours, releve_blocage_jours,
            releve_suspension_jours
       from plateforme.reglages_abonnement order by decide_le desc, id desc limit 1`,
  );
  const c = rows[0]!;
  await enPersonne(db, operateur);
  await db.query(
    "select plateforme.abonnement_regler($1::smallint, $2, $3::smallint, $4::smallint, $5::smallint, $6::smallint, $7::smallint, $8)",
    [
      c.report_mois,
      c.annuel_ouvert,
      c.annuel_mois_offerts,
      c.essai_jours,
      jours,
      c.releve_blocage_jours,
      c.releve_suspension_jours,
      "Essai : délai de fermeture réglé pour le balayage",
    ],
  );
  await db.query("reset role");
}

/** Une société qui entre sur Malica, sans comptabilité : sa licence naît `le` (essai selon réglage). */
export async function uneEntree(db: Db, le: Jour) {
  const titulaire = randomUUID();
  await personnesDEssai(db, titulaire);
  await db.query(
    "insert into identity.profiles (user_id, display_name) values ($1, 'Amira Trabelsi')",
    [titulaire],
  );
  const tenant = await uneOrganisation(db, "pme", "Nouvelle entrée");
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, titulaire],
  );
  const { rows } = await db.query<{ l: string }>(
    "select facturation.licence_naitre($1, $2, null, $3::date) as l",
    [tenant, titulaire, le],
  );
  return { titulaire, tenant, licence: rows[0]!.l };
}

/** Le titulaire souscrit l'annuel, par la porte. Rend le refus de la base s'il y en a un. */
export async function souscrireAnnuel(
  db: Db,
  p: { titulaire: string; tenant: string },
): Promise<string | null> {
  await enPersonne(db, p.titulaire);
  try {
    await db.query("savepoint annuel");
    await db.query("select public.annuel_souscrire($1)", [p.tenant]);
    await db.query("release savepoint annuel");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint annuel");
    return (e as Error).message.split("\n")[0]!;
  } finally {
    await db.query("reset role");
  }
}

// ------------------------------------------------------------------------------ les fixtures

/** Le taux (0,21) et le timbre (1,5) d'une loi de finances de TEST : une fixture, jamais la production. */
const LOI_DE_FINANCES_DE_TEST = { taux: 0.21, timbre: 1.5 } as const;

/**
 * Une loi de finances de test : le taux de TVA et le timbre changent le `jour`. La loi ne ment
 * pas sur le passé : l'ancienne ligne se ferme la veille, la nouvelle s'ouvre le jour même.
 */
export async function voterUneLoiDeFinances(
  db: Db,
  jour: Jour,
  loi: { taux: number; timbre: number } = LOI_DE_FINANCES_DE_TEST,
): Promise<void> {
  await db.query("reset role");
  await db.query(
    `update ref.tva_rates set valid_to = ($1::date - 1) where code = 'TVA19' and valid_to is null`,
    [jour],
  );
  await db.query(
    `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
     select pack_version_id, code, 'Taux de test', $2, $1::date, 'Fixture de test'
       from ref.tva_rates where code = 'TVA19' and valid_to = ($1::date - 1)`,
    [jour, loi.taux],
  );
  await db.query(
    `update ref.socle_params set valid_to = ($1::date - 1)
      where code = 'facture.droit_de_timbre' and valid_to is null`,
    [jour],
  );
  await db.query(
    `insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
     select pack_version_id, code, $2, 'Fixture de test', $1::date
       from ref.socle_params where code = 'facture.droit_de_timbre' and valid_to = ($1::date - 1)`,
    [jour, loi.timbre],
  );
}

/** Aucun taux de TVA, ou aucun timbre, en vigueur à partir de `jour` : le référentiel manque. */
export async function retirerLeReferentiel(
  db: Db,
  quoi: "taux" | "timbre",
  jour: Jour,
): Promise<void> {
  await db.query("reset role");
  if (quoi === "taux")
    await db.query(
      "update ref.tva_rates set valid_to = ($1::date - 1) where code = 'TVA19' and valid_to is null",
      [jour],
    );
  else
    await db.query(
      `update ref.socle_params set valid_to = ($1::date - 1)
        where code = 'facture.droit_de_timbre' and valid_to is null`,
      [jour],
    );
}

/** Une nouvelle ligne de la grille : le prix mensuel d'une offre change à partir de `effectifDu`. */
export async function changerLePrix(
  db: Db,
  offre: string,
  prixMensuelHtEnDinars: number,
  effectifDu: Jour,
): Promise<void> {
  await db.query("reset role");
  await db.query(
    `insert into ref.offres (code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus,
        sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max,
        prix_organisation_sup, effective_from, rang, recharges_permises, places_comptable_incluses)
     select code, libelle, $2, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup,
            lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup,
            $3::date, rang, recharges_permises, places_comptable_incluses
       from ref.offre_a($1, $3::date)`,
    [offre, prixMensuelHtEnDinars, effectifDu],
  );
}
