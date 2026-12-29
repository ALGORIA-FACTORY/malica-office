import assert from "node:assert/strict";
/**
 * Le décor des épreuves de facture « jour par jour » (recette du 11 novembre
 * 2026) : une PME, sa licence, une comptabilité et son expert, les gestes
 * passés par les VRAIES portes sous l'identité de qui les fait, et la lecture
 * de ce que chacun doit, jour après jour.
 *
 * Tout se joue dans une transaction annulée. Les prix se lisent dans la
 * grille : aucun montant n'est écrit ici.
 */
import { randomUUID } from "node:crypto";

import type pg from "pg";

import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { inviteeParLaComptabilite, personnesDEssai } from "../personne-d-essai.ts";

/** Un réglage des factures avec une banque manifestement fausse : jamais une vraie coordonnée dans le dépôt. */
export const BANQUE_D_ESSAI = {
  serie: "MO-TN-I11",
  chiffres: 6,
  adresse: "1 rue de l'Essai\n1000 Ville d'essai",
  rne: "RNE-ESSAI-0000",
  site_web: "essai.example",
  conditions_paiement: "Paiement à réception, par virement (essai).",
  banque_titulaire: "TITULAIRE D'ESSAI",
  banque_nom: "BANQUE D'ESSAI",
  banque_agence: "AGENCE D'ESSAI",
  banque_rib: "00 000 0000000000000 00",
  banque_iban: "XX00 0000 0000 0000 0000 0000",
  banque_bic: "ESSAIXXX",
  banque_devise: null,
};

export interface Decor {
  operateur: string;
  titulaire: string;
  tenant: string;
  licence: string;
  /** Aujourd'hui, le premier du mois, le premier du mois suivant et celui d'après (AAAA-MM-JJ). */
  jour: string;
  mois: string;
  moisSuivant: string;
  moisDApres: string;
  /** Le nombre de jours du mois, et ceux qui restent aujourd'hui compris. */
  joursDuMois: number;
  joursRestants: number;
}

export interface Comptabilite {
  cabinet: string;
  expert: string;
}

/** Sous l'identité d'une personne, puis retour à l'administrateur. */
export async function enPersonne<T>(
  db: pg.PoolClient,
  qui: string,
  corps: () => Promise<T>,
): Promise<T> {
  await db.query("savepoint en_personne");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
  try {
    const r = await corps();
    await db.query("reset role");
    await db.query("release savepoint en_personne");
    return r;
  } catch (erreur) {
    await db.query("rollback to savepoint en_personne");
    await db.query("reset role");
    throw erreur;
  }
}

/**
 * Une organisation dans la juridiction de l'émetteur : celle dont le pack
 * porte la TVA des factures d'abonnement. Aucune juridiction ni devise n'est
 * écrite ici (R4) : elles se lisent dans le référentiel.
 */
export async function uneOrganisation(
  db: pg.PoolClient,
  kind: string,
  nom: string,
): Promise<string> {
  // Un matricule et une adresse d'essai : la facture les porte, et la base refuse de payer sans
  // eux (20261231310000).
  const { rows } = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
     select $1, $2, p.jurisdiction, p.currency, $3, $4
       from ref.jurisdiction_packs p
      where exists (select 1 from ref.tva_rates r where r.pack_version_id = p.id and r.code = 'TVA19')
      order by p.effective_from desc
      limit 1
     returning id`,
    [kind, nom, matriculeDEssai(), ADRESSE_D_ESSAI],
  );
  return rows[0]!.id;
}

/** Une PME dont la licence est née le premier du mois, à l'offre `offre`, et un émetteur. */
export async function decor(
  db: pg.PoolClient,
  offre: string,
  /** Le jour où la licence naît sur cette offre ; le premier du mois en cours par défaut. */
  depuis?: string,
): Promise<Decor> {
  const [operateur, titulaire] = [randomUUID(), randomUUID()];
  await personnesDEssai(db, operateur, titulaire);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  // Un seul émetteur par date de désignation : si le socle en a déjà désigné un, on le garde (un second
  // resterait une PME sans licence ni désignation, que la tour listerait « sans licence »).
  const { rows: designe } = await db.query<{ organisation_id: string }>(
    "select organisation_id from facturation.emetteurs where valide_des = date '2026-01-01'",
  );
  if (designe.length === 0) {
    const emetteur = await uneOrganisation(db, "pme", "Emetteur d'essai");
    await db.query(
      `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
       values ($1, date '2026-01-01', $2)`,
      [emetteur, operateur],
    );
  }
  await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
    titulaire,
    "Samia Ben Salah",
  ]);
  const tenant = await uneOrganisation(db, "pme", "Atelier d'essai");
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, titulaire],
  );
  // Le jour de la plateforme, pas celui du serveur. La facturation immédiate et le robot datent leurs
  // factures au jour de la plateforme (son fuseau, lu au référentiel de l'émetteur) ; le reste du
  // moteur lit `current_date`, celui de la session. Entre 23 h et minuit UTC, les deux ne sont pas le
  // même jour (CI de main, nuit du 14 au 15 novembre 2026, fuseau de Tunis). La transaction d'essai
  // prend donc le fuseau de la plateforme — ce que fait le robot dans sa propre transaction — et
  // `current_date` y est partout le jour de la plateforme.
  await db.query("select set_config('TimeZone', plateforme.fuseau_de_la_plateforme(), true)");
  const { rows: d } = await db.query<{
    jour: string;
    mois: string;
    suivant: string;
    apres: string;
    jdm: number;
    restants: number;
  }>(
    `select current_date::text as jour,
            date_trunc('month', current_date)::date::text as mois,
            (date_trunc('month', current_date) + interval '1 month')::date::text as suivant,
            (date_trunc('month', current_date) + interval '2 months')::date::text as apres,
            ((date_trunc('month', current_date) + interval '1 month')::date
               - date_trunc('month', current_date)::date)::int as jdm,
            ((date_trunc('month', current_date) + interval '1 month')::date - current_date)::int
              as restants`,
  );
  const licence = randomUUID();
  await db.query(
    `insert into facturation.licences (id, titulaire, offre_code, offre_depuis)
     values ($1, $2, $3, $4::date)`,
    [licence, titulaire, offre, depuis ?? d[0]!.mois],
  );
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [licence, tenant],
  );
  return {
    operateur,
    titulaire,
    tenant,
    licence,
    jour: d[0]!.jour,
    mois: d[0]!.mois,
    moisSuivant: d[0]!.suivant,
    moisDApres: d[0]!.apres,
    joursDuMois: d[0]!.jdm,
    joursRestants: d[0]!.restants,
  };
}

/**
 * Une comptabilité, son expert, et son mandat actif sur la PME depuis le premier du mois.
 * Par défaut, elle a invité son client dans Malica ; `invitee: false` décrit une société
 * venue seule, sur l'abonnement de laquelle la comptabilité n'a aucun droit.
 */
export async function uneComptabilite(
  db: pg.PoolClient,
  d: Decor,
  { invitee = true }: { invitee?: boolean } = {},
): Promise<Comptabilite> {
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
    [d.tenant, cabinet, d.mois],
  );
  // La comptabilité a invité son client : elle peut lui attribuer un abonnement.
  if (invitee) await inviteeParLaComptabilite(db, d.tenant, expert);
  return { cabinet, expert };
}

/** La comptabilité paie `offre` depuis le premier du mois (un accès déjà actif). */
export async function couvreDepuisLeDebutDuMois(
  db: pg.PoolClient,
  d: Decor,
  c: Comptabilite,
  offre: string,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into facturation.acces
       (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
        propose_le, propose_par, repondu_le, repondu_par, effet_du)
     values ($1, $2, 'cabinet', $3, $4, $5::date, 'actif', $5::date, $6, $5::date, $7, $5::date)
     returning id`,
    [d.tenant, d.licence, c.cabinet, offre, d.mois, c.expert, d.titulaire],
  );
  return rows[0]!.id;
}

export interface Acompte {
  paiement_id: string;
  montant_ht: string;
  montant_ttc: string;
  etat: string;
}

/**
 * Le titulaire demande une autre offre aujourd'hui, par la porte qui fait payer (`forfait_demander`,
 * règle simple du 28 novembre 2026) : une montée se paie AVANT de s'ouvrir, la période repart ce
 * jour-là. Rend ce qu'il a à régler (null si rien n'est dû : l'offre s'ouvre, ou la descente attend).
 */
export async function changerDOffre(
  db: pg.PoolClient,
  d: Decor,
  offre: string,
): Promise<Acompte | null> {
  // Sans périmètre « PME » ouvert, une montée se refuse (nommée) : la tour l'ouvre d'abord.
  await ouvrirLePerimetrePme(db, d);
  return enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ r: { paiement: Acompte | null } }>(
      "select public.forfait_demander($1, $2) as r",
      [offre, d.tenant],
    );
    return rows[0]!.r.paiement;
  });
}

/**
 * Une personne règle un paiement chez un prestataire qui fait entrer l'argent : CGV
 * acceptées, lien créé, « payé » avec le montant encaissé. La seule façon de payer des épreuves.
 */
export async function payerEnLigne(
  db: pg.PoolClient,
  qui: string,
  paiement: string,
  reference = "REF-1",
): Promise<void> {
  await enPersonne(db, qui, async () => {
    await db.query(
      `with cgv as (select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id))
       select public.paiement_inscrire($1::uuid, 'lien_cree', 'clictopay', $2,
                'https://test.clictopay.com/pay/' || $2, '{}', 'visa') from cgv`,
      [paiement, reference],
    );
    await constaterLArgent(db, paiement, reference);
  });
}

/**
 * L'argent encaissé se constate par la porte de service de l'API (F-02), jamais sous le rôle du payeur : on
 * quitte le rôle d'application le temps du constat, les claims de la personne restent.
 */
export async function commeLApi<T>(db: pg.PoolClient, corps: () => Promise<T>): Promise<T> {
  await db.query("savepoint comme_l_api");
  await db.query("reset role");
  try {
    const r = await corps();
    await db.query("release savepoint comme_l_api");
    return r;
  } catch (erreur) {
    await db.query("rollback to savepoint comme_l_api");
    throw erreur;
  } finally {
    await db.query("set local role authenticated");
  }
}

export async function constaterLArgent(
  db: pg.PoolClient,
  paiement: string,
  reference: string,
  prestataire = "clictopay",
): Promise<void> {
  await commeLApi(db, () =>
    db.query(
      `select public.paiement_constat_de_l_api($1::uuid, $2, $3,
                jsonb_build_object('unites_encaissees',
                  (select trunc(v.montant_ttc * power(10::numeric, d.exposant))::bigint::text
                     from facturation.paiements_en_ligne_v v
                     join ref.devises d on d.code = v.devise
                    where v.paiement_id = $1::uuid)))`,
      [paiement, prestataire, reference],
    ),
  );
}

/** Le titulaire règle son acompte. */
export const regler = (db: pg.PoolClient, d: Decor, paiement: string) =>
  payerEnLigne(db, d.titulaire, paiement);

export interface PartsDuJour {
  jour: string;
  offre: string;
  comptabilite: number;
  pme: number;
}

/** Ce que la comptabilité et la PME doivent, par mois (HT), chaque jour de [du, au[. */
export async function jourParJour(
  db: pg.PoolClient,
  licence: string,
  du: string,
  au: string,
): Promise<PartsDuJour[]> {
  const { rows } = await db.query<{ jour: string; offre: string; cab: string; pme: string }>(
    `select j::date::text as jour, pv.offre_code as offre,
            pv.part_cabinet_ht::text as cab, pv.part_pme_ht::text as pme
       from generate_series($2::date, $3::date - 1, interval '1 day') j
       join facturation.periodes_v pv
         on pv.licence_id = $1 and pv.du <= j::date
        and (pv.au_exclu is null or pv.au_exclu > j::date)
      order by 1`,
    [licence, du, au],
  );
  return rows.map((r) => ({
    jour: r.jour,
    offre: r.offre,
    comptabilite: Number(r.cab),
    pme: Number(r.pme),
  }));
}

/** Les mêmes jours, réduits à leurs paliers : `[premier jour, offre, comptabilité, PME]`. */
export function paliers(jours: PartsDuJour[]): Array<[string, string, number, number]> {
  const p: Array<[string, string, number, number]> = [];
  for (const j of jours) {
    const dernier = p.at(-1);
    if (
      !dernier ||
      dernier[1] !== j.offre ||
      dernier[2] !== j.comptabilite ||
      dernier[3] !== j.pme
    ) {
      p.push([j.jour, j.offre, j.comptabilite, j.pme]);
    }
  }
  return p;
}

/** Ce que la facture du mois de la comptabilité porte pour cette licence (HT). */
export async function factureDeLaComptabilite(
  db: pg.PoolClient,
  cabinet: string,
  licence: string,
  mois: string,
): Promise<number> {
  const { rows } = await db.query<{ ht: string | null }>(
    `select sum(l.montant_ht)::text as ht
       from facturation.lignes_a_facturer_cabinet($1, $2::date) l where l.licence_id = $3`,
    [cabinet, mois, licence],
  );
  return Number(rows[0]!.ht ?? 0);
}

/** Le prix mensuel HT d'une offre aujourd'hui, lu dans la grille. */
export async function prix(db: pg.PoolClient, offre: string): Promise<number> {
  const { rows } = await db.query<{ p: string }>(
    "select (ref.offre_a($1, current_date)).prix_mensuel_ht::text as p",
    [offre],
  );
  return Number(rows[0]!.p);
}

/** Au millime, comme la base. */
export const millimes = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Une montée à payer, par la porte qui fait payer (règle simple du 28 novembre 2026, R2) : la tour
 * ouvre le périmètre « PME » (sans quoi la montée se refuse, nommée), le titulaire demande l'offre,
 * la base chiffre la période neuve et rend le paiement à régler. Pour les épreuves qui n'ont besoin
 * que d'un paiement réel à faire passer par les prestataires. Avec `licence`, la période en cours est
 * payée d'abord, comme R2 l'exige (une montée remplace une période payée).
 */
export async function uneMonteeAPayer(
  db: pg.PoolClient,
  qui: { operateur: string; titulaire: string; tenant: string; licence?: string },
  offre: string,
): Promise<{
  paiement_id: string;
  montant_ht: string;
  montant_tva: string;
  montant_ttc: string;
  etat: string;
}> {
  // Le réglage se pose comme la porte le pose, sans passer par elle : la porte refuse d'ouvrir un
  // périmètre sans émetteur (S12), et les épreuves qui décrivent « un émetteur retiré après l'ouverture »
  // (R8 : la montée se refuse, nommée) ont besoin de cet état.
  await db.query("reset role");
  await db.query(
    `insert into plateforme.reglages_facturation_auto (perimetre, actif, rattrapage_mois, motif, decide_par)
     values ('pme', true, 1, $1, $2)`,
    ["Essai : un paiement de montée à faire passer", qui.operateur],
  );
  if (qui.licence) {
    // R2 : une montée remplace une période PAYÉE. La période en cours se paie d'abord (R1).
    await db.query("reset role");
    await db.query(
      "select facturation.du_a_payer($1, (now() at time zone plateforme.fuseau_de_la_plateforme())::date, $2)",
      [qui.licence, qui.operateur],
    );
    const { rows } = await db.query<{ paiement: string }>(
      "select paiement_id as paiement from facturation.demande_due_ouverte($1)",
      [qui.licence],
    );
    assert.ok(rows[0], "la période en cours est due");
    await payerEnLigne(db, qui.titulaire, rows[0].paiement);
    await db.query("set constraints all immediate");
    await db.query("set constraints all deferred");
  }
  return enPersonne(db, qui.titulaire, async () => {
    const { rows } = await db.query<{
      r: {
        paiement: {
          paiement_id: string;
          montant_ht: string;
          montant_tva: string;
          montant_ttc: string;
          etat: string;
        };
      };
    }>("select public.forfait_demander($1, $2) as r", [offre, qui.tenant]);
    return rows[0]!.r.paiement;
  });
}

/**
 * Le titulaire monte d'offre le jour `le`, et PAIE (règle simple du 28 novembre 2026, R2) : la base
 * chiffre la période neuve de ce jour-là (un cycle de l'offre neuve, moins la valeur non utilisée),
 * la demande se pose, le prestataire encaisse, la période repart. Rend le paiement réglé. Le jour de
 * la demande est celui qu'on dit (une épreuve n'attend pas le calendrier) ; le paiement, lui, se
 * fait aujourd'hui, et la période s'ouvre au plus tard des deux (le trigger de la base).
 */
export async function monterLe(
  db: pg.PoolClient,
  qui: { titulaire: string; tenant: string; licence: string },
  offre: string,
  le: string,
): Promise<string> {
  await db.query("reset role");
  const { rows: d } = await db.query<{ devis: Record<string, unknown> }>(
    "select facturation.devis_de_periode($1, 'montee', $2::date, jsonb_build_object('offre', $3::text)) as devis",
    [qui.licence, le, offre],
  );
  const devis = d[0]!.devis;
  assert.ok(!("rien" in devis), `une montée vers ${offre} le ${le} se chiffre`);
  const { rows } = await db.query<{ r: { paiement: { paiement_id: string } } }>(
    "select facturation.montee_demandee_ouvrir($1, $2, $3::jsonb, $4, $5, null, 0) as r",
    [qui.licence, qui.tenant, JSON.stringify(devis), `Passage vers ${offre}`, qui.titulaire],
  );
  const paiement = rows[0]!.r.paiement.paiement_id;
  await payerEnLigne(db, qui.titulaire, paiement);
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  return paiement;
}

/**
 * Le titulaire souscrit l'abonnement annuel aujourd'hui et le paie (règle simple du 28 novembre 2026,
 * D5 : passer à l'année en cours de période est une montée, l'année repart ce jour-là). Rend le
 * paiement réglé. Le périmètre « PME » doit être ouvert.
 */
export async function souscrireLAnnee(
  db: pg.PoolClient,
  d: { titulaire: string; tenant: string },
): Promise<string> {
  const paiement = await enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ r: { paiement: string } }>(
      "select public.annuel_souscrire($1) as r",
      [d.tenant],
    );
    return rows[0]!.r.paiement;
  });
  await payerEnLigne(db, d.titulaire, paiement);
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  return paiement;
}

/** La tour ouvre le périmètre « PME », sous l'opérateur. */
export async function ouvrirLePerimetrePme(db: pg.PoolClient, d: Decor): Promise<void> {
  await enPersonne(db, d.operateur, async () => {
    await db.query("select plateforme.facturation_auto_regler('pme', true, 1, $1)", [
      "Essai : la recette du 11 novembre dans les deux régimes",
    ]);
  });
}

/**
 * Le robot de l'API passe, le jour `jour` : sous le vrai rôle de l'API quand
 * l'administrateur de la base peut le prendre (la CI), sinon sous
 * l'administrateur lui-même (un poste dont le serveur partagé ne le permet pas).
 */
async function passer(db: pg.PoolClient, jour: string): Promise<void> {
  await db.query("select set_config('request.jwt.claim.sub', '', true)");
  await db.query("savepoint robot");
  try {
    await db.query("set local role malica_api");
  } catch {
    await db.query("rollback to savepoint robot");
  }
  await db.query("select fabrique.facturation_du_jour($1::date)", [jour]);
  await db.query("reset role");
  await db.query("release savepoint robot");
}

/**
 * Le titulaire paie ce qui est dû (D7, 25 novembre 2026) : la base ne facture plus avant
 * l'encaissement, elle pose une demande à payer. Chaque demande due encore ouverte d'une
 * licence née dans CETTE transaction se paie par un prestataire qui fait entrer l'argent, comme
 * celle d'une place ou d'une société en plus, qui attend sans être une dette ; ses factures
 * naissent alors, réglées. Rend les paiements réglés.
 */
export async function payerLesDus(db: pg.PoolClient): Promise<string[]> {
  await db.query("reset role");
  const { rows } = await db.query<{ paiement: string; titulaire: string }>(
    `select d.paiement_id as paiement, l.titulaire
       from facturation.licences l
       cross join lateral facturation.demande_ouverte(l.id) d
      where l.created_at = now() and (d.due_depuis is not null or d.devis ? 'capacite')
      order by l.id`,
  );
  for (const r of rows) await payerEnLigne(db, r.titulaire, r.paiement);
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  return rows.map((r) => r.paiement);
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
  // Un scénario antérieur aux premières conditions de vente publiées a les siennes : on ne paie jamais
  // sans version en vigueur. Elles s'annulent avec la transaction du cas.
  await db.query(
    `insert into plateforme.conditions_de_vente (version, url, valide_des, motif)
     select $1::date, 'https://example.test/cgv/', $1::date, 'Conditions du scénario'
      where (plateforme.cgv_en_vigueur($1::date)).id is null`,
    [litteral],
  );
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

/** Le robot passe le `jour`, et la PME paie le jour même ce qu'il a rendu dû (D7). */
export async function passerEtPayer(db: pg.PoolClient, jour: string): Promise<void> {
  await passer(db, jour);
  await auJourDeLaPlateforme(db, jour, () => payerLesDus(db));
}

/**
 * La première période de la PME est payée le `jour` (R1 : une facture naît au paiement, réglée) : le robot pose
 * la demande, le titulaire la paie. Rend la facture de base ainsi née.
 */
export async function laFactureDeBase(db: pg.PoolClient, d: Decor, jour: string): Promise<string> {
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, jour);
  const { rows } = await db.query<{ id: string }>(
    `select id from facturation.factures
      where licence_id = $1 and nature = 'base' and avoir_de is null and payeur_type = 'titulaire'
      order by couvre_du limit 1`,
    [d.licence],
  );
  if (!rows[0]) throw new Error("le paiement n'a fait naître aucune facture de base");
  return rows[0].id;
}

export interface FactureDAvance {
  nature: string;
  couvre_du: string;
  couvre_au: string;
  montant_ht: number;
  part_mensuelle_ht: number;
}

/** Les factures d'avance du titulaire, lues en administrateur. */
export async function facturesDAvance(
  db: pg.PoolClient,
  licence: string,
): Promise<FactureDAvance[]> {
  const { rows } = await db.query<{
    nature: string;
    couvre_du: string;
    couvre_au: string;
    ht: string;
    part: string;
  }>(
    `select f.nature, f.couvre_du::text, f.couvre_au::text, f.montant_ht::text as ht,
            f.part_mensuelle_ht::text as part
       from facturation.factures f
      where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.avoir_de is null
        and f.ancre is not null
      order by f.couvre_du, f.nature`,
    [licence],
  );
  return rows.map((r) => ({
    nature: r.nature,
    couvre_du: r.couvre_du,
    couvre_au: r.couvre_au,
    montant_ht: Number(r.ht),
    part_mensuelle_ht: Number(r.part),
  }));
}

/** Le relevé d'un mois de la comptabilité (D8) : ce que le passage du 1er établit. */
export interface ReleveEtabli {
  releve_id: string;
  paiement_id: string;
  lignes: number;
  abonnements: number;
  ttc: number;
}

export async function releveDuCabinet(
  db: pg.PoolClient,
  cabinet: string,
  periode: string,
  acteur: string,
): Promise<ReleveEtabli> {
  await db.query("reset role");
  const { rows } = await db.query<{ r: ReleveEtabli }>(
    "select facturation.releve_etablir($1, $2::date, $3) as r",
    [cabinet, periode, acteur],
  );
  return rows[0]!.r;
}

/** La tour inscrit le virement du relevé, au montant exact : sa facture naît, réglée (D10). */
export async function virementDuReleve(
  db: pg.PoolClient,
  operateur: string,
  releve: string,
  reference = "VIR-ESSAI",
): Promise<{ facture_id: string; numero: string }> {
  await db.query("savepoint virement");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [operateur]);
  try {
    const { rows } = await db.query<{ r: { facture_id: string; numero: string } }>(
      `select plateforme.virement_encaisser(
                $1, (select montant_ttc from plateforme.releves_a_encaisser() where releve_id = $1),
                current_date, $2) as r`,
      [releve, reference],
    );
    await db.query("reset role");
    await db.query("release savepoint virement");
    return rows[0]!.r;
  } catch (erreur) {
    await db.query("rollback to savepoint virement");
    await db.query("reset role");
    throw erreur;
  }
}

/** Le mois de la comptabilité, de bout en bout : relevé, virement, facture née réglée. */
export async function factureDuCabinet(
  db: pg.PoolClient,
  cabinet: string,
  periode: string,
  operateur: string,
): Promise<ReleveEtabli & { facture_id: string; numero: string }> {
  const releve = await releveDuCabinet(db, cabinet, periode, operateur);
  return { ...releve, ...(await virementDuReleve(db, operateur, releve.releve_id)) };
}
