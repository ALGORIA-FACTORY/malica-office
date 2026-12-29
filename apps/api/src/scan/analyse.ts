/**
 * 3B — Juger une pièce lue, côté serveur.
 *
 * Relit ce que la base porte — la dernière lecture, les jetons cités, le
 * paramétrage daté —, normalise les montants depuis le texte IMPRIMÉ, contrôle,
 * rend le verdict, et le pose dans `capture.analyses` (append-only : le dernier
 * passage fait foi).
 *
 * Tout passe par la connexion de l'appelant : ce que la RLS ne lui montre pas
 * n'existe pas ici, et une pièce d'un autre tenant répond comme une pièce qui
 * n'existe nulle part (D29).
 *
 * ============================================================== LE TEXTE IMPRIMÉ
 *
 * Les montants de l'extraction (« 1234.560 ») sont déjà passés par le solveur
 * de la lecture. La normalisation repart de ce que la pièce IMPRIME : les
 * jetons cités pour chaque champ, réassemblés dans leur ordre de lecture. C'est
 * ce qui règle le piège des montants coupés en deux jetons (« 1 » et
 * « 234,560 ») : ils se réunissent ici, par leurs citations.
 *
 * ============================================================== LA DATE QUI FAIT FOI
 *
 * Taux, seuils et pack se lisent à la date de la PIÈCE — à défaut, à sa date
 * de réception —, jamais à la date du jour.
 */

import { PackUnavailable } from "@malica/socle/juridictions/tn";
import {
  deviseDeLaPiece,
  devisesDesLignes,
  type DeviseLue,
  type MarqueDeDevise,
} from "@malica/socle/montant-imprime";
import type { Phrase } from "@malica/socle/phrase";
import { depuisUniteMineure, enUnitesExactes } from "@malica/socle/somme-decimale";
import { identiteDuDossier } from "@malica/socle/matricule";
import { sensDecide, sensRetenuDeLaPiece } from "@malica/socle/sens-de-la-piece";

import type { Requete } from "../db.ts";
import { dateDeLaPiece } from "../depots/dates.ts";

/*
 * Les deux noms des matricules ne sont plus écrits ici : ils viennent de la
 * liste unique que l'invite de désignation impose au modèle. Une clé relue à
 * la main et un renommage ailleurs, et la lecture devenait muette — le sens de
 * la pièce et la détection de doublon tombaient à `null` sans que rien ne le
 * dise. C'est le motif récurrent de ce dépôt, et il se ferme par le lien.
 */
import { REFERENCES_QUI_TRANCHENT_LE_SENS } from "../fabrique/recette.ts";
import { lireLesReglesDeLecture } from "../malica/lecture/regles-de-lecture.ts";
import { texteDuMontantCite, type PageToken } from "../malica/lecture/token-plan.ts";
import { consigner } from "../observabilite/journal.ts";

import {
  controlerPiece,
  rendreVerdict,
  cleDeDoublon,
  type ContexteControle,
  type MotifDuVerdict,
  type GrilleDeLaPiece,
  type PieceAControler,
  type ResultatControle,
} from "./controles.ts";
import { confianceParChamp, NEUTRE_DU_MINIMUM } from "./confiance.ts";
import { texteDuHaut } from "./le-haut-de-la-piece.ts";
import { lireLeChange, type ChangeDuJugement } from "./cours-de-change.ts";
import {
  codeNommeParLaMention,
  codeQualifiantLeTitre,
  lireLesMentionsDuTauxNul,
  lireLesTitresDePiece,
  type MentionDuTauxNul,
} from "./mention-du-taux-nul.ts";
import { reservesDesConstats } from "./constats-du-moteur.ts";
import { phrase, raisonDite } from "./dire-le-jugement.ts";
import { pagesNonLuesDe } from "./pages-non-lues.ts";
import { partiesSelonLeSens } from "./parties-selon-le-sens.ts";
import {
  candidatsMontant,
  normaliserMontants,
  tauxNul,
  type EntreeMontants,
  type OrigineDeLaDevise,
  formuleDe,
  type ResultatNormalisation,
} from "./normaliser-montants.ts";
import { appliquerLesPrecisions, CHAMP_DE_LA_DEVISE } from "./precisions-de-lecture.ts";
import { retrouverLesTauxDesLignes } from "./taux-par-ligne.ts";
import {
  lireLesReglagesComptables,
  reglageDesAvoirs,
  reglageDImmobilisation,
} from "./reglages-comptables.ts";

const [NOM_MATRICULE_EMETTEUR, NOM_MATRICULE_CLIENT] = REFERENCES_QUI_TRANCHENT_LE_SENS;

/** Une règle métier qui refuse : son message va jusqu'à l'appelant. */
const refus = (message: string) => Object.assign(new Error(message), { code: "22023" });

const PARAMETRES = [
  "lecture.confiance_reserve",
  "lecture.confiance_bloquante",
  "lecture.tolerance_arrondi_mineure",
  // Au-dela de cet ecart entre la date de la piece et sa reception, la piece
  // est SIGNALEE. Rien ne distinguait une date confirmee d une date acceptee
  // sans la lire, et une facture de janvier confirmee en mars part dans la
  // declaration de mars.
  "piece.ecart_date_jours",
  // Au-dela de cet ecart, ce n'est plus un rattrapage mais une date mal lue (ou
  // un exercice clos) : la date se demande, aucune ecriture ne se propose
  // (OCR-42 : 19/02/2026 lu 19/06/2016).
  "piece.ecart_date_max_jours",
] as const;

/** La bande du haut de la première page, où s'imprime le titre du document. */
export const HAUT_DE_PAGE = 0.25;

/**
 * Le paramétrage daté de la lecture : décimales, seuils de confiance,
 * tolérance d'arrondi. Un paramètre absent est une erreur, jamais un défaut.
 */
export async function lireParametres(
  db: Requete,
  pack: string,
  date: string,
): Promise<Record<(typeof PARAMETRES)[number], number>> {
  const { rows } = await db.query<{ code: string; value_num: string }>(
    `select distinct on (code) code, value_num from ref.socle_params
      where pack_version_id = $1 and code = any($2) and valid_from <= $3::date
        and (valid_to is null or valid_to >= $3::date)
      order by code, valid_from desc`,
    [pack, PARAMETRES, date],
  );
  const p = Object.fromEntries(rows.map((r) => [r.code, Number(r.value_num)]));
  const manquant = PARAMETRES.find((c) => !(c in p));
  if (manquant) throw refus(`Paramètre « ${manquant} » absent du paramétrage au ${date}.`);
  return p as Record<(typeof PARAMETRES)[number], number>;
}

/**
 * Toutes les devises du référentiel, telles que les lecteurs de montants les
 * lisent (`@malica/socle/montant-imprime`) :
 *
 *   — l'exposant et le séparateur décimal, de `ref.devises` (3 et « , » pour
 *     le dinar, 2 pour l'euro, 0 pour le franc CFA) ;
 *   — les marques de TOUTES les devises, chacune avec la sienne : les codes
 *     de `ref.devises` et les marques imprimées de `ref.devises_marques`
 *     (« D.T. », « د.ت », « € », « F CFA »). C'est ce qui permet de dire
 *     qu'une pièce imprime « 100,00 € » et non des dinars.
 *
 * La relecture au plan de jetons, le jugement et la proposition passent tous
 * par ici, et décident de la devise de la pièce par une seule règle
 * (`deviseDeLaPiece`). Un référentiel sans devise est une erreur.
 */
export async function lireLesDevises(db: Requete): Promise<DeviseLue[]> {
  const [{ rows: devises }, { rows: marques }] = await Promise.all([
    db.query<{ code: string; exposant: number; separateur_decimal: string }>(
      `select code, exposant, separateur_decimal from ref.devises order by code collate "C"`,
    ),
    db.query<MarqueDeDevise>(
      `select marque, devise from (
         select code as marque, code as devise from ref.devises
          union
         select marque, devise from ref.devises_marques
       ) m order by marque collate "C", devise collate "C"`,
    ),
  ]);
  if (devises.length === 0) throw new Error("Aucune devise au référentiel.");
  return devises.map((d) => ({
    code: d.code,
    decimales: d.exposant,
    separateurDecimal: d.separateur_decimal,
    marques,
  }));
}

/**
 * L'exposant d'UNE devise (`ref.devises`) : la seule source des décimales
 * d'un montant (revue de #148 — `money.decimals`, l'exposant du pack, en
 * doublait une et s'appliquait à toute devise). Une devise inconnue lève.
 */
export async function exposantDeLaDevise(db: Requete, devise: string): Promise<number> {
  const { rows } = await db.query<{ exposant: number }>(
    `select exposant from ref.devises where code = $1`,
    [devise],
  );
  if (!rows[0]) throw new Error(`devise inconnue du référentiel : ${devise}`);
  return Number(rows[0].exposant);
}

/** L'exposant de la devise d'un pack (`ref.jurisdiction_packs.currency`). */
export async function exposantDuPack(db: Requete, pack: string): Promise<number> {
  const { rows } = await db.query<{ exposant: number }>(
    `select d.exposant from ref.jurisdiction_packs p
       join ref.devises d on d.code = p.currency
      where p.id = $1`,
    [pack],
  );
  if (!rows[0]) throw new Error(`pack inconnu, ou sa devise absente du référentiel : ${pack}`);
  return Number(rows[0].exposant);
}

/**
 * Ce que le titre imprimé d'une pièce dit de sa nature (`ref.titres_de_piece`),
 * dans l'ordre du référentiel. Le contrôle de la nature les lit ; aucune liste
 * de titres n'est écrite en TypeScript.
 */
export async function lireLesTitres(db: Requete): Promise<ContexteControle["titres"]> {
  const { rows } = await db.query<ContexteControle["titres"][number]>(
    `select motif, document_type as "documentType", statut, portee,
            jsonb_build_object('fr', refus, 'en', refus_en, 'ar', refus_ar) as refus
       from ref.titres_de_piece order by rang`,
  );
  return rows;
}

/** Les mots d'un achat dont la TVA peut être exclue, au jour de la pièce. */
export async function lireLesExclusionsDeDeduction(
  db: Requete,
  pack: string,
  jour: string,
): Promise<ContexteControle["exclusionsDeDeduction"]> {
  const { rows } = await db.query<ContexteControle["exclusionsDeDeduction"][number]>(
    `select motif, famille, base_legale from ref.exclusions_de_deduction
      where pack_version_id = $1 and valid_from <= $2::date
        and (valid_to is null or valid_to >= $2::date)
      order by famille collate "C", motif collate "C"`,
    [pack, jour],
  );
  return rows;
}

/**
 * Les mots qui désignent un bien SUSCEPTIBLE d'être immobilisé
 * (`ref.biens_immobilisables`), en vigueur au jour de la pièce, dans un ordre
 * total (binaire : l'ordre ne dépend pas de la langue de la base). Le
 * contrôle `immobilisation_a_trancher` les lit ; aucun mot n'est écrit en
 * TypeScript.
 */
export async function lireLesBiensImmobilisables(
  db: Requete,
  pack: string,
  jour: string,
): Promise<ContexteControle["biensImmobilisables"]> {
  const { rows } = await db.query<ContexteControle["biensImmobilisables"][number]>(
    `select motif, famille, ensemble, role_dans_l_ensemble as role, usage_du_vehicule as usage
       from ref.biens_immobilisables
      where pack_version_id = $1 and valid_from <= $2::date
        and (valid_to is null or valid_to >= $2::date)
      order by famille collate "C", motif collate "C"`,
    [pack, jour],
  );
  return rows;
}

/**
 * Les mots d'un service, en vigueur au jour de la pièce (`ref.charge_famille_rules.service`) : ils
 * disent qu'une désignation n'achète pas le bien qu'elle nomme.
 */
export async function lireLesMotsDeService(
  db: Requete,
  pack: string,
  jour: string,
): Promise<ContexteControle["motsDeService"]> {
  const { rows } = await db.query<ContexteControle["motsDeService"][number]>(
    `select pattern as motif, service from ref.charge_famille_rules
      where pack_version_id = $1 and match_kind = 'designation_pattern' and service is not null
        and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
      order by service collate "C", pattern collate "C"`,
    [pack, jour],
  );
  return rows;
}

/**
 * Le régime de TVA du dossier, d'après sa fiche fiscale en vigueur. Non assujetti, sa TVA est un
 * coût (ANO-LIVE-001). Assujetti en partie, il n'en déduit que `prorata`, entre 0 et 1 ; nul
 * quand tout se déduit, ou que la fiche ne le dit pas.
 */
export async function lireLeRegimeDeTva(
  db: Requete,
  dossier: string,
): Promise<{ nonAssujetti: boolean; prorata: string | null }> {
  const { rows } = await db.query<{ regime_tva: string | null; prorata: string | null }>(
    `select f.regime_tva, trim_scale(f.prorata_tva / 100)::text as prorata
       from identity.fiches_fiscales f
      where f.tenant_id = $1 and f.valid_to is null
      order by f.valid_from desc limit 1`,
    [dossier],
  );
  return {
    nonAssujetti: rows[0]?.regime_tva === "non_assujetti",
    prorata: rows[0]?.prorata ?? null,
  };
}

export async function nonAssujetti(db: Requete, dossier: string): Promise<boolean> {
  return (await lireLeRegimeDeTva(db, dossier)).nonAssujetti;
}

export interface Analyse {
  id: string;
  verdict: string;
  motifs: MotifDuVerdict[];
  controles: ResultatControle[];
  normalisation: ResultatNormalisation;
}

/**
 * Ce qu'une lecture porte, tel que la base le relit pour la juger.
 *
 * ================================================================= POURQUOI
 *
 * Le jugement était tissé dans les requêtes : on ne pouvait le jouer qu'avec
 * une base. Le 30 octobre 2026, il a fallu MESURER combien de pièces
 * reçoivent une écriture juste (`mesure-des-propositions.test.ts`) — sur la
 * vraie chaîne, pas sur une copie qui dériverait. La chaîne est donc coupée
 * en deux : ce qui lit (`analyserPiece`), ce qui juge (`jugerLaLecture`).
 */
export interface LectureAJuger {
  payload: PayloadLu;
  /** Le texte IMPRIMÉ d'un champ cité, jetons réassemblés ; null s'il n'est pas cité. */
  imprime: (champ: string) => string | null;
  /** Le haut de la première page, où s'imprime le titre du document (`texteDuHaut`). */
  titre: string | null;
  /** Tout le texte de la première page : les marques de nature sans équivoque s'y cherchent. */
  textePage?: string | null;
  /** Le sens CONFIRMÉ par une personne, s'il l'a été. */
  sensDit: string | null;
  /**
   * Le type porté par la pièce et son statut : déclaré à l'import, il dit le sens quand ni une
   * personne ni la lecture ne l'ont dit (`sensRetenuDeLaPiece`). Absent : rien de déclaré.
   */
  typeDeLaPiece?: { type: string | null; statut: string | null; coteDeclare?: string | null };
  /** La date de la pièce : lue, à défaut donnée par une personne. */
  date: string | null;
  recueLe: string;
  confianceParChamp: Record<string, number>;
  /**
   * La confiance des seuls jetons cités de chaque champ (`confianceParChamp` avec une
   * désignation neutre) : ce qui distingue un champ mal lu d'un champ que seule la confiance
   * globale abaisse. Absente : la confiance du champ est prise pour la sienne.
   */
  confianceDesJetons?: Record<string, number>;
  doublonDe: string | null;
  /** Les champs du pied qu'une personne a saisis (`capture.precisions`). */
  saisis?: ReadonlySet<string>;
  /**
   * Les champs que la personne a donnés au crayon et qui remplacent la lecture : le nom de
   * l'émetteur corrigé (`issuer`), la date saisie d'une pièce dont la date n'a pas été lue
   * (`document_date`), les montants corrigés (`totals.vat`…). Absent : aucun.
   */
  donnes?: readonly string[];
  /**
   * Le code de TVA que la personne a choisi pour la FACTURE (`totals.tax_code`, 24 décembre
   * 2026) : une facture dont aucun article n'a été lu n'a pas de ligne où le poser.
   */
  codeDeTvaDit?: string | null;
  /** La devise que la personne a dite (`currency`, R7) : elle l'emporte sur toute lecture. */
  deviseDite?: string | null;
  /**
   * La devise du payload n'a pas été lue : le contrat en veut une, la lecture y a mis celle du
   * dossier (drapeau `DEVISE_PAR_DEFAUT`). Absent : la lecture ne le dit pas.
   */
  deviseParDefaut?: boolean;
  /** Les devises que la page imprime, hors des mentions du capital (`devisesDeLaPage`). */
  devisesDeLaPage?: readonly string[];
  /**
   * Deux champs sont-ils cités à des endroits DIFFÉRENTS de la pièce ? Une base et un total égaux
   * ne prouvent une TVA nulle que s'ils sont deux montants imprimés, pas un seul cité deux fois.
   * Absent : rien ne le dit, et rien ne se prouve ainsi.
   */
  citesSeparement?: (a: string, b: string) => boolean;
  /**
   * Les champs qui citent un jeton lu par un modèle de vision, là où l'OCR n'avait rien su lire
   * (drapeau `LU_PAR_IA`, 9 décembre 2026) : prouvés seulement par le calcul, un recoupement ou
   * la personne (`lecture-par-champ.ts`).
   */
  luParIa?: readonly string[];
  /** Les pages de la pièce que la lecture n'a pas lues (`pagesNonLuesDe`). */
  pagesNonLues?: number;
  /** Les drapeaux de la lecture : ce que le moteur a vu contredire les montants s'y lit. */
  drapeaux?: ReadonlyArray<{ field?: unknown; code?: unknown; detail?: unknown }> | null;
  /** La grille d'un autre type que la facture, sous laquelle la pièce a été lue (`grilleHorsFacture`). */
  horsFacture?: GrilleDeLaPiece | null;
}

/** Ce que le référentiel daté dit, pour juger cette lecture-là. */
export interface ReferentielDuJugement {
  parametres: Record<(typeof PARAMETRES)[number], number>;
  /** Toutes les devises du référentiel (`lireLesDevises`). */
  devises: readonly DeviseLue[];
  /** TOUS les taux de TVA en vigueur à la date de la pièce, par code. */
  taux: ReadonlyMap<string, string>;
  /** La devise du dossier, celle de ses livres et de ses droits fixés. */
  deviseDuDossier: string;
  /** Les droits que le paramétrage FIXE (le timbre…), en écriture décimale, par code. */
  droitsFixes: ReadonlyMap<string, string>;
  /**
   * Les codes des droits qui entrent dans la base de la TVA
   * (`ref.fiscal_charges.taxable` : le FODEC). La normalisation les y admet.
   */
  droitsTaxables: ReadonlySet<string>;
  tenant: ContexteControle["tenant"];
  typesDocument: ContexteControle["typesDocument"];
  /** Ce que le titre imprimé dit de la nature de la pièce (`lireLesTitres`). */
  titres: ContexteControle["titres"];
  /** Les mots d'un bien susceptible d'être immobilisé (`lireLesBiensImmobilisables`). */
  biensImmobilisables: ContexteControle["biensImmobilisables"];
  motsDeService: ContexteControle["motsDeService"];
  exclusionsDeDeduction: ContexteControle["exclusionsDeDeduction"];
  /** Le seuil et le traitement d'un bien de faible valeur, arrêtés pour le dossier. */
  immobilisation: ContexteControle["immobilisation"];
  /** Le traitement d'un avoir, arrêté pour le dossier (`reglageDesAvoirs`). */
  avoirs: ContexteControle["avoirs"];
  mentionsObligatoires: ContexteControle["mentionsObligatoires"];
  doublonProbable: string | null;
  /** La règle de change et les cours applicables (`lireLeChange`). */
  change: ChangeDuJugement | null;
  /** La forme de lecture du matricule fiscal du pack (`lireLesReglesDeLecture`). */
  formatDuMatricule: ContexteControle["formatDuMatricule"];
  /**
   * Les mentions d'exonération imprimables et le code du taux nul que chacune nomme
   * (`lireLesMentionsDuTauxNul`) : EXO et EXPORT tiennent tous deux une facture à TVA nulle,
   * la mention imprimée les sépare.
   */
  mentionsDuTauxNul: readonly MentionDuTauxNul[];
  /** Les intitulés imprimés d'un document (`lireLesTitresDePiece`) : « FACTURE »… */
  titresDePiece: readonly string[];
}

/** La part de l'extraction que le jugement relit. */
interface PayloadLu {
  issuer?: string | null;
  document_date?: string | null;
  document_kind?: string | null;
  currency?: string | null;
  lines?: Array<{ tax_code?: string | null; base_ht?: string | null }>;
  articles?: Array<{
    designation?: string | null;
    quantity?: string | null;
    unit_price_ht?: string | null;
    unit_price_ttc?: string | null;
    total_ht?: string | null;
    tax_code?: string | null;
  }>;
  other_charges?: Array<{ code?: string | null; amount?: string | null }>;
  references?: Record<string, string>;
  totals?: {
    base_ht?: string | null;
    vat?: string | null;
    ttc?: string | null;
    withholding?: string | null;
  };
}

/**
 * Le sens retenu : celui que la personne a dit, à défaut celui de la lecture, à défaut le type
 * déclaré à l'import (pilote du 12 décembre 2026 : une vente déclarée et non lue n'avait aucun
 * sens au jugement, quand la proposition et la liste la tenaient pour une vente). La règle est
 * celle du Socle (`sensRetenuDeLaPiece`) ; un type lu qui n'est pas une facture passe tel quel,
 * comme avant, pour le contrôle de la nature de la pièce.
 */
const sensRetenu = (
  l: Pick<LectureAJuger, "sensDit" | "payload" | "typeDeLaPiece">,
): string | null =>
  l.sensDit ?? l.payload.document_kind ?? sensRetenuDeLaPiece({ ...l.typeDeLaPiece })?.sens ?? null;

/** Le texte imprimé des montants cités, à côté desquels une devise s'imprime. */
const textesDesMontants = (l: LectureAJuger): Array<string | null> =>
  [
    ...(l.payload.lines ?? []).map((_, i) => `lines[${i}].base_ht`),
    "totals.base_ht",
    "totals.vat",
    "totals.ttc",
    "totals.withholding",
    ...(l.payload.other_charges ?? []).map((_, i) => `other_charges[${i}].amount`),
  ].map((champ) => l.imprime(champ));

/** La devise d'une lecture : son code, son origine ; sans code, la raison. */
type DeviseJugee = { origine: OrigineDeLaDevise } & (
  { code: string } | { code: null; pourquoi: Phrase }
);

/**
 * La devise de la pièce, et ce qui la prouve (25 décembre 2026). Pure.
 *
 * Celle qu'une personne a dite l'emporte. Sinon la règle est `deviseDeLaPiece`, sur les montants
 * cités. Quand elle ne trouve rien et retombe sur le dossier, la PAGE est relue : si elle
 * n'imprime que la devise du dossier (« arrêtée à la somme de cent dinars »), c'est elle ; sinon
 * la devise est à confirmer. Les montants se lisent alors dans celle du dossier, et aucune
 * écriture ne se propose : une devise étrangère vue ailleurs sur la page ne se prend pas seule.
 */
function jugerLaDevise(
  l: LectureAJuger,
  r: ReferentielDuJugement,
  textes: readonly (string | null)[],
): DeviseJugee {
  if (l.deviseDite)
    return {
      code: l.deviseDite,
      origine: { source: "dite", aConfirmer: false, imprimees: [] },
    };
  const marques = r.devises[0]?.marques ?? [];
  const lue = l.deviseParDefaut ? null : l.payload.currency;
  const d = deviseDeLaPiece(lue, textes, marques, r.deviseDuDossier);
  if (d.code === null) {
    const total = l.imprime("totals.ttc");
    const duTotal = devisesDesLignes([total ?? ""], marques, []);
    return {
      code: null,
      pourquoi: d.pourquoi,
      origine: {
        source: null,
        aConfirmer: true,
        imprimees: d.imprimees.map((code) => ({
          code,
          total: duTotal.length === 1 && duTotal[0] === code ? total : null,
        })),
      },
    };
  }
  const page = l.devisesDeLaPage ?? [];
  const pageDuDossier = page.length === 1 && page[0] === r.deviseDuDossier;
  const certaine = (source: OrigineDeLaDevise["source"]): DeviseJugee => ({
    code: d.code,
    origine: { source, aConfirmer: false, imprimees: [] },
  });
  if (d.source === "lue") {
    const citee = devisesDesLignes(
      textes.map((t) => t ?? ""),
      marques,
      [],
    ).includes(d.code);
    if (d.code !== r.deviseDuDossier || citee || page.includes(d.code)) return certaine("lue");
    // Lue, mais imprimée nulle part. Une page sans aucune devise garde son écriture, au nom du
    // dossier ; une page qui n'imprime qu'une AUTRE devise contredit la lecture : à confirmer.
    if (page.length === 0) return certaine("dossier");
  }
  if (d.source === "imprimee") return certaine("imprimee");
  if (pageDuDossier) return certaine("imprimee");
  return {
    code: d.code,
    origine: {
      source: "dossier",
      aConfirmer: true,
      imprimees: page.map((code) => ({ code, total: null })),
    },
  };
}

/** Deux jetons sur la même ligne imprimée : leurs hauteurs se recouvrent de moitié au moins. */
const surLaMemeLigne = (a: PageToken, b: PageToken) =>
  a.page === b.page &&
  Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) >= 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0);

/** Le texte de la pièce, ligne imprimée par ligne imprimée, toutes pages. */
function lignesImprimees(plan: readonly PageToken[]): string[] {
  const lignes: PageToken[][] = [];
  for (const t of [...plan].sort((a, b) => a.page - b.page || a.y0 - b.y0)) {
    const ligne = lignes.findLast((x) => surLaMemeLigne(x[0]!, t));
    if (ligne) ligne.push(t);
    else lignes.push([t]);
  }
  return lignes.map((x) =>
    x
      .sort((a, b) => a.ordinal - b.ordinal)
      .map((t) => t.text)
      .join(" "),
  );
}

/** Les repères d'une ligne qui ne parle pas des montants de la pièce (`ref.mentions_hors_devise`). */
async function lireLesMentionsHorsDevise(db: Requete): Promise<string[]> {
  const { rows } = await db.query<{ forme: string }>(
    `select forme from ref.mentions_hors_devise order by forme collate "C"`,
  );
  return rows.map((r) => r.forme);
}

/**
 * Normaliser les montants d'une lecture, depuis le texte IMPRIMÉ de ses
 * champs cités et le référentiel daté. Pure.
 */
function normaliserLaLecture(l: LectureAJuger, r: ReferentielDuJugement): ResultatNormalisation {
  const { payload } = l;
  /*
   * La personne a dit la devise, et c'est elle qui décide. Sur une pièce à deux devises, un montant
   * imprimé dans l'AUTRE ne se lit pas à sa valeur faciale (« 4 080,000 TND » n'est pas 4 080
   * euros) : il manque, et se saisit. Quand aucun montant ne porte la devise dite, la personne
   * contredit la marque imprimée ou lue de travers : les montants se lisent dans la sienne.
   */
  const devisesDe = (texte: string | null) =>
    devisesDesLignes([texte ?? ""], r.devises[0]?.marques ?? [], []);
  const dite = l.deviseDite;
  const ecarterLesAutres =
    !!dite && textesDesMontants(l).some((texte) => devisesDe(texte).includes(dite));
  const brut = (champ: string): string | null => {
    const texte = l.imprime(champ);
    return ecarterLesAutres && devisesDe(texte).some((d) => d !== dite) ? null : texte;
  };
  const p = r.parametres;
  const lignes = payload.lines ?? [];
  const droits = payload.other_charges ?? [];
  const sansTaux = lignes.find((x) => !x.tax_code || !r.taux.has(x.tax_code));
  const dateRef = l.date ?? l.recueLe;

  /**
   * Ce que la pièce imprime, et rien de retenu : la raison seule — et la
   * devise de la pièce quand elle s'est décidée.
   */
  const rien = (pourquoi: Phrase, devise: string | null): ResultatNormalisation => ({
    etat: "illisible",
    devise,
    parConvention: false,
    montants: {
      bases: lignes.map(() => ({ ht: null, taux: "" })),
      tva: null,
      autres: droits.map(() => null),
      ttc: null,
    },
    /*
     * Ce que la pièce imprime, même ici — surtout ici.
     *
     * La pièce continue d'imprimer ses totaux : les déclarer absents
     * ajouterait un reproche faux à un reproche juste (5 octobre 2026).
     *
     * Sans ligne par taux, la base imprimée est le HT global du pied :
     * une facture qui ne ventile pas sa TVA porte quand même sa base.
     */
    imprime: {
      bases:
        lignes.length === 0
          ? [brut("totals.base_ht")]
          : lignes.map(
              (_, i) =>
                brut(`lines[${i}].base_ht`) ??
                (lignes.length === 1 ? brut("totals.base_ht") : null),
            ),
      tva: brut("totals.vat"),
      autres: droits.map((_, i) => brut(`other_charges[${i}].amount`)),
      ttc: brut("totals.ttc"),
    },
    confiance: 0,
    conventions: [],
    lecturesValides: 0,
    /*
     * Aucun total n'a été écarté ici : on s'arrête AVANT la moindre
     * lecture de montant. Dire le contraire ferait porter à la pièce un
     * défaut qu'elle n'a pas.
     */
    totalNonLu: null,
    ligneNonLue: null,
    deduits: [],
    fermes: [],
    ...raisonDite([pourquoi]),
  });

  /*
   * L'EXPOSANT EST CELUI DE LA DEVISE DE LA PIÈCE (30 octobre 2026).
   *
   * Les montants se lisaient aux décimales du PACK (`money.decimals`, trois
   * pour la Tunisie), quelle que soit la devise imprimée : « 1 234,56 € »
   * s'y lisait en millimes. L'exposant vient de `ref.devises`, pour la devise
   * de la pièce ; une devise qu'il ne connaît pas ne se lit pas.
   *
   * ET LA DEVISE DE LA PIÈCE SE CONFRONTE À CE QU'ELLE IMPRIME (revue de la
   * PR 144) : « 100,00 € » sans devise lue partait en 100,000 DINARS. La règle
   * est `deviseDeLaPiece`, la même qu'à la relecture : une marque étrangère
   * décide d'une devise non lue, contredit une devise lue, et seule une pièce
   * qui n'imprime AUCUNE marque prend celle du dossier.
   */
  const decidee = jugerLaDevise(l, r, textesDesMontants(l));
  if (decidee.code === null) return rien(decidee.pourquoi, null);
  const devise = decidee.code;
  const deLaPiece = r.devises.find((d) => d.code === devise);
  if (!deLaPiece) return rien(phrase("jugement.m.devise_inconnue", { devise }), null);
  const lecture = { ...deLaPiece, toleranceMineure: p["lecture.tolerance_arrondi_mineure"] };
  // Un droit fixé l'est dans la devise du dossier : il n'ancre rien sur une
  // pièce libellée dans une autre. Converti sur ses chiffres, jamais par un
  // flottant : un droit plus précis que la devise est une erreur du
  // référentiel, et elle se dit au lieu de s'arrondir.
  const enMineur = (fixe: string | undefined) =>
    fixe !== undefined && devise === r.deviseDuDossier
      ? Number(enUnitesExactes(fixe, lecture.decimales))
      : undefined;
  // Le chemin de citation de chaque montant : `fermes` nomme les champs ainsi.
  const chemins: Record<string, string> = {
    pied0: "totals.base_ht",
    htTotal: "totals.base_ht",
    tva: "totals.vat",
    ttc: "totals.ttc",
    retenue: "totals.withholding",
    ...Object.fromEntries(
      lignes.map((_, i) => [
        `ht${i}`,
        brut(`lines[${i}].base_ht`) !== null || lignes.length > 1
          ? `lines[${i}].base_ht`
          : "totals.base_ht",
      ]),
    ),
    ...Object.fromEntries(droits.map((_, i) => [`autre${i}`, `other_charges[${i}].amount`])),
  };
  const autres = droits.map((d, i) => {
    const b = brut(`other_charges[${i}].amount`);
    const attendu = d.code ? enMineur(r.droitsFixes.get(d.code)) : undefined;
    // Le référentiel dit si le droit entre dans la base de la TVA.
    const taxable = d.code ? r.droitsTaxables.has(d.code) : false;
    // Un droit nommé dont le montant n'est pas cité reste dans l'équation :
    // il ne s'y retient que si le paramétrage le fixe et que la facture le
    // prouve (`normaliser-montants.ts`, « ce que la facture prouve »).
    if (attendu !== undefined) return { brut: b, attendu, taxable };
    return taxable ? { brut: b, taxable } : (b ?? { brut: null });
  });

  /*
   * ============================================= LE TAUX QUE LA FACTURE PROUVE
   *
   * Sans ligne par taux lue, ou avec un code que le paramétrage ignore
   * (« TVA_19 » pour « TVA19 »), la pièce restait sans écriture. Sur une
   * facture qui imprime sa base, sa TVA et son total, un taux se PROUVE à
   * deux conditions :
   *
   *   — sous lui, et sous lui seul, la facture entière tient : la TVA vaut
   *     arrondi(HT × taux), le total la somme ;
   *   — aucun MÉLANGE des autres taux en vigueur ne donne la même TVA. Revue
   *     de la PR 142 : 1 000 à 7 % et 1 000 à 19 % font 260 sur 2 000, soit
   *     13 % — un taux du paramétrage, et pourtant deux lignes. Un rapport
   *     TVA ÷ HT compris entre deux autres taux est toujours un mélange
   *     possible ; seul le taux le plus haut en vigueur, ou le plus bas, ne
   *     l'est pas.
   *
   * Le total doit être LU : sans lui, le taux serait une seconde valeur
   * déduite, et une pièce n'en porte jamais deux. Sinon : « taux de TVA à
   * préciser », et rien n'est proposé.
   */
  if (lignes.length === 0 || (lignes.length === 1 && sansTaux)) {
    const ht = brut("lines[0].base_ht") ?? brut("totals.base_ht");
    const tva = brut("totals.vat");
    const ttc = brut("totals.ttc");
    const lu = sansTaux?.tax_code ?? null;
    /*
     * LA TVA QUE LA FACTURE N'IMPRIME PAS (24 décembre 2026). Une facture exonérée ou d'export
     * imprime souvent sa base et son total, sans ligne de TVA : elle restait « à préciser ». Le
     * total lu vaut la base et les droits lus : la TVA est nulle, l'arithmétique le prouve. Deux
     * conditions : la base et le total sont deux montants imprimés (un « total » cité deux fois ne
     * prouve rien), et seul un taux NUL peut tenir. Le code reste nommé par la mention ou choisi.
     */
    const champDeLaBase = brut("lines[0].base_ht") !== null ? "lines[0].base_ht" : "totals.base_ht";
    const tvaNonImprimee =
      tva === null &&
      ht !== null &&
      ttc !== null &&
      // La base saisie au pied vaut celle de la ligne : c'est elle qui se compare au total.
      l.citesSeparement?.(
        l.saisis?.has("totals.base_ht") ? "totals.base_ht" : champDeLaBase,
        "totals.ttc",
      ) === true;
    if (ht === null || ttc === null || (tva === null && !tvaNonImprimee))
      return rien(phrase("jugement.m.taux_non_lus"), devise);
    const tiennent = [...r.taux].flatMap(([code, taux]) => {
      if (tvaNonImprimee && !tauxNul(taux)) return [];
      const n = normaliserMontants(
        {
          bases: [{ ht, taux, pied: brut("totals.base_ht") }],
          tva,
          autres,
          ttc,
          retenue: brut("totals.withholding"),
          chemins: {
            ...chemins,
            ht0: champDeLaBase,
          },
        },
        lecture,
      );
      // Le taux se PROUVE par une TVA et un total lus, jamais par une valeur déduite.
      return n.etat === "tranche" &&
        n.deduits.length === 0 &&
        n.totalNonLu === null &&
        (n.montants.tva !== null || tvaNonImprimee)
        ? [{ code, taux, n }]
        : [];
    });
    const valeurs = [...r.taux.values()].map(Number);
    const extreme = (taux: string) =>
      Number(taux) === Math.max(...valeurs) || Number(taux) === Math.min(...valeurs);
    /*
     * DEUX TAUX DE MÊME VALEUR (23 décembre 2026, pilote, « FACTURE EXPORT ») : EXO et EXPORT
     * valent zéro, et la facture tient sous les deux. L'arithmétique ne les sépare jamais ; la
     * mention imprimée, si (décision du dirigeant du 5 novembre 2026,
     * `mention-du-taux-nul.ts`). Sans mention, ou avec deux mentions de codes différents, rien
     * n'est nommé : le taux reste à préciser.
     */
    const memeValeur =
      tiennent.length > 1 && new Set(tiennent.map((t) => Number(t.taux))).size === 1;
    const candidates = r.mentionsDuTauxNul.filter((m) => tiennent.some((t) => t.code === m.code));
    // Le titre d'abord : « FACTURE EXPORT » nomme EXPORT même quand la remarque du pied dit
    // aussi « exonération ». Seule la mention qui qualifie l'intitulé compte : une raison
    // sociale « IMPORT EXPORT » du haut de la page se lit avec la page, où deux mentions de
    // codes différents ne nomment rien.
    const mention = memeValeur
      ? (codeQualifiantLeTitre(l.titre, r.titresDePiece, candidates) ??
        codeNommeParLaMention(l.textePage, candidates))
      : null;
    /*
     * Sans mention, le code que la PERSONNE a donné aux articles (le crayon, `articles[i].tax_code`,
     * déjà admis par `app.precision_de_lecture`) départage, s'il est un et l'un de ceux qui tiennent.
     * Un code seulement lu ne départage jamais : c'est la lecture qu'on juge.
     */
    const donnes = new Set(l.donnes ?? []);
    const codesDits = new Set([
      ...(l.payload.articles ?? []).flatMap((a, i) =>
        donnes.has(`articles[${i}].tax_code`) && a.tax_code ? [a.tax_code] : [],
      ),
      // Le code dit pour la facture entière, quand aucun article n'a été lu.
      ...(l.codeDeTvaDit ? [l.codeDeTvaDit] : []),
    ]);
    const ditParLaPersonne =
      memeValeur && !mention && codesDits.size === 1
        ? tiennent.find((t) => codesDits.has(t.code))
        : undefined;
    const retenus = mention
      ? tiennent.filter((t) => t.code === mention.code)
      : ditParLaPersonne
        ? [ditParLaPersonne]
        : tiennent;
    if (retenus.length !== 1 || !extreme(retenus[0]!.taux)) {
      const refus = rien(
        retenus.length === 0
          ? phrase("jugement.m.taux_aucun", { date: dateRef })
          : phrase("jugement.m.taux_plusieurs", {
              codes: retenus.map((t) => t.code).join(", "),
            }),
        devise,
      );
      // Des taux de même valeur : le choix de la personne les sépare (le crayon de l'article).
      return memeValeur && retenus.length > 1
        ? { ...refus, tauxAChoisir: retenus.map((t) => t.code) }
        : refus;
    }
    const [{ code, n }] = retenus as [(typeof retenus)[number]];
    const codesQuiTiennent = tiennent.map((t) => t.code).join(", ");
    return {
      ...n,
      // Une TVA prouvée nulle est retenue comme telle : ce qui se calcule dessus en dépend.
      ...(tvaNonImprimee ? { montants: { ...n.montants, tva: 0 } } : {}),
      deduits: [
        {
          champ: "lines[0].tax_code",
          valeur: code,
          ...formuleDe(
            ditParLaPersonne
              ? phrase("jugement.f.taux_dit", { codes: codesQuiTiennent, date: dateRef, code })
              : mention
                ? phrase("jugement.f.taux_mention", {
                    codes: codesQuiTiennent,
                    date: dateRef,
                    mention: mention.forme,
                    code,
                  })
                : phrase("jugement.f.taux_seul", { date: dateRef }),
          ),
          operandes: {
            ht,
            tva: tva ?? "",
            ttc,
            imprime: lu ?? "",
            ...(mention ? { mention: mention.forme } : {}),
          },
        },
        ...(tvaNonImprimee
          ? [
              {
                champ: "totals.vat",
                valeur: depuisUniteMineure(0, lecture.decimales),
                ...formuleDe(phrase("jugement.f.tva_nulle")),
                operandes: { ht, ttc },
              },
            ]
          : []),
      ],
      ...raisonDite([
        ...(n.dites ?? []),
        ditParLaPersonne
          ? phrase("jugement.m.taux_dit", { code })
          : mention
            ? phrase("jugement.m.taux_mention", { code, mention: mention.forme })
            : phrase("jugement.m.taux_deduit", { code }),
      ]),
    };
  }
  /*
   * ======================== PLUSIEURS LIGNES, DES CODES ABSENTS (OCR-44, 27 nov. 2026)
   *
   * Un achat manuscrit à quatre taux, lu juste, sortait « les montants ne se
   * recoupent pas » : aucune ligne ne portait de code, et « taux inconnu »
   * tenait lieu de raison. La facture imprime pourtant sa TVA et son total :
   * un partage des taux entre les lignes sans code, UN SEUL, les fait tenir.
   * Il se retrouve (`taux-par-ligne.ts`), se DIT (valeurs déduites, réserve au
   * cabinet) et ne se devine jamais : deux partages possibles, ou aucun, et la
   * pièce reste à préciser — pour la vraie raison.
   */
  if (sansTaux) {
    const lireMineur = (texte: string | null): number | null => {
      if (texte === null) return null;
      const lectures = candidatsMontant(texte, lecture);
      return lectures.length === 1 ? lectures[0]!.mineur : null;
    };
    const basesImprimees = lignes.map((_, i) => brut(`lines[${i}].base_ht`));
    const tvaImprimee = brut("totals.vat");
    const trouve = retrouverLesTauxDesLignes(
      {
        codes: lignes.map((x) => x.tax_code),
        bases: basesImprimees.map(lireMineur),
        tva: lireMineur(tvaImprimee),
        taux: r.taux,
        tolerance: lecture.toleranceMineure,
      },
      (codes) => {
        const n = normaliserMontants(
          {
            bases: lignes.map((_, i) => ({
              ht: basesImprimees[i] ?? null,
              taux: r.taux.get(codes[i]!)!,
            })),
            htTotal: brut("totals.base_ht"),
            tva: tvaImprimee,
            autres,
            ttc: brut("totals.ttc"),
            retenue: brut("totals.withholding"),
            chemins,
          },
          lecture,
        );
        // Comme pour une ligne seule : le taux se prouve par une TVA et un total LUS.
        return n.etat === "tranche" &&
          n.deduits.length === 0 &&
          n.totalNonLu === null &&
          n.montants.tva !== null
          ? n
          : null;
      },
    );
    if (trouve.issue === "un") {
      const { codes, normalisation: n } = trouve;
      const deduits = lignes.flatMap((x, i) =>
        x.tax_code && r.taux.has(x.tax_code)
          ? []
          : [
              {
                champ: `lines[${i}].tax_code`,
                valeur: codes[i]!,
                ...formuleDe(phrase("jugement.f.taux_de_la_ligne", { date: dateRef })),
                operandes: {
                  base: basesImprimees[i] ?? "",
                  tva: tvaImprimee ?? "",
                  ttc: brut("totals.ttc") ?? "",
                  imprime: x.tax_code ?? "",
                },
              },
            ],
      );
      return {
        ...n,
        deduits,
        ...raisonDite([...(n.dites ?? []), phrase("jugement.m.taux_des_lignes")]),
      };
    }
    if (trouve.issue === "aucun")
      return rien(phrase("jugement.m.partage_aucun", { date: dateRef }), devise);
    if (trouve.issue === "plusieurs") return rien(phrase("jugement.m.partage_plusieurs"), devise);
    return rien(
      phrase("jugement.m.taux_inconnu", { code: sansTaux.tax_code ?? "—", date: dateRef }),
      devise,
    );
  }

  const entree: EntreeMontants = {
    bases: lignes.map((x, i) => ({
      ht: brut(`lines[${i}].base_ht`) ?? (lignes.length === 1 ? brut("totals.base_ht") : null),
      taux: r.taux.get(x.tax_code!)!,
      // Le HT du pied, si la ligne ne se lit pas (29 octobre 2026).
      pied: lignes.length === 1 ? brut("totals.base_ht") : null,
    })),
    // Plusieurs taux : le HT du pied prouve une base illisible.
    htTotal: lignes.length > 1 ? brut("totals.base_ht") : null,
    tva: brut("totals.vat"),
    autres,
    ttc: brut("totals.ttc"),
    retenue: brut("totals.withholding"),
    chemins,
  };
  const n = normaliserMontants(entree, lecture);
  /*
   * LA SAISIE QUI NE TIENT PAS, À TAUX NUL (21 novembre 2026). Au pilote, un
   * per diem à l'export : base saisie 0,00, total 360. La saisie l'emporte
   * toujours sur la lecture, et la facture ne tient pas. Sans elle, le taux
   * nul prouverait la base : on la PROPOSE, la personne la prend d'un geste.
   */
  const saisie = l.saisis?.has("totals.base_ht") || l.saisis?.has("lines[0].base_ht");
  if (n.etat === "tranche" || !saisie || lignes.length !== 1 || !tauxNul(entree.bases[0]!.taux))
    return n;
  const sansLaSaisie = normaliserMontants(
    { ...entree, bases: [{ ht: null, taux: entree.bases[0]!.taux }] },
    lecture,
  );
  const base = sansLaSaisie.deduits.find((d) => d.champ === "lines[0].base_ht");
  return sansLaSaisie.etat === "tranche" && base ? { ...n, baseProposee: base.valeur } : n;
}

/**
 * Juger une lecture : ses montants normalisés, ses contrôles motivés, son
 * verdict. Pure — c'est la chaîne même qu'`analyserPiece` pose en base.
 */
/** Le champ du pied que la base, la TVA ou le TTC d'une ligne unique non gardée désignent. */
const DU_PIED: Readonly<Record<string, string>> = {
  base_ht: "totals.base_ht",
  vat_amount: "totals.vat",
  ttc: "totals.ttc",
};

/**
 * La confiance des seuls champs que la lecture porte (23 décembre 2026).
 *
 * Pilote, « FACTURE EXPORT » : la lecture cite la base de sa ligne de TVA, puis l'écarte (sa TVA
 * ou son TTC ne se lit pas, `read-piece.ts`). La citation restait, et avec elle un doute « Ligne
 * TVA 1 · Base HT » que la personne ne pouvait pas régler : la précision d'une ligne absente est
 * refusée (`refus.precision.ligne_inconnue`). Le champ d'une ligne non gardée ne se juge donc pas
 * comme une ligne. Sans aucune ligne gardée, la première est la facture à un seul taux : sa
 * base, sa TVA et son TTC sont ceux du pied, que la personne règle au crayon du pied (le
 * jugement lit déjà la base de la ligne au pied, `appliquerLesPrecisions`). Un champ du pied
 * déjà cité garde sa propre confiance.
 */
export function surLesLignesLues(
  confiance: Readonly<Record<string, number>>,
  lignes: number,
): Record<string, number> {
  const rendu: Record<string, number> = {};
  const renvois: Array<[string, number]> = [];
  for (const [champ, c] of Object.entries(confiance)) {
    const m = /^lines\[(\d+)\]\.(\w+)$/.exec(champ);
    if (!m || Number(m[1]) < lignes) {
      rendu[champ] = c;
      continue;
    }
    const pied = lignes === 0 && m[1] === "0" ? DU_PIED[m[2]!] : undefined;
    if (pied) renvois.push([pied, c]);
  }
  for (const [pied, c] of renvois) if (!(pied in rendu)) rendu[pied] = c;
  return rendu;
}

export function jugerLaLecture(
  l: LectureAJuger,
  r: ReferentielDuJugement,
): {
  normalisation: ResultatNormalisation;
  controles: ResultatControle[];
  verdict: string;
  motifs: Analyse["motifs"];
} {
  const normalisation: ResultatNormalisation = {
    ...normaliserLaLecture(l, r),
    origineDeLaDevise: jugerLaDevise(l, r, textesDesMontants(l)).origine,
  };
  const refs = l.payload.references ?? {};
  const typeDit =
    l.typeDeLaPiece?.statut === "a_confirmer" || l.typeDeLaPiece?.statut === "confirme"
      ? l.typeDeLaPiece.type
      : null;
  // Un montant de facture lu, ou un autre type à écriture dit par la personne : la pièce se juge
  // comme avant.
  const autreTypeDit =
    typeDit !== null &&
    typeDit !== l.horsFacture?.type &&
    r.typesDocument.some((t) => t.code === typeDit && t.porteEcriture);
  const { bases, tva, ttc } = normalisation.imprime;
  const horsFacture =
    l.horsFacture &&
    !autreTypeDit &&
    tva === null &&
    ttc === null &&
    bases.every((ht) => ht === null)
      ? l.horsFacture
      : null;
  const aControler: PieceAControler = {
    documentKind: sensRetenu(l),
    titre: l.titre,
    textePage: l.textePage ?? null,
    typeDit,
    emetteur: {
      nom: l.payload.issuer || null,
      identifiantFiscal: refs[NOM_MATRICULE_EMETTEUR] ?? null,
    },
    destinataire: { nom: null, identifiantFiscal: refs[NOM_MATRICULE_CLIENT] ?? null },
    numero: refs["numero"] ?? null,
    date: l.date,
    montants: normalisation,
    tvaImprimeeParTaux: (l.payload.lines ?? []).map((_, i) => l.imprime(`lines[${i}].vat_amount`)),
    confianceParChamp: surLesLignesLues(l.confianceParChamp, l.payload.lines?.length ?? 0),
    ...(l.confianceDesJetons
      ? {
          confianceDesJetons: surLesLignesLues(l.confianceDesJetons, l.payload.lines?.length ?? 0),
        }
      : {}),
    ...(l.donnes?.length ? { donnesParLaPersonne: l.donnes } : {}),
    ...(l.luParIa?.length ? { luParIa: l.luParIa } : {}),
    ...(l.pagesNonLues ? { pagesNonLues: l.pagesNonLues } : {}),
    constatsDuMoteur: reservesDesConstats(l.drapeaux, l.donnes ?? []),
    ...(horsFacture ? { horsFacture } : {}),
    reception: { doublonDe: l.doublonDe, recueLe: l.recueLe },
    // Le sens CONFIRMÉ par la personne (20 octobre 2026), qu'il redise la
    // lecture ou la corrige : c'est lui qui est retenu (voir plus haut).
    sensConfirme: l.sensDit !== null,
    articles: (l.payload.articles ?? []).flatMap((a) =>
      a.designation?.trim()
        ? [
            {
              designation: a.designation,
              quantite: a.quantity ?? null,
              prixUnitaireHt: a.unit_price_ht ?? null,
              totalHt: a.total_ht ?? null,
              prixUnitaireTtc: a.unit_price_ttc ?? null,
              tauxDeTva: (a.tax_code ? r.taux.get(a.tax_code) : undefined) ?? null,
            },
          ]
        : [],
    ),
  };
  const contexte: ContexteControle = {
    tenant: r.tenant,
    typesDocument: r.typesDocument,
    titres: r.titres,
    biensImmobilisables: r.biensImmobilisables,
    motsDeService: r.motsDeService,
    exclusionsDeDeduction: r.exclusionsDeDeduction,
    immobilisation: r.immobilisation,
    avoirs: r.avoirs,
    mentionsObligatoires: r.mentionsObligatoires,
    seuilConfianceReserve: r.parametres["lecture.confiance_reserve"],
    seuilConfianceBloquant: r.parametres["lecture.confiance_bloquante"],
    ecartDateJours: r.parametres["piece.ecart_date_jours"],
    ecartDateMaxJours: r.parametres["piece.ecart_date_max_jours"],
    doublonProbable: r.doublonProbable,
    deviseDuDossier: r.deviseDuDossier,
    change: r.change,
    formatDuMatricule: r.formatDuMatricule,
  };
  const controles = controlerPiece(aControler, contexte);
  const { verdict, motifs } = rendreVerdict(controles);
  return { normalisation, controles, verdict, motifs };
}

/**
 * La version des règles du jugement : avec l'empreinte des référentiels de
 * mots (`versionDuJugement`), elle est posée sur chaque analyse
 * (`capture.analyses.regles`).
 *
 * ================================================================= POURQUOI
 *
 * Le 30 octobre 2026 (PR 142), le Socle a appris à déduire ce que la facture
 * prouve et propose bien plus souvent. Mais `capture.analyses` est en ajout
 * seul et le dernier passage fait foi : une pièce jugée la veille gardait son
 * ancien verdict, et le cabinet lisait « le Socle ne propose rien » là où les
 * règles du jour proposaient. Rien ne disait qu'un jugement était périmé.
 *
 * Elle vit ICI, et nulle part ailleurs : `<date>.<empreinte>`, la date du
 * changement de règles et les douze premiers caractères de l'empreinte de ce
 * que `jugerLaLecture` (normalisation, contrôles, verdict) rend sur le témoin
 * de mesure (`empreinteDesJugements`, `mesure-des-propositions.ts`).
 *
 * ========================================================= ON NE L'OUBLIE PAS
 *
 * Une version qu'il faut penser à changer est une version qu'on oubliera : les
 * jugements d'avant passeraient pour à jour. L'empreinte la lie au jugement
 * lui-même — `les-regles-du-jugement-suivent-le-jugement.test.ts` échoue dès
 * que le jugement change sur le témoin sans qu'elle change, et donne la
 * valeur à écrire. Une analyse posée avant ce marqueur le porte NUL : elle
 * est périmée par définition.
 */
export const REGLES_DU_JUGEMENT = "2026-12-29.a69087a3811f";

/*
 * Les référentiels de MOTS que le jugement compare au texte imprimé, et que la
 * recette complète au fil des cas : un titre de pièce, un bien susceptible
 * d'être immobilisé. Une ligne ajoutée change le jugement d'une pièce DÉJÀ
 * jugée sans changer le code — revue de #173 : le motif « copieur »
 * (20261114090000) laissait une pièce jugée avant en charge, sans réserve, et
 * l'ouverture la disait à jour. Leur empreinte entre donc dans la version que
 * chaque jugement porte (`versionDuJugementSql`).
 *
 * Les valeurs DATÉES du pack (taux, droits, mentions) n'y sont pas : un
 * changement s'y écrit par une nouvelle période, et le jugement d'une pièce
 * d'avant n'a pas à bouger. Les réglages du cabinet et les cours suivent leur
 * propre preuve (`app.reglages_du_jugement_a_jour`, `app.cours_du_jugement_a_jour`) ;
 * les natures de vente se lisent à la proposition, jamais figées au jugement.
 */
const REFERENTIELS_DU_JUGEMENT = [
  "ref.biens_immobilisables",
  "ref.charge_famille_rules",
  "ref.devises_marques",
  "ref.exclusions_de_deduction",
  "ref.mentions_hors_devise",
  "ref.titres_de_piece",
] as const;

/**
 * La version d'un jugement, en SQL, à partir d'un paramètre qui porte
 * `REGLES_DU_JUGEMENT` : `<règles>+<empreinte des référentiels>`. Une requête
 * sur deux tables de quelques dizaines de lignes, sans clé de pièce : le même
 * coût pour une ouverture que pour un lot.
 */
export function versionDuJugementSql(regles: string): string {
  const lignes = REFERENTIELS_DU_JUGEMENT.map(
    (t) => `select '${t}:' || r::text as t from ${t} r`,
  ).join(" union all ");
  return `(${regles} || '+' || (select substr(md5(coalesce(string_agg(x.t, E'\\n' order by x.t collate "C"), '')), 1, 12)
                                   from (${lignes}) x))`;
}

/** La version que porte un jugement rendu maintenant (`versionDuJugementSql`). */
export async function versionDuJugement(db: Requete): Promise<string> {
  const { rows } = await db.query<{ version: string }>(
    `select ${versionDuJugementSql("$1::text")} as version`,
    [REGLES_DU_JUGEMENT],
  );
  return rows[0]!.version;
}

/** Le jugement d'une pièce, tel qu'il se pose : une ligne de `capture.analyses`. */
interface JugementDeLaPiece {
  tenantId: string;
  pieceId: string;
  extractionId: string;
  pack: string;
  /** La version sous laquelle il est rendu (`versionDuJugement`). */
  regles: string;
  normalisation: ResultatNormalisation;
  controles: ResultatControle[];
  verdict: string;
  motifs: Analyse["motifs"];
  cle: ReturnType<typeof cleDeDoublon>;
}

/** Juger une pièce lue et poser le jugement. Un nouveau passage s'ajoute toujours. */
export async function analyserPiece(db: Requete, pieceId: string): Promise<Analyse> {
  const j = await jugerLaPiece(db, pieceId);
  const analyse = await poserLeJugement(db, j);
  await tracerLeJugement(db, j, analyse.id, { chemin: "analyse" });
  return analyse;
}

/**
 * Rejuger une pièce aux règles du jour, sans rien ajouter si rien ne change.
 *
 * Le jugement est recalculé par la même chaîne qu'`analyserPiece`, puis
 * comparé au dernier posé : même lecture, même pack, même verdict, mêmes
 * motifs, mêmes contrôles, mêmes montants normalisés, même clé de doublon.
 * Différent, une analyse NOUVELLE s'ajoute (R7) ; l'ancienne reste, datée,
 * pour qui veut savoir ce qui a été dit.
 *
 * Identique, l'analyse ne bouge pas (R7) : si elle a été rendue sous d'autres
 * règles, le constat « revérifiée sous les règles du jour » s'inscrit à côté
 * (`capture.analyses_verifiees`), une fois. Sans lui, une pièce ancienne que
 * les règles du jour jugent pareil restait périmée, et chaque ouverture —
 * la file du cabinet comprise — refaisait tout le jugement (revue de la PR 143).
 * Le rejouer n'ajoute rien.
 */
export async function rejugerLaPiece(
  db: Requete,
  pieceId: string,
  /** Le rejeu « à blanc » (`rejugerLesPieces`, `essai`) : tout s'annule, et le journal le dit. */
  options: { essai?: boolean } = {},
): Promise<{ change: boolean; verifie: boolean }> {
  const j = await jugerLaPiece(db, pieceId);
  const { rows } = await db.query<{ id: string; regles: string | null; identique: boolean }>(
    `select a.id, a.regles,
            a.extraction_id = $2 and a.pack_version_id = $3 and a.verdict = $4
            and a.motifs = $5::jsonb and a.controles = $6::jsonb
            and a.normalisation = $7::jsonb
            and a.doublon_numero is not distinct from $8
            and a.doublon_mf is not distinct from $9
            and a.doublon_lu is not distinct from $10 as identique
       from capture.analyses a
      where a.piece_id = $1
      order by a.created_at desc limit 1`,
    [
      pieceId,
      j.extractionId,
      j.pack,
      j.verdict,
      JSON.stringify(j.motifs),
      JSON.stringify(j.controles),
      JSON.stringify(j.normalisation),
      j.cle.numero,
      j.cle.mf,
      j.cle.lu,
    ],
  );
  const derniere = rows[0];
  const essai = options.essai ?? false;
  if (!derniere?.identique) {
    const posee = await poserLeJugement(db, j);
    await tracerLeJugement(db, j, posee.id, { chemin: "rejeu", change: true, essai });
    return { change: true, verifie: false };
  }
  await tracerLeJugement(db, j, derniere.id, { chemin: "rejeu", change: false, essai });
  if (derniere.regles === j.regles) return { change: false, verifie: false };
  const { rows: verifiee } = await db.query<{ inscrite: boolean }>(
    `select public.analyse_verifier($1, $2) as inscrite`,
    [derniere.id, j.regles],
  );
  return { change: false, verifie: verifiee[0]!.inscrite };
}

/**
 * La grille sous laquelle la pièce a été lue en dernier, quand ce n'est pas celle d'une facture :
 * ni un type dont l'écriture se propose, ni une grille qui lit un taux de TVA (la facture
 * d'immobilisation). L'avoir en est : ses contrôles lui sont propres.
 */
/** Le libellé d'un code du référentiel dans ses trois langues ; nul s'il en manque une. */
const libelleParLangueSql = (ns: string, code: string): string =>
  `(select jsonb_object_agg(l.locale, l.value) from ref.labels l
     where l.ns = '${ns}' and l.key = ${code} having count(*) = 3)`;

async function grilleHorsFacture(db: Requete, pieceId: string): Promise<GrilleDeLaPiece | null> {
  const { rows } = await db.query<GrilleDeLaPiece>(
    `select g.nom, g.document_type as type, ${libelleParLangueSql("document_type", "g.document_type")} as libelle
       from ref.grilles g
       left join ref.document_types t on t.code = g.document_type
      where g.id = (select l.grille_id from capture.champs_lus l
                     where l.piece_id = $1
                     order by l.created_at desc, l.lecture_id limit 1)
        and (g.document_type = 'avoir'
          or (t.issue is distinct from 'proposee'
              and not exists (select 1 from ref.grille_champs c
                                join ref.concepts k on k.id = c.concept_id
                               where c.grille_id = g.id and k.code = 'taux_tva')))`,
    [pieceId],
  );
  return rows[0] ?? null;
}

export async function jugerLaPiece(db: Requete, pieceId: string): Promise<JugementDeLaPiece> {
  const { rows: pieces } = await db.query<{
    tenant_id: string;
    doublon_de: string | null;
    recue_le: string;
    document_kind: string | null;
    document_kind_statut: string;
    cote_declare: string | null;
  }>(
    `select p.tenant_id, p.doublon_de, to_char(v.recue_le, 'YYYY-MM-DD') as recue_le,
            p.document_kind, p.document_kind_statut, p.cote_declare
       from capture.pieces p join pieces_v v on v.id = p.id
      where p.id = $1`,
    [pieceId],
  );
  const piece = pieces[0];
  if (!piece) throw new Error("piece.introuvable");

  const { rows: extractions } = await db.query<{
    id: string;
    payload: Record<string, unknown>;
    confiance_par_champ: Record<string, number>;
    flags: Array<{ field?: unknown; code?: unknown; detail?: unknown }> | null;
  }>(
    `select id, payload, confiance_par_champ, flags from capture.extractions
      where piece_id = $1 order by created_at desc limit 1`,
    [pieceId],
  );
  const extraction = extractions[0];
  if (!extraction) throw refus("refus.relecture.sans_lecture");
  /*
   * LE NOM DIT PAR LA PERSONNE L'EMPORTE SUR LE NOM LU (3 novembre 2026).
   *
   * Recette, facture MyTek : la lecture a pris le logo stylisé, lu « MITEK »,
   * pour le nom de l'émetteur. La correction est une précision (R7) ; le
   * jugement, la clé de doublon et l'écriture proposée la lisent ici, une fois.
   */
  const { rows: nomsDits } = await db.query<{ nom: string | null }>(
    `select app.emetteur_dit($1) as nom`,
    [pieceId],
  );
  const nomDit = nomsDits[0]?.nom ?? null;
  const payload = (
    nomDit ? { ...extraction.payload, issuer: nomDit } : extraction.payload
  ) as PayloadLu;
  /*
   * LE SENS DIT PAR LA PERSONNE L'EMPORTE SUR LE SENS LU (21 octobre 2026).
   *
   * Recette « vie réelle », ANO-LIVE-002/004 : un ticket d'achat lu « vente »,
   * ou lu sans sens, restait bloqué même après que le dirigeant eut répondu
   * « Un achat » — sa réponse ne comptait que si elle redisait la lecture.
   * Le dirigeant sait s'il a payé ou encaissé ; la lecture le devine.
   */
  /*
   * Un type confirmé n'est un SENS que s'il en est un (facture d'achat, de
   * vente). Un avoir confirmé ne disait pas son côté : « avoir » passait pour le
   * sens et la pièce retombait aux achats (22 novembre 2026). Son côté se dit à
   * part (précision `sens`) ; une simple proposition de la PME au cabinet
   * (`sens_propose`) ne fait pas foi pour le jugement.
   */
  const { rows: cotes } = await db.query<{ valeur: string }>(
    `select valeur from capture.precisions
      where piece_id = $1 and champ = 'sens'
      order by decided_at desc limit 1`,
    [pieceId],
  );
  const sensDit = sensDecide(
    sensRetenuDeLaPiece({
      type: piece.document_kind,
      statut: piece.document_kind_statut,
      coteDit: cotes[0]?.valeur ?? null,
    }),
  );

  const { rows: orgs } = await db.query<{
    name: string;
    legal_id: string | null;
    identifiant_unique: string | null;
    jurisdiction: string;
    currency: string;
  }>(
    `select name, legal_id, identifiant_unique, jurisdiction, currency
       from identity.organizations where id = $1`,
    [piece.tenant_id],
  );
  const org = orgs[0];
  if (!org) throw new Error("piece.introuvable");

  /*
   * La date que la personne a donnée (`precisions`, R7) d'abord, puis la date
   * lue (10 décembre 2026) — sans quoi une pièce datée à la main restait jugée
   * « date à saisir » et rangée au barème du jour de sa réception.
   */
  const { rows: dites } = await db.query<{ valeur: string }>(
    `select valeur from capture.precisions
      where piece_id = $1 and champ = 'document_date'
      order by decided_at desc limit 1`,
    [pieceId],
  );
  const datePiece = dateDeLaPiece(payload.document_date, dites[0]?.valeur ?? null);
  const dateRef = datePiece ?? piece.recue_le;

  const { rows: packs } = await db.query<{ id: string }>(
    `select id from ref.jurisdiction_packs
      where jurisdiction = $1 and effective_from <= $2::date
      order by effective_from desc limit 1`,
    [org.jurisdiction, dateRef],
  );
  const pack = packs[0]?.id;
  // Le plus souvent une date mal lue : la proposition le dit par son code
  // (`date_hors_referentiel`), tout autre appelant par la clé du refus.
  if (!pack) throw Object.assign(new PackUnavailable(org.jurisdiction, dateRef), { code: "22023" });

  const p = await lireParametres(db, pack, dateRef);
  const { matricule: formatDuMatricule } = await lireLesReglesDeLecture(db, pack, dateRef);

  /*
   * Le texte imprimé de chaque champ cité, jetons réassemblés dans l'ordre.
   *
   * ================================ UNE PROMESSE QUI N'ÉTAIT PAS TENUE
   *
   * L'en-tête de ce fichier annonce depuis le 24 août que ce mécanisme règle
   * « le piège des montants coupés en deux jetons (« 1 » et « 234,560 ») : ils
   * se réunissent ici, par leurs citations ». C'était faux, et c'est resté
   * faux six semaines.
   *
   * La requête ne joignait que `c.token_id`, soit le PREMIER jeton de la
   * plage. Il n'y avait qu'une citation par champ, donc le `join(" ")`
   * ci-dessous ne joignait jamais rien, et la normalisation recevait « 3 » là
   * où la pièce imprimait « 3 020,000 ».
   *
   * Depuis `20261005120000`, la citation porte `ordinal_end`. On joint donc
   * l'INTERVALLE, et la promesse devient un mécanisme. Pour une citation sans
   * plage, `coalesce` ramène l'intervalle au seul jeton cité : le comportement
   * des citations déjà en base ne change pas.
   *
   * Le texte de chaque citation se lit comme au plan de jetons
   * (`texteDuMontantCite`) : la parenthèse qui ferme un MOT coupé par la plage
   * — « (base 3 020,000) » cité « 3 020,000) » — se retire, et elle seule
   * (revue de la PR 144). Le plan entier est donc relu : c'est lui qui le dit.
   *
   * Le plan et les citations sont ceux de LA LECTURE JUGÉE : une relecture
   * de nuit porte son propre plan (17 novembre 2026), et mêler les deux
   * citerait des jetons d'une autre lecture. Un plan sans lecture nommée
   * (antérieur, ou banc d'essai) reste celui de la pièce.
   */
  const [{ rows: cites }, { rows: plan }] = await Promise.all([
    db.query<{ field: string; page: number; ordinal: number; fin: number }>(
      `select c.field, d.page, d.ordinal, coalesce(c.ordinal_end, d.ordinal) as fin
         from capture.citations c
         join capture.token_plan d on d.id = c.token_id
        where c.piece_id = $1 and coalesce(c.extraction_id, $2) = $2
        order by c.field, d.page, d.ordinal`,
      [pieceId, extraction.id],
    ),
    db.query<PageToken & { confidence: number | null }>(
      `select page, ordinal, text, x0::float8 as x0, y0::float8 as y0, x1::float8 as x1,
              y1::float8 as y1, confidence::float8 as confidence
         from capture.token_plan
        where piece_id = $1 and coalesce(extraction_id, $2) = $2 order by page, ordinal`,
      [pieceId, extraction.id],
    ),
  ]);
  const imprime = new Map<string, string[]>();
  for (const c of cites) {
    const texte = texteDuMontantCite(plan, { page: c.page, ordinal: c.ordinal, ordinalEnd: c.fin });
    if (texte !== null) imprime.set(c.field, [...(imprime.get(c.field) ?? []), texte]);
  }

  // Le jeton de départ de chaque champ cité : deux champs au même jeton sont un seul montant.
  const depart = new Map(cites.map((c) => [c.field, `${c.page}:${c.ordinal}`]));

  const { rows: haut } = await db.query<PageToken & { ecart: number | null }>(
    `select text, x0::float8 as x0, y0::float8 as y0, x1::float8 as x1, y1::float8 as y1,
            (select value_num::float8 from ref.socle_params
              where pack_version_id = $4 and code = 'lecture.ecart_des_blocs_du_titre'
                and valid_from <= $5::date and (valid_to is null or valid_to >= $5::date)
              order by valid_from desc limit 1) as ecart
       from capture.token_plan
      where piece_id = $1 and coalesce(extraction_id, $3) = $3
        and page = (select min(page) from capture.token_plan
                     where piece_id = $1 and coalesce(extraction_id, $3) = $3)
        and y0 <= $2
      order by y0, x0`,
    [pieceId, HAUT_DE_PAGE, extraction.id, pack, dateRef],
  );

  // Tout le texte de la première page : un avoir dont la marque n'est pas dans le haut (OCR-23).
  const { rows: pageUne } = await db.query<{ text: string }>(
    `select text from capture.token_plan
      where piece_id = $1 and coalesce(extraction_id, $2) = $2
        and page = (select min(page) from capture.token_plan
                     where piece_id = $1 and coalesce(extraction_id, $2) = $2)
      order by y0, x0, ordinal`,
    [pieceId, extraction.id],
  );

  /*
   * LES PARTIES SELON LE SENS CONFIRMÉ (5 novembre 2026, option A du dirigeant).
   *
   * Le sens corrigé après la lecture ne relit pas l'image : la lecture se rejoue sur ses
   * jetons, avec le sens confirmé, et le matricule du dossier place les parties
   * (`parties-selon-le-sens.ts`). Sans sens confirmé, la lecture fait foi.
   */
  const devises = await lireLesDevises(db);
  const lues = payload.references ?? {};
  const places = await partiesSelonLeSens(db, {
    tenantId: piece.tenant_id,
    packId: pack,
    jour: dateRef,
    // Le sens dit (une facture confirmée, ou le côté d'un avoir) place les parties.
    documentKind: sensDit ?? piece.document_kind,
    documentKindStatut: sensDit ? "confirme" : piece.document_kind_statut,
    plan,
    lues: {
      emetteur: lues[NOM_MATRICULE_EMETTEUR] ?? null,
      client: lues[NOM_MATRICULE_CLIENT] ?? null,
    },
    // Le matricule, ou à défaut l'identifiant RNE dont la lettre tient : le SENS seulement.
    // Les contrôles du destinataire (`tenant`, plus bas) lisent toujours `legal_id` seul.
    dossier: {
      matricule: identiteDuDossier(org.legal_id, org.identifiant_unique, formatDuMatricule),
      raisonSociale: org.name,
    },
    devise: devises.find((d) => d.code === org.currency),
    formatDuMatricule,
  });
  const payloadJuge: PayloadLu = places
    ? {
        ...payload,
        references: Object.fromEntries([
          ...Object.entries(lues).filter(
            ([k]) => k !== NOM_MATRICULE_EMETTEUR && k !== NOM_MATRICULE_CLIENT,
          ),
          ...(places.emetteur ? [[NOM_MATRICULE_EMETTEUR, places.emetteur]] : []),
          ...(places.client ? [[NOM_MATRICULE_CLIENT, places.client]] : []),
        ]) as Record<string, string>,
      }
    : payload;

  /*
   * CE QUE LA PERSONNE A CORRIGÉ SUR SA FACTURE (10 novembre 2026).
   *
   * Une précision de montant (`totals.vat`, `other_charges[0].amount`…) prend
   * la place du texte imprimé de sa citation, et le moteur juge comme il juge
   * un montant imprimé : la saisie est une hypothèse, l'arithmétique tranche
   * (R3). La lecture n'est pas modifiée (R7).
   */
  const { rows: saisies } = await db.query<{ champ: string; valeur: string }>(
    `select distinct on (champ) champ, valeur from capture.precisions
      where piece_id = $1 and app.est_un_champ_de_lecture(champ)
      order by champ, decided_at desc`,
    [pieceId],
  );
  const deviseDite = saisies.find((s) => s.champ === CHAMP_DE_LA_DEVISE)?.valeur ?? null;
  // La devise dite d'abord : c'est la sienne que les montants saisis suivent.
  const deLaDevise = saisies.length
    ? devises.find(
        (d) => d.code === (deviseDite ?? (payloadJuge.currency?.toUpperCase() || org.currency)),
      )
    : undefined;
  const corrige = deLaDevise
    ? appliquerLesPrecisions(
        payloadJuge,
        (champ) => imprime.get(champ)?.join(" ") ?? null,
        saisies,
        { decimales: deLaDevise.decimales, separateur: deLaDevise.separateurDecimal },
      )
    : null;

  const lecture: LectureAJuger = {
    payload: corrige?.payload ?? payloadJuge,
    imprime: corrige?.imprime ?? ((champ) => imprime.get(champ)?.join(" ") ?? null),
    titre: texteDuHaut(haut, haut[0]?.ecart ?? undefined),
    textePage: pageUne.length > 0 ? pageUne.map((t) => t.text).join(" ") : null,
    sensDit,
    typeDeLaPiece: {
      type: piece.document_kind,
      statut: piece.document_kind_statut,
      coteDeclare: piece.cote_declare,
    },
    date: datePiece,
    recueLe: piece.recue_le,
    confianceParChamp: extraction.confiance_par_champ ?? {},
    // Les jetons seuls, sans la désignation : la confiance de chaque champ, telle que le relevé la donne.
    confianceDesJetons: confianceParChamp(
      cites.map((c) => ({ ...c, ordinalEnd: c.fin })),
      plan,
      NEUTRE_DU_MINIMUM,
    ),
    luParIa: champsLusParIa(extraction.flags),
    pagesNonLues: pagesNonLuesDe(extraction.flags),
    drapeaux: extraction.flags,
    horsFacture: await grilleHorsFacture(db, pieceId),
    doublonDe: piece.doublon_de,
    ...(corrige ? { saisis: new Set(saisies.map((s) => s.champ)) } : {}),
    // Ce que la personne a donné au crayon à la place de la lecture (3 décembre 2026) : le nom
    // corrigé, la date dite au crayon, et les montants corrigés
    // (8 décembre 2026), que le calcul juge encore (`lecture-par-champ.ts`).
    codeDeTvaDit: saisies.find((s) => s.champ === "totals.tax_code")?.valeur ?? null,
    deviseDite,
    deviseParDefaut: (extraction.flags ?? []).some((f) => f.code === "DEVISE_PAR_DEFAUT"),
    devisesDeLaPage: devisesDesLignes(
      lignesImprimees(plan),
      devises[0]?.marques ?? [],
      await lireLesMentionsHorsDevise(db),
    ),
    citesSeparement: (a, b) => {
      // Un montant que la personne a saisi est le sien, pas une citation.
      const dit = saisies.some((s) => s.champ === a || s.champ === b);
      const [x, y] = [depart.get(a), depart.get(b)];
      return dit || (x !== undefined && y !== undefined && x !== y);
    },
    donnes: [
      ...(nomDit ? ["issuer"] : []),
      ...(corrige ? saisies.map((s) => s.champ) : []),
      // La date dite au crayon, qu'elle confirme ou change la date lue (10 décembre 2026).
      ...(dateDeLaPiece(null, dites[0]?.valeur ?? null) !== null ? ["document_date"] : []),
    ],
  };

  // Tous les taux en vigueur à la date de la pièce : ceux que la lecture
  // nomme, et ceux parmi lesquels un taux non lu se retrouve.
  const { rows: taux } = await db.query<{ code: string; rate: string }>(
    `select distinct on (code) code, rate from ref.tva_rates
      where pack_version_id = $1 and sens = 'tous' and valid_from <= $2::date
        and (valid_to is null or valid_to >= $2::date)
      order by code, valid_from desc`,
    [pack, dateRef],
  );

  // Les droits fixés par le paramétrage (le droit de timbre…) : leur valeur
  // attendue ancre l'échelle des montants quand l'égalité la laisse ouverte.
  const codesDroits = [
    ...new Set(
      (payload.other_charges ?? []).map((d) => d.code).filter((c): c is string => Boolean(c)),
    ),
  ];
  const { rows: fixes } = await db.query<{
    code: string;
    fixed_amount: string | null;
    taxable: boolean;
  }>(
    `select distinct on (code) code, fixed_amount, taxable from ref.fiscal_charges
      where pack_version_id = $1 and code = any($2)
        and (document_kind = $3 or document_kind is null)
        and valid_from <= $4::date and (valid_to is null or valid_to >= $4::date)
      order by code, document_kind nulls last, valid_from desc`,
    [pack, codesDroits, sensRetenu(lecture), dateRef],
  );

  // La clé de doublon, rangée avec le jugement : la file du cabinet la relit
  // au moment où elle est lue (`app.doublon_probable`), quel que soit l'ordre
  // des lectures. Le jugement pose la même règle, avec cette clé-ci.
  const refs = payloadJuge.references ?? {};
  const cle = cleDeDoublon(
    {
      emetteurIdentifiantFiscal: refs[NOM_MATRICULE_EMETTEUR] ?? null,
      emetteurNom: payload.issuer || null,
      numero: refs["numero"] ?? null,
      date: datePiece,
      ttc: payload.totals?.ttc ?? null,
    },
    formatDuMatricule,
  );

  const [{ rows: types }, { rows: mentions }, { rows: semblables }, regles] = await Promise.all([
    db.query<ContexteControle["typesDocument"][number]>(
      `select t.code, t.porte_ecriture as "porteEcriture", ${libelleParLangueSql("document_type", "t.code")} as libelle
         from ref.document_types t`,
    ),
    db.query<ContexteControle["mentionsObligatoires"][number]>(
      `select m.code,
              coalesce(${libelleParLangueSql("mention", "m.code")},
                       jsonb_build_object('en', m.label, 'ar', m.label))
              || jsonb_build_object('fr', m.label) as libelle
         from ref.mentions m where m.pack_version_id = $1 and m.mandatory`,
      [pack],
    ),
    db.query<{ id: string | null }>(`select app.doublon_probable_de($1, $2, $3, $4) as id`, [
      pieceId,
      cle.numero,
      cle.mf,
      cle.lu,
    ]),
    versionDuJugement(db),
  ]);

  // Les réglages du cabinet, au jour de la pièce : le dossier, son cabinet, le pack.
  const reglages = await lireLesReglagesComptables(db, piece.tenant_id, pack, dateRef);
  const referentielDuJugement: ReferentielDuJugement = {
    parametres: p,
    // La devise de la PIÈCE se décide au jugement (`deviseDeLaPiece`).
    devises,
    titres: await lireLesTitres(db),
    mentionsDuTauxNul: await lireLesMentionsDuTauxNul(db),
    titresDePiece: await lireLesTitresDePiece(db),
    biensImmobilisables: await lireLesBiensImmobilisables(db, pack, dateRef),
    motsDeService: await lireLesMotsDeService(db, pack, dateRef),
    exclusionsDeDeduction: await lireLesExclusionsDeDeduction(db, pack, dateRef),
    // Le seuil du cabinet, au jour de la pièce : le dossier, son cabinet, le
    // pack ; TTC pour un dossier non assujetti, dont la TVA est un coût.
    immobilisation: reglageDImmobilisation(reglages, {
      pack,
      jour: dateRef,
      nonAssujetti: await nonAssujetti(db, piece.tenant_id),
    }),
    // L'avoir lié à sa facture, ou refusé : le réglage du dossier.
    avoirs: reglageDesAvoirs(reglages, { pack, jour: dateRef }),
    taux: new Map(taux.map((t) => [t.code, t.rate])),
    deviseDuDossier: org.currency,
    droitsFixes: new Map(
      fixes.flatMap((f) => (f.fixed_amount === null ? [] : [[f.code, f.fixed_amount] as const])),
    ),
    droitsTaxables: new Set(fixes.filter((f) => f.taxable).map((f) => f.code)),
    tenant: { nom: org.name, identifiantFiscal: org.legal_id },
    typesDocument: types,
    mentionsObligatoires: mentions,
    doublonProbable: semblables[0]?.id ?? null,
    change: null,
    formatDuMatricule,
  };
  /*
   * La pièce se juge d'abord sans le change ; c'est le jugement qui décide de
   * sa devise. Dans la devise du dossier, c'est fini : la règle de change
   * n'est pas même lue (revue de #148 — une règle incomplète arrêtait toute
   * pièce). En devise, la règle du dossier et le cours de chaque devise
   * entrent, et la pièce se juge sur le cours qui la convertira.
   */
  const sansChange = jugerLaLecture(lecture, referentielDuJugement);
  const devise = sansChange.normalisation.devise;
  const { normalisation, controles, verdict, motifs } =
    !devise || devise === org.currency
      ? sansChange
      : jugerLaLecture(lecture, {
          ...referentielDuJugement,
          change: await lireLeChange(db, {
            dossier: piece.tenant_id,
            deviseDuDossier: org.currency,
            pack,
            jourDuParametrage: dateRef,
            datePiece,
            recueLe: piece.recue_le,
          }),
        });

  return {
    tenantId: piece.tenant_id,
    pieceId,
    extractionId: extraction.id,
    pack,
    regles,
    normalisation,
    controles,
    verdict,
    motifs,
    cle,
  };
}

/**
 * Le jugement au journal d'observabilité : le verdict, l'état des montants et
 * ce que le Socle en retient, et les lignes qui le portent (`capture.analyses`,
 * `capture.extractions`) — référencées, pas recopiées. Écrit hors de la
 * transaction : une analyse annulée ensuite se lit par l'étape `rpc` en erreur.
 */
async function tracerLeJugement(
  db: Requete,
  j: JugementDeLaPiece,
  analyseId: string,
  champs: { chemin: "analyse" | "rejeu"; change?: boolean; essai?: boolean },
): Promise<void> {
  const devise = j.normalisation.devise ?? null;
  const exposant = devise ? await exposantDeLaDevise(db, devise) : null;
  const m = j.normalisation.montants;
  const enDecimales = (v: number | null) =>
    v === null || exposant === null ? null : depuisUniteMineure(v, exposant);
  const bases = m.bases.map((b) => b.ht).filter((v): v is number => v !== null);
  consigner("jugement", "ok", {
    cle: `${j.pieceId}:${analyseId}`,
    piece: j.pieceId,
    detail: {
      chemin: champs.chemin,
      analyse_id: analyseId,
      extraction_id: j.extractionId,
      verdict: j.verdict,
      etat: j.normalisation.etat,
      devise,
      base_ht: bases.length > 0 ? enDecimales(bases.reduce((a, b) => a + b, 0)) : null,
      tva: enDecimales(m.tva),
      ttc: enDecimales(m.ttc),
      change: champs.change ?? null,
      essai: champs.essai ?? null,
    },
  });
}

async function poserLeJugement(db: Requete, j: JugementDeLaPiece): Promise<Analyse> {
  // La porte tire le dossier de la pièce et refuse une lecture d'une autre.
  const { rows: poses } = await db.query<{ id: string }>(
    `select public.analyse_poser($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7::jsonb, $8, $9, $10,
                                 $11) as id`,
    [
      j.pieceId,
      j.extractionId,
      j.pack,
      JSON.stringify(j.normalisation),
      JSON.stringify(j.controles),
      j.verdict,
      JSON.stringify(j.motifs),
      j.cle.numero,
      j.cle.mf,
      j.cle.lu,
      j.regles,
    ],
  );

  const { verdict, motifs, controles, normalisation } = j;
  return { id: poses[0]!.id, verdict, motifs, controles, normalisation };
}

/** Les champs que la lecture dit lus par un modèle de vision (drapeau `LU_PAR_IA`), sans doublon. */
export function champsLusParIa(
  flags: ReadonlyArray<{ field?: unknown; code?: unknown }> | null,
): string[] {
  return [
    ...new Set(
      (flags ?? [])
        .filter((f) => f.code === "LU_PAR_IA" && typeof f.field === "string")
        .map((f) => f.field as string),
    ),
  ];
}
