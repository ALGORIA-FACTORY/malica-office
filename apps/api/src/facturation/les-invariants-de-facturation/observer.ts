/**
 * Ce que la base a produit, lu tel quel : les factures de la société et de sa comptabilité, leurs
 * lignes, les paiements qui les règlent, les périodes payées, les accès de la comptabilité, les
 * descentes et résiliations programmées. Rien n'est calculé ici : c'est la matière que les
 * invariants jugent. Tous les montants sont rendus en millimes ENTIERS.
 *
 * La période payée se lit sur la FACTURE (fenêtre, ancre, lignes dont la ligne de déduction
 * négative) : c'est ce que le client reçoit, et cela ne dépend d'aucune table du moteur. La table
 * `facturation.periodes_payees` (spécification §3.1) est lue en plus si elle existe : sans elle,
 * l'invariant I24 échoue, nommément.
 */
import type { Db } from "./decor.ts";
import { ajouterJours, type Jour } from "./reference.ts";

type Nature = "base" | "complement" | "montee" | "annuel" | "releve";

export interface Facture {
  id: string;
  numero: string;
  payeur: "titulaire" | "cabinet";
  nature: Nature;
  emiseLe: Jour;
  couvreDu: Jour;
  couvreAu: Jour;
  ancre: Jour | null;
  ht: number;
  tva: number;
  timbre: number;
  ttc: number;
  /** Le taux de TVA porté par la facture, en millionièmes (0,19 → 190 000). */
  tauxMillionnieme: number;
  resteDu: number;
  etat: string;
  statut: string;
  avoirDe: string | null;
  lignes: Array<{ libelle: string; ht: number }>;
  /** La somme des lignes de la facture (HT) : elle doit égaler le HT. */
  sommeDesLignes: number;
  /** Les paiements qui ont réglé cette facture. */
  paiements: string[];
  /** Un hachage de la facture, de ses lignes et de ses encaissements. */
  empreinte: string;
}

/** Une période payée, lue sur sa facture : de quoi la comparer à la période attendue. */
export interface PeriodeObservee {
  facture: Facture;
  du: Jour;
  /** Exclu. */
  au: Jour;
  ancre: Jour | null;
  annuelle: boolean;
  /** Les lignes positives : le cycle complet de l'offre. */
  prixCycle: number;
  /** L'opposé de la somme des lignes négatives : la valeur non utilisée déduite. */
  deduction: number;
  lignesNegatives: number;
}

/** Un morceau de relevé de la comptabilité : une ligne de la facture du cabinet. */
interface LigneDeReleve {
  facture: Facture;
  du: Jour;
  au: Jour;
  ht: number;
}

/** Une ligne de `facturation.periodes_payees` (spécification §3.1), si la table existe. */
export interface LigneDeLaTable {
  id: string;
  cause: string;
  du: Jour;
  auExclu: Jour;
  ancre: Jour;
  prixCycleHt: number;
  remplaceId: string | null;
  deductionHt: number;
  factureId: string | null;
  paiementId: string | null;
}

export interface Paiement {
  id: string;
  objet: string;
  ttc: number;
  paye: boolean;
  /** Ce que ce paiement a réglé : la somme des encaissements qui lui sont imputés. */
  impute: number;
  /** Le nombre de factures distinctes qu'il règle. */
  factures: number;
}

interface AccesObserve {
  statut: string;
  offre: string;
  effetDu: Jour | null;
  effetAu: Jour | null;
  franchiseHt: number;
  franchiseJusquAu: Jour | null;
}

export interface Observation {
  unite: number;
  factures: Facture[];
  periodes: PeriodeObservee[];
  lignesDeReleve: LigneDeReleve[];
  table: LigneDeLaTable[] | null;
  paiements: Paiement[];
  soldeCrediteur: number;
  /** L'argent reçu et gardé sans facture : un second paiement, un lien périmé. */
  tropPercu: number;
  /**
   * Le solde créditeur du titulaire, en millimes : ce que les seconds paiements ont apporté (reçu),
   * ce que les périodes suivantes ont imputé dessus, ce que la tour a rendu. `soldeCrediteur` est
   * ce qui reste.
   */
  solde: { recu: number; impute: number; rendu: number };
  remboursements: number;
  encaissementsNegatifs: number;
  /** Les avoirs, annulations et statuts qui ne sont pas « émise » ou « payée ». */
  avoirsOuAnnulations: number;
  acces: AccesObserve[];
  /** Les gardes de forfait et écarts de titulaire créés (la franchise, sous une autre forme). */
  gardesDeForfait: number;
  descentes: Array<{ offre: string; effetLe: Jour; statut: string }>;
  resiliations: Array<{ effetLe: Jour; statut: string }>;
  /** La licence est dans la liste de celles que la grille ne sait pas chiffrer. */
  sansTarif: boolean;
  /** Ce que la base répond quand on essaie de modifier ou d'effacer une facture émise. */
  mutations: { statut: boolean; montant: boolean; effacement: boolean } | null;
  /** Les factures vivantes de la fenêtre, par hachage, à l'instant de l'observation. */
  empreintes: Map<string, string>;
}

interface LigneFacture {
  id: string;
  numero: string;
  payeur_type: "titulaire" | "cabinet";
  nature: string;
  emise_le: string;
  couvre_du: string;
  couvre_au: string;
  ht: string;
  tva: string;
  timbre: string;
  ttc: string;
  taux: string;
  statut: string;
  avoir_de: string | null;
  ancre: string | null;
  reste_du: string | null;
  etat: string | null;
  paiements: string[] | null;
  annuel_du: string | null;
  annuel_au: string | null;
  empreinte: string;
}

async function lireLUnite(db: Db, licence: string): Promise<number> {
  const { rows } = await db.query<{ exposant: number }>(
    `select d.exposant
       from facturation.licence_organisations lo
       join identity.organizations o on o.id = lo.tenant_id
       join ref.devises d on d.code = o.currency
      where lo.licence_id = $1
      limit 1`,
    [licence],
  );
  return 10 ** rows[0]!.exposant;
}

/** Les mois offerts de l'annuel : la règle commerciale en vigueur, lue en base. */
export async function lireLesMoisOfferts(db: Db): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    "select annuel_mois_offerts::int as n from plateforme.reglages_abonnement order by decide_le desc limit 1",
  );
  return rows[0]!.n;
}

/** Le délai de fermeture d'un dossier impayé (jours après l'échéance), lu dans le réglage. */
export async function lireLeDelaiDeFermeture(db: Db): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    "select renouvellement_delai_jours::int as n from plateforme.reglages_abonnement order by decide_le desc, id desc limit 1",
  );
  return rows[0]!.n;
}

/** Le prix mensuel HT d'une offre, à la grille en vigueur un jour donné, en millimes. */
export async function lirePrix(db: Db, offre: string, jour: Jour, unite: number): Promise<number> {
  const { rows } = await db.query<{ p: string }>(
    "select prix_mensuel_ht::text as p from ref.offre_a($1, $2::date)",
    [offre, jour],
  );
  if (!rows[0]) throw new Error(`aucun prix pour ${offre} le ${jour}`);
  return Math.round(Number(rows[0].p) * unite);
}

/** Les places et sociétés incluses et le prix d'une place ou d'une société payante, un jour donné. */
export async function lireLesPlaces(
  db: Db,
  offre: string,
  jour: Jour,
  unite: number,
): Promise<{
  inclus: number;
  prixSiege: number;
  societesIncluses: number;
  prixSociete: number;
}> {
  const { rows } = await db.query<{ inclus: number; siege: string; soc: number; prix_soc: string }>(
    `select sieges_inclus::int as inclus, prix_siege_sup::text as siege,
            organisations_incluses::int as soc, prix_organisation_sup::text as prix_soc
       from ref.offre_a($1, $2::date)`,
    [offre, jour],
  );
  if (!rows[0]) throw new Error(`aucune grille pour ${offre} le ${jour}`);
  return {
    inclus: rows[0].inclus,
    prixSiege: Math.round(Number(rows[0].siege) * unite),
    societesIncluses: rows[0].soc,
    prixSociete: Math.round(Number(rows[0].prix_soc) * unite),
  };
}

const enMillimes = (texte: string | null, unite: number): number =>
  Math.round(Number(texte ?? 0) * unite);

/** « du 01/12/2026 au 31/12/2026 » dans le libellé d'une ligne de relevé. */
function fenetreDuLibelle(libelle: string): { du: Jour; au: Jour } {
  const m = /du (\d\d)\/(\d\d)\/(\d{4}) au (\d\d)\/(\d\d)\/(\d{4})/.exec(libelle);
  if (!m) throw new Error(`libellé de relevé illisible : « ${libelle} »`);
  return { du: `${m[3]}-${m[2]}-${m[1]}`, au: ajouterJours(`${m[6]}-${m[5]}-${m[4]}`, 1) };
}

const CONDITION_LICENCE = `(f.licence_id = $1
             or exists (select 1 from facturation.facture_lignes l
                         where l.facture_id = f.id and l.licence_id = $1))`;

/** Le hachage d'une facture, de ses lignes et de ses encaissements (SQL, pour qu'il soit exact). */
const EMPREINTE = `md5(
  row_to_json(f)::text
  || coalesce((select string_agg(row_to_json(l)::text, '|' order by l.ordinal)
                 from facturation.facture_lignes l where l.facture_id = f.id), '')
  || coalesce((select string_agg(row_to_json(en)::text, '|' order by en.id)
                 from facturation.encaissements en where en.facture_id = f.id), ''))`;

/** Les hachages des factures de la licence : pour prouver qu'aucune n'a bougé entre deux gestes. */
export async function photographier(db: Db, licence: string): Promise<Map<string, string>> {
  await db.query("reset role");
  const { rows } = await db.query<{ id: string; h: string }>(
    `select f.id::text as id, ${EMPREINTE} as h from facturation.factures f
      where ${CONDITION_LICENCE}`,
    [licence],
  );
  return new Map(rows.map((r) => [r.id, r.h]));
}

async function essayerDeModifier(db: Db, sql: string, params: unknown[]): Promise<boolean> {
  await db.query("savepoint essai_de_modification");
  try {
    await db.query(sql, params);
    return false;
  } catch {
    return true;
  } finally {
    await db.query("rollback to savepoint essai_de_modification");
    await db.query("release savepoint essai_de_modification");
  }
}

export async function observer(db: Db, licence: string, cabinet?: string): Promise<Observation> {
  await db.query("reset role");
  const unite = await lireLUnite(db, licence);

  // Les factures de la société, et celles de sa comptabilité qui portent une ligne de la licence.
  const { rows } = await db.query<LigneFacture>(
    `select f.id, f.numero, f.payeur_type, f.nature, f.emise_le::text, f.couvre_du::text,
            f.couvre_au::text, f.montant_ht::text as ht, f.montant_tva::text as tva,
            f.timbre::text, f.montant_ttc::text as ttc, f.taux_tva::text as taux, f.statut,
            f.avoir_de::text, f.ancre::text, e.reste_du::text, e.etat,
            (select array_agg(distinct pi.paiement_id::text)
               from facturation.encaissements en
               join facturation.paiement_imputations pi on pi.encaissement_id = en.id
              where en.facture_id = f.id) as paiements,
            (select ea.du::text from facturation.facture_annuels fa
               join facturation.engagements_annuels ea on ea.id = fa.engagement_id
              where fa.facture_id = f.id) as annuel_du,
            (select (ea.au + 1)::text from facturation.facture_annuels fa
               join facturation.engagements_annuels ea on ea.id = fa.engagement_id
              where fa.facture_id = f.id) as annuel_au,
            ${EMPREINTE} as empreinte
       from facturation.factures f
       left join facturation.encours_v e on e.facture_id = f.id
      where f.nature <> 'recharge' and ${CONDITION_LICENCE}
      order by f.emise_le, f.numero`,
    [licence],
  );

  const factures: Facture[] = [];
  const periodes: PeriodeObservee[] = [];
  const lignesDeReleve: LigneDeReleve[] = [];
  const empreintes = new Map<string, string>();
  for (const r of rows) {
    const annuel = r.annuel_du !== null;
    const { rows: lignesBrutes } = await db.query<{ libelle: string; ht: string }>(
      `select l.libelle, l.montant_ht::text as ht from facturation.facture_lignes l
        where l.facture_id = $1 and ($2::boolean or l.licence_id = $3) order by l.ordinal`,
      [r.id, r.payeur_type === "titulaire", licence],
    );
    const lignes = lignesBrutes.map((l) => ({ libelle: l.libelle, ht: enMillimes(l.ht, unite) }));
    const facture: Facture = {
      id: r.id,
      numero: r.numero,
      payeur: r.payeur_type,
      nature: annuel ? "annuel" : r.payeur_type === "cabinet" ? "releve" : (r.nature as Nature),
      emiseLe: r.emise_le,
      couvreDu: annuel ? r.annuel_du! : r.couvre_du,
      couvreAu: annuel ? r.annuel_au! : r.couvre_au,
      ancre: r.ancre,
      ht: enMillimes(r.ht, unite),
      tva: enMillimes(r.tva, unite),
      timbre: enMillimes(r.timbre, unite),
      ttc: enMillimes(r.ttc, unite),
      tauxMillionnieme: Math.round(Number(r.taux) * 1_000_000),
      resteDu: enMillimes(r.reste_du, unite),
      etat: r.etat ?? "?",
      statut: r.statut,
      avoirDe: r.avoir_de,
      lignes,
      sommeDesLignes: lignes.reduce((s, l) => s + l.ht, 0),
      paiements: r.paiements ?? [],
      empreinte: r.empreinte,
    };
    factures.push(facture);
    empreintes.set(facture.id, facture.empreinte);
    if (facture.payeur === "cabinet") {
      for (const l of lignes) {
        const w = fenetreDuLibelle(l.libelle);
        lignesDeReleve.push({ facture, ...w, ht: l.ht });
      }
    } else {
      periodes.push({
        facture,
        du: facture.couvreDu,
        au: facture.couvreAu,
        ancre: annuel ? r.ancre : r.ancre,
        annuelle: annuel,
        prixCycle: lignes.filter((l) => l.ht > 0).reduce((s, l) => s + l.ht, 0),
        deduction: -lignes.filter((l) => l.ht < 0).reduce((s, l) => s + l.ht, 0),
        lignesNegatives: lignes.filter((l) => l.ht < 0).length,
      });
    }
  }

  // La table des périodes payées, si le moteur la porte.
  const existe = (
    await db.query<{ ok: boolean }>(
      "select to_regclass('facturation.periodes_payees') is not null as ok",
    )
  ).rows[0]!.ok;
  let table: LigneDeLaTable[] | null = null;
  if (existe) {
    const t = await db.query<{
      id: string;
      cause: string;
      du: string;
      au_exclu: string;
      ancre: string;
      prix: string;
      remplace_id: string | null;
      deduction: string;
      facture_id: string | null;
      paiement_id: string | null;
    }>(
      `select id::text, cause, du::text, au_exclu::text, ancre::text, prix_cycle_ht::text as prix,
              remplace_id::text, deduction_ht::text as deduction, facture_id::text, paiement_id::text
         from facturation.periodes_payees where licence_id = $1 order by cree_le, du, id`,
      [licence],
    );
    table = t.rows.map((x) => ({
      id: x.id,
      cause: x.cause,
      du: x.du,
      auExclu: x.au_exclu,
      ancre: x.ancre,
      prixCycleHt: enMillimes(x.prix, unite),
      remplaceId: x.remplace_id,
      deductionHt: enMillimes(x.deduction, unite),
      factureId: x.facture_id,
      paiementId: x.paiement_id,
    }));
  }

  // Les paiements de la société et de sa comptabilité.
  const { rows: pays } = await db.query<{
    id: string;
    objet: string;
    ttc: string;
    paye: boolean;
    impute: string;
    factures: number;
  }>(
    `select p.id, p.objet, p.montant_ttc::text as ttc,
            exists (select 1 from facturation.paiement_evenements e
                     where e.paiement_id = p.id and e.etat = 'paye') as paye,
            coalesce((select sum(en.montant) from facturation.paiement_imputations pi
                        join facturation.encaissements en on en.id = pi.encaissement_id
                       where pi.paiement_id = p.id), 0)::text as impute,
            (select count(distinct en.facture_id)::int from facturation.paiement_imputations pi
               join facturation.encaissements en on en.id = pi.encaissement_id
              where pi.paiement_id = p.id) as factures
       from facturation.paiements_en_ligne p
      where p.licence_id = $1
         or p.montee_demandee_id in (select id from facturation.montees_demandees where licence_id = $1)
         or p.facture_id in (select id from facturation.factures where licence_id = $1)
         or ($2::uuid is not null and p.payeur_tenant_id = $2::uuid)
      order by p.cree_le`,
    [licence, cabinet ?? null],
  );
  const paiements: Paiement[] = pays.map((p) => ({
    id: p.id,
    objet: p.objet,
    ttc: enMillimes(p.ttc, unite),
    paye: p.paye,
    impute: enMillimes(p.impute, unite),
    factures: p.factures,
  }));
  const ids = paiements.map((p) => p.id);

  const un = async (sql: string, params: unknown[]): Promise<number> =>
    Number((await db.query<{ n: string }>(sql, params)).rows[0]!.n);

  const soldeCrediteur = enMillimes(
    (
      await db.query<{ s: string | null }>("select facturation.solde_crediteur($1)::text as s", [
        licence,
      ])
    ).rows[0]!.s,
    unite,
  );
  // Les seconds paiements de la licence ne sont plus une faute : ils font le solde créditeur du
  // titulaire (décision du CEO du 25/11). Reste fautif l'argent reçu en trop côté comptabilité.
  const doubles = await un(
    `select coalesce(sum(montant), 0)::text as n from facturation.paiements_en_double
      where paiement_id = any($1::uuid[]) and licence_id is distinct from $2::uuid`,
    [ids, licence],
  );
  const idsDeReleve = paiements.filter((p) => p.objet === "releve").map((p) => p.id);
  const journal = await un(
    `select count(*)::text as n from audit.event_log
      where action = 'paiement.trop_percu' and object_id = any($1::uuid[])`,
    [idsDeReleve],
  );
  const solde = {
    recu: enMillimes(
      (
        await db.query<{ n: string }>(
          `select coalesce(sum(montant), 0)::text as n from facturation.paiements_en_double
            where licence_id = $1`,
          [licence],
        )
      ).rows[0]!.n,
      unite,
    ),
    impute: enMillimes(
      (
        await db.query<{ n: string }>(
          `select coalesce(sum(en.montant), 0)::text as n
             from facturation.double_imputations i
             join facturation.encaissements en on en.id = i.encaissement_id
             join facturation.paiements_en_double x on x.id = i.double_id
            where x.licence_id = $1`,
          [licence],
        )
      ).rows[0]!.n,
      unite,
    ),
    rendu: enMillimes(
      (
        await db.query<{ n: string }>(
          `select coalesce(sum(r.montant), 0)::text as n from facturation.remboursements r
            where r.double_id in (select id from facturation.paiements_en_double where licence_id = $1)
               or r.paiement_id in (select id from facturation.paiements_en_ligne where licence_id = $1)`,
          [licence],
        )
      ).rows[0]!.n,
      unite,
    ),
  };
  const remboursements = await un(
    `select count(*)::text as n from facturation.remboursements
      where paiement_id = any($1::uuid[])
         or double_id in (select id from facturation.paiements_en_double
                           where licence_id = $2 or paiement_id = any($1::uuid[]))`,
    [ids, licence],
  );
  const negatifs = await un(
    `select count(*)::text as n from facturation.encaissements en
       join facturation.factures f on f.id = en.facture_id
      where en.montant < 0 and ${CONDITION_LICENCE}`,
    [licence],
  );
  const avoirs = factures.filter(
    (f) => f.avoirDe !== null || f.ht < 0 || f.ttc < 0 || !["emise", "payee"].includes(f.statut),
  ).length;

  const acces = (
    await db.query<{
      statut: string;
      offre: string;
      du: string | null;
      au: string | null;
      franchise: string | null;
      jusqu: string | null;
    }>(
      `select statut, offre_code as offre, effet_du::text as du, effet_au::text as au,
              franchise_ht::text as franchise, franchise_jusqu_au::text as jusqu
         from facturation.acces where licence_id = $1 order by created_at, id`,
      [licence],
    )
  ).rows.map((a) => ({
    statut: a.statut,
    offre: a.offre,
    effetDu: a.du,
    effetAu: a.au,
    franchiseHt: enMillimes(a.franchise, unite),
    franchiseJusquAu: a.jusqu,
  }));
  const gardes = await un(
    `select count(*)::text as n from facturation.forfait_historique
      where licence_id = $1
        and (garde_forfait_id is not null or garde_jusqu_au is not null
             or coalesce(ecart_titulaire_ht, 0) <> 0)`,
    [licence],
  );
  const descentes = (
    await db.query<{ offre: string; effet: string; statut: string }>(
      `select offre_code as offre, effet_le::text as effet, statut
         from facturation.descentes_programmees where licence_id = $1 order by demandee_le, id`,
      [licence],
    )
  ).rows.map((d) => ({ offre: d.offre, effetLe: d.effet, statut: d.statut }));
  const resiliations = (
    await db.query<{ effet: string; statut: string }>(
      `select effet_le::text as effet, statut from facturation.resiliations
        where licence_id = $1 order by demandee_le, id`,
      [licence],
    )
  ).rows.map((x) => ({ effetLe: x.effet, statut: x.statut }));
  const sansTarif = await un(
    "select count(*)::text as n from facturation.licences_sans_tarif() where licence_id = $1",
    [licence],
  );

  let mutations: Observation["mutations"] = null;
  const premiere = factures.find((f) => f.payeur === "titulaire");
  if (premiere) {
    mutations = {
      statut: await essayerDeModifier(
        db,
        "update facturation.factures set statut = 'annulee' where id = $1",
        [premiere.id],
      ),
      montant: await essayerDeModifier(
        db,
        "update facturation.factures set montant_ht = montant_ht + 1, montant_ttc = montant_ttc + 1 where id = $1",
        [premiere.id],
      ),
      effacement: await essayerDeModifier(db, "delete from facturation.factures where id = $1", [
        premiere.id,
      ]),
    };
  }

  return {
    unite,
    factures,
    periodes,
    lignesDeReleve,
    table,
    paiements,
    soldeCrediteur,
    tropPercu: doubles + journal,
    solde,
    remboursements,
    encaissementsNegatifs: negatifs,
    avoirsOuAnnulations: avoirs,
    acces,
    gardesDeForfait: gardes,
    descentes,
    resiliations,
    sansTarif: sansTarif > 0,
    mutations,
    empreintes,
  };
}

/** Les taux de TVA et le timbre en vigueur un jour donné : les références de l'invariant I26. */
export async function lireLaFiscalite(
  db: Db,
  jour: Jour,
  unite: number,
): Promise<{ taux: number[]; timbres: number[] }> {
  const t = await db.query<{ r: string }>(
    `select distinct rate::text as r from ref.tva_rates
      where code = 'TVA19' and valid_from <= $1::date and (valid_to is null or valid_to >= $1::date)`,
    [jour],
  );
  const s = await db.query<{ v: string }>(
    `select distinct coalesce(value_num, value_text::numeric)::text as v from ref.socle_params
      where code = 'facture.droit_de_timbre'
        and valid_from <= $1::date and (valid_to is null or valid_to >= $1::date)`,
    [jour],
  );
  return {
    taux: t.rows.map((r) => Math.round(Number(r.r) * 1_000_000)),
    timbres: s.rows.map((r) => Math.round(Number(r.v) * unite)),
  };
}
