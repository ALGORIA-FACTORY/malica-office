import { depuisUniteMineure, enUnitesExactes } from "@malica/socle/somme-decimale";
/**
 * La capture — pièces, plan de tokens, citations, lecture citée.
 *
 * Le onzième dépôt, et le dernier. Il porte trois choses que les dix autres
 * n'avaient pas :
 *
 * 1. Un fichier. Les octets ne passent pas par `/rpc` — un flux binaire n'a
 *    rien à faire dans un appel JSON. Ils ont leur route, `/pieces/:id/contenu`.
 *    `enregistrer` ne crée donc que la ligne ; le dépôt des octets suit, et le
 *    chemin se déduit de la base, jamais du client.
 *
 * 2. Le contexte de la lecture citée. `contexteLecture` rend en un appel ce que
 *    l'ancien flux allait chercher en cinq : la pièce, son organisation, le pack
 *    en vigueur, les taux et les charges. Mêmes requêtes, mêmes tris, mêmes
 *    filtres — le transport change, pas ce que le modèle reçoit.
 *
 * 3. Le contexte de l'assistant. Même principe : `contexteAssistant` reproduit
 *    exactement les requêtes de `loadMalicaContext`.
 *
 * Ce que ce dépôt ne fait PAS : lire. Les deux passes, le plan de tokens et la
 * désignation restent côté web, où vivent l'œil et le raisonneur. L'API sert
 * les données et persiste le résultat ; elle ne pense pas à leur place.
 */

import { alerteDeLecture } from "@malica/socle/alerte-de-lecture";
import {
  construireLaVue,
  GRILLE_DE_LA_PIECE_NON_RECONNUE,
  type ChampLuPourLaVue,
  type CitationDeLaVue,
  type EcranDeLaFamille,
  type RoleDeVue,
  type VueDeLaLecture,
} from "@malica/socle/vue-de-la-lecture";
import { codeDeLecture } from "@malica/socle/issue-de-lecture";
import { identiteDuDossier } from "@malica/socle/matricule";
import { refusAvecValeurs } from "@malica/socle/refus-a-dire";
import { sensRetenuDeLaPiece } from "@malica/socle/sens-de-la-piece";
import { montantDeLaRetenueChoisie } from "@malica/socle/use-cases/retenue-au-reglement";
import type {
  AmendePourEspeces,
  DeclarationDeLaPiece,
  CorrectionDeLecture,
  NoteDeLaPiece,
  RangementPrive,
  ChampObserve,
  EtatDUnTravail,
  GesteDeRetour,
  LectureObservee,
  MontantsDuCabinet,
  PieceDeMonEspace,
  ReglementDUneFacture,
  SoldeDUnePiece,
} from "@malica/socle/ports/repositories";

import type { DeviseLue } from "@malica/socle/montant-imprime";

import type { Requete } from "../db.ts";
import {
  analyserPiece,
  exposantDeLaDevise,
  jugerLaPiece,
  lireLesDevises,
  lireParametres,
} from "../scan/analyse.ts";
import {
  REFERENCE_DE_L_IDENTIFIANT_ETRANGER,
  REFERENCES_QUI_TRANCHENT_LE_SENS,
} from "../fabrique/recette.ts";
import { baseDeLaRetenue } from "../scan/base-de-la-retenue.ts";
import { lignesQuiNeTiennentPas } from "../scan/coherence-des-lignes.ts";
import type { ResultatNormalisation } from "../scan/normaliser-montants.ts";
import {
  appliquerLesPrecisions,
  mettreLaValeur,
  valeurDuChemin,
} from "../scan/precisions-de-lecture.ts";
import { drapeauxEnVigueur } from "../scan/constats-du-moteur.ts";
import { pagesNonLuesDe } from "../scan/pages-non-lues.ts";
import { lireLesReglagesComptables } from "../scan/reglages-comptables.ts";
import { effacerContenu } from "../stockage.ts";
import { tvaParTaux } from "../scan/tva-par-taux.ts";
import { lireLesReglesDeLecture } from "../malica/lecture/regles-de-lecture.ts";
import { normalizeDate } from "../malica/lecture/token-plan.ts";
import {
  lireLesCasesDuMatricule,
  type CasesDuMatricule,
} from "../malica/lecture/cases-de-la-carte.ts";

import {
  lireLeContexteDuSudoku,
  modeDuSudoku,
  relectureDesCellules,
  zonesParIa,
  type ChampsLusAInscrire,
  type ContexteDuSudoku,
  type ContexteDuSudokuBranche,
} from "../malica/lecture/sudoku.ts";
import { controlerLesRegles } from "../regles-de-grille/controler.ts";
import { dateDeLaPiece } from "./dates.ts";
import { JOINTURE_DE_LA_DECLARATION } from "./declaration.ts";
import { motsDesFormesJuridiques } from "./formes-juridiques.ts";
import { auNomDeLaSocieteParPiece } from "./titulaire-des-pieces.ts";
import type { ReglageDuLecteurGoogle } from "../malica/lecture/google-docai.ts";
import { idsDeSocietes } from "./societes.ts";
import {
  correctionsDeLaPiece,
  correctionsDesPieces,
  enTetesDesPieces,
  typesDeDocumentAEnTete,
  grilleChoisie,
  grilleDuTypeSansLecture,
  lectureCorrigee,
  structureDuReleve,
  type EnTeteDeLaPiece,
} from "./lecture-corrigee.ts";
import { etatDeLaGrille, versEtatDeLaGrille } from "./etat-de-la-grille.ts";
import { corrigerPaiement, enregistrerPaiement } from "./paiements.ts";
import { refusMetier } from "./refus-metier.ts";
import {
  COLONNES_DU_CIRCUIT,
  COLONNES_DU_SUIVI,
  EST_ACCOMPAGNANTE,
  EST_JOINTE,
  versCircuit,
  versSuivi,
} from "./suivi.ts";
import { sensConfirme, sensDeclareALImport } from "./sens.ts";

/** Ce que la base répond sur une lecture. Le motif vient du référentiel. */
interface VerdictDeLecture {
  autorisee: boolean;
  motif: string;
  restantes: number | null;
  droit: number | null;
}

/**
 * Pourquoi la lecture de la pièce `p` a été refusée — le dernier refus inscrit
 * au journal d'audit, tant que la pièce n'a pas été lue. `motif` est le CODE de
 * la base ; l'écran le traduit, ce fichier n'écrit aucune phrase (R4).
 */
/** Le nom de l'émetteur : une précision qui n'est pas un « champ de lecture », mais se confirme. */
const CHAMP_DE_L_EMETTEUR = "issuer";
/** La date de la pièce : elle aussi se confirme ou se corrige au crayon (10 décembre 2026). */
const CHAMP_DE_LA_DATE = "document_date";
/** Le rôle de compte d'un moyen qui sort de la caisse (`ref.account_roles`) : les espèces. */
const ROLE_DE_LA_CAISSE = "CAISSE";

const REFUS_DE_LECTURE = `(
  select jsonb_build_object('motif', e.payload ->> 'motif', 'le', e.at)
    from event_log_v e
   where e.object_table = 'pieces' and e.object_id = p.id and e.action = 'lecture.refusee'
     and not exists (select 1 from extractions_v x where x.piece_id = p.id)
   order by e.at desc limit 1)`;

/**
 * Le motif d'un travail de lecture REFUSÉ, s'il est un code de la base (`lecture_autorisee` :
 * `piece_personnelle`, `plafond_atteint`…). Un motif qui n'en a pas la forme ne voyage pas :
 * il pourrait porter un message technique.
 */
function motifDuRefus(etat: EtatDUnTravail, motif: unknown): string | null {
  return etat === "refuse" && typeof motif === "string" && /^[a-z][a-z0-9_]*$/.test(motif)
    ? motif
    : null;
}

/** Une lecture à persister — la première comme une relecture retenue. */
interface LectureAPersister {
  pieceId: string;
  packId: string;
  tokens: unknown;
  contract: string;
  extract: unknown;
  citations: unknown;
  flags: unknown;
  articles: unknown[];
  documentKind: string | null;
  documentDate: string | null;
  /** Comment la pièce a été relevée (pdf-text, le modèle de vision…). Facultatif : les appels d'avant le 18 septembre ne le passaient pas. */
  mode?: string | null;
  /** La confiance de chaque champ lu, entre 0 et 1. Facultative, même raison. */
  confianceParChamp?: Record<string, number>;
  /**
   * Les champs que le sudoku a lus sur cette lecture, inscrits dans la MÊME transaction :
   * une pièce « lue » sans ses champs n'était ni complète, ni relisible.
   */
  champsLus?: ChampsLusAInscrire | null;
}

/** Ce qu'une relecture doit savoir avant de payer un modèle. */
interface RelectureAFaire {
  pieceId: string;
  extractionId: string;
  contract: string;
  flags: Array<{ code: string }>;
  consigne: { lecteur: string; paddleTente: boolean; lignes?: boolean };
  /** La raison de s'abstenir, ou nul : remplacee, lecture_depassee, correction_humaine, coupee. */
  abstention: string | null;
  /** La correction humaine trouvée (precision, ecriture, decision, retour…), ou nul. */
  trace: string | null;
}

/** Les arguments de lecture communs aux deux portes, dans leur ordre. */
function argumentsDeLecture(input: LectureAPersister): unknown[] {
  return [
    JSON.stringify(input.tokens),
    input.contract,
    JSON.stringify(input.extract),
    JSON.stringify(input.citations),
    JSON.stringify(input.flags),
    input.mode ?? null,
    JSON.stringify(input.confianceParChamp ?? {}),
  ];
}

/**
 * Projeter les articles d'une pièce — un seul endroit.
 *
 * Deux chemins y mènent : la lecture, et la date donnée à la main quand la
 * lecture n'a pas su la lire. Recopier ce corps pour le second aurait donné
 * deux imputations possibles pour la même pièce selon le chemin emprunté, et
 * c'est le genre d'écart qu'on ne voit qu'à la balance.
 */
async function projeterLesArticles(
  db: Requete,
  input: {
    pieceId: string;
    packId: string;
    articles: unknown[];
    documentKind: string | null;
    documentDate: string | null;
  },
  /**
   * Reconstruire même sans article. Une relecture retenue fait foi : si elle
   * n'en lit aucun, la projection de la lecture d'avant ne doit pas survivre à
   * l'écran des charges (la porte SQL vide, puis n'insère rien).
   */
  memeVide = false,
): Promise<void> {
  if (input.articles.length === 0 && !memeVide) return;

  // Sans sens de facture, pas de compte : on ne suppose pas « achat ». Les
  // articles sont gardés sans imputation ; elle viendra avec la précision de
  // la personne, au moment de la proposition.
  let compte: string | undefined;
  if (input.documentKind) {
    const { rows } = await db.query(
      // Une ligne par code de taxe : cinq pour un achat, cinq pour une vente,
      // et le même `main_account` sur les cinq. Sans ordre, deux bases
      // pouvaient rendre une ligne différente — et le jour où un pack
      // distinguerait l'imputation par code de taxe, l'imputation d'une pièce
      // aurait dépendu du plan d'exécution (R11).
      `select main_account from ref_account_mappings_v
        where pack_version_id = $1 and document_kind = $2
        order by main_account limit 1`,
      [input.packId, input.documentKind],
    );
    compte = (rows as Record<string, unknown>[])[0]?.["main_account"] as string | undefined;
  }

  await db.query(`select public.capture_articles_persist($1, $2, $3::date, $4, $5::jsonb)`, [
    input.pieceId,
    input.packId,
    input.documentDate ?? null,
    compte ?? null,
    JSON.stringify(input.articles),
  ]);
}

/**
 * Effacer une pièce par une porte de la base, puis ses octets.
 *
 * L'ordre compte. On lit le tenant AVANT : après, la ligne n'existe plus et
 * l'on ne saurait plus où est le fichier. Et les octets ne partent qu'une fois
 * que la base a dit oui — un refus laisse la pièce entière.
 */
async function effacerPar(
  db: Requete,
  pieceId: string,
  porte: () => Promise<{ effacee: boolean }>,
): Promise<boolean> {
  const { rows } = await db.query<{ tenant_id: string }>(
    `select tenant_id from pieces_v where id = $1`,
    [pieceId],
  );
  const tenantId = rows[0]?.tenant_id;
  if (!tenantId) return false;
  // La pièce, c'est toutes ses versions : effacée, elle part tout entière
  // (`capture_piece_supprimer`), et les octets de chacune avec elle. On les
  // nomme AVANT : après, la chaîne n'existe plus.
  const { rows: versions } = await db.query<{ id: string }>(
    `select v as id from app.versions_de_la_piece($1) v`,
    [pieceId],
  );
  // Une pièce archivée garde ses octets : le cabinet la conserve.
  if ((await porte()).effacee) {
    for (const v of versions) await effacerContenu(tenantId, v.id);
  }
  return true;
}

/**
 * La retenue que le dernier jugement a retenue, et le dû avant elle, en décimales de la
 * devise (`exposant`). `null` quand la pièce n'en déduit pas, ou que le jugement ne ferme pas.
 */
function retenueJugee(
  juge: Record<string, unknown> | undefined,
  exposant: unknown,
): { montant: string; totalTtc: string } | null {
  const mineure = juge?.["retenue_mineure"];
  const du = juge?.["du_mineur"];
  // Une retenue de zéro (« aucune retenue », choisie au crayon) n'est pas une retenue.
  if (
    juge?.["etat"] !== "tranche" ||
    mineure == null ||
    Number(mineure) === 0 ||
    du == null ||
    exposant == null
  )
    return null;
  const e = Number(exposant);
  return {
    montant: depuisUniteMineure(Number(mineure), e),
    totalTtc: depuisUniteMineure(Number(du), e),
  };
}

/**
 * La TVA de chaque taux et leur total, que le jugement a PROUVÉS (pilote du 12 décembre 2026 :
 * à plusieurs taux sans total imprimé, la fiche disait « je n'ai pas lu » une TVA prouvée). Le
 * calcul est celui de la proposition (`tvaParTaux`), en décimales de la devise de la pièce ; la
 * TVA lue de chaque taux (`lines[i].vat_amount`) est confrontée. `null` sans jugement qui ferme,
 * ou dès qu'une base manque : rien ne se compose d'une base non prouvée.
 */
function tvaJugee(
  juge: Record<string, unknown> | undefined,
  exposant: unknown,
  lignes: ReadonlyArray<{ vat_amount?: unknown; tax_code?: unknown }>,
) {
  const montants = juge?.["montants"] as
    Pick<ResultatNormalisation["montants"], "bases" | "tva"> | null | undefined;
  if (juge?.["etat"] !== "tranche" || !montants || exposant == null) return null;
  const e = Number(exposant);
  const lue = (v: unknown): number | null => {
    if (typeof v !== "string" || v.trim() === "") return null;
    try {
      return Number(enUnitesExactes(v, e));
    } catch {
      return null;
    }
  };
  const t = tvaParTaux(
    montants,
    lignes.length === montants.bases.length ? lignes.map((l) => lue(l.vat_amount)) : [],
  );
  if (!t || t.parTaux.length === 0) return null;
  return {
    total: depuisUniteMineure(t.total, e),
    origineDuTotal: t.origineDuTotal,
    parTaux: t.parTaux.map((x, i) => ({
      taux: x.taux,
      code:
        lignes.length === montants.bases.length && typeof lignes[i]?.tax_code === "string"
          ? (lignes[i]!.tax_code as string)
          : null,
      base: depuisUniteMineure(x.base, e),
      tva: depuisUniteMineure(x.tva, e),
      imprimee: x.imprimee === null ? null : depuisUniteMineure(x.imprimee, e),
      origine: x.origine,
    })),
  };
}

/**
 * Les matricules fiscaux de l'émetteur et du client tels que la lecture les porte, chacun avec
 * le chemin de sa citation ; `null` pour celui qui n'est pas lu.
 */
function matriculesLus(payload: unknown) {
  const references = ((payload as Record<string, unknown> | null | undefined)?.["references"] ??
    {}) as Record<string, unknown>;
  const lu = (cle: string) => {
    const v = references[cle];
    return typeof v === "string" && v.trim() !== ""
      ? { valeur: v.trim(), champ: `references.${cle}` }
      : null;
  };
  const [emetteur, client] = REFERENCES_QUI_TRANCHENT_LE_SENS;
  return { emetteur: lu(emetteur), client: lu(client) };
}

/**
 * L'identifiant fiscal ÉTRANGER du client (migration 20261231685000) : celui que la personne a dit
 * au crayon (« PAYS:IDENTIFIANT ») l'emporte sur celui que le moteur a lu, dont le pays se déduit
 * de la forme (`app.identifiant_fiscal_dans_le_texte`, qui ôte le libellé cité avec lui). Une forme reconnue n'est pas un identifiant
 * vérifié : rien ici ne le dit vérifié. Jamais mêlé aux matricules.
 */
async function identifiantEtranger(
  db: Requete,
  payload: unknown,
  dit: string | undefined,
): Promise<{ pays: string | null; valeur: string; champ: string; dit: boolean } | null> {
  const champ = `references.${REFERENCE_DE_L_IDENTIFIANT_ETRANGER}`;
  const deux = dit?.indexOf(":") ?? -1;
  if (dit && deux > 0)
    return { pays: dit.slice(0, deux), valeur: dit.slice(deux + 1), champ, dit: true };
  const references = ((payload as Record<string, unknown> | null | undefined)?.["references"] ??
    {}) as Record<string, unknown>;
  const lu = references[REFERENCE_DE_L_IDENTIFIANT_ETRANGER];
  if (typeof lu !== "string" || lu.trim() === "") return null;
  // La lecture cite le jeton entier (« VAT:FR… ») : seul l'identifiant d'une forme connue se
  // rend, avec son pays ; sinon le texte lu tel quel, sans pays.
  const { rows } = await db.query<{ pays: string; valeur: string }>(
    `select pays, valeur from app.identifiant_fiscal_dans_le_texte($1, current_date)`,
    [lu],
  );
  const trouve = rows[0];
  return trouve
    ? { pays: trouve.pays, valeur: trouve.valeur, champ, dit: false }
    : { pays: null, valeur: lu.trim(), champ, dit: false };
}

/**
 * La retenue tranchée, le TTC avant elle et le net à payer qui en découle, en décimales de
 * la devise. Le net se calcule en unités mineures : jamais une soustraction en flottant.
 */
function netDeLaRetenue(
  juge: Record<string, unknown> | undefined,
  exposant: unknown,
): { montant: string; totalTtc: string; netAPayer: string } | null {
  const r = retenueJugee(juge, exposant);
  if (!r) return null;
  const net = Number(juge?.["du_mineur"]) - Number(juge?.["retenue_mineure"]);
  return { ...r, netAPayer: depuisUniteMineure(net, Number(exposant)) };
}

/** Ce que rend `public.piece_qui_accompagne` (voir la migration `20261025223000`). */
interface PieceQuiAccompagneBrute {
  genre: "recu" | "justificatif";
  vis: string;
  creeLe: string;
  mere: {
    id: string;
    typeDeDocument: string | null;
    emetteur: string | null;
    date: string | null;
    ttc: string | null;
    devise: string | null;
  } | null;
  reglements: Array<{
    id: string;
    moyenCode: string;
    montantMineur: number | string | null;
    devise: string;
    payeLe: string | null;
    eteint: boolean;
  }>;
  vaut: boolean;
  annulation: { paiementId: string; le: string; motifCode: string } | null;
  candidats: Array<{
    id: string;
    moyenCode: string;
    montantMineur: number | string | null;
    devise: string;
    payeLe: string | null;
    pieceId: string;
    tiers: string | null;
  }>;
}

function versPiece(r: Record<string, unknown>) {
  return {
    id: r["id"] as string,
    tenantId: r["tenant_id"] as string,
    entityId: (r["entity_id"] as string | null) ?? null,
    status: r["status"] as string,
    source: r["source"] as string,
    vis: r["vis"] as string,
    storagePath: r["storage_path"] as string,
    createdAt: r["created_at"] as string,
    documentKind: (r["document_kind"] as string | null) ?? null,
    documentKindStatut:
      (r["document_kind_statut"] as "a_determiner" | "a_confirmer" | "confirme" | undefined) ??
      "a_determiner",
    coteDeclare: (r["cote_declare"] as "facture_achat" | "facture_vente" | null) ?? null,
    // `null` = la question est encore ouverte, et l'écran doit la poser.
    gardeeLe: (r["gardee_le"] as string | null) ?? null,
    transmiseLe: r["transmise_le"] ? new Date(r["transmise_le"] as string).toISOString() : null,
    sourcePieceId: (r["source_piece_id"] as string | null) ?? null,
    // La photo qu'elle remplace, et celle qui l'a remplacée (`capture.remplacements`).
    remplace: (r["remplace"] as string | null) ?? null,
    remplaceePar: (r["remplacee_par"] as string | null) ?? null,
    versionCourante: r["version_courante"] as string,
  };
}

/** Ce que rend `app.montants_pris_en_charge` : une écriture prise en charge, lue ou non. */
interface MontantsBruts {
  lisible: boolean;
  document_kind: string;
  date_ecriture: string;
  currency: string;
  totals?: { base_ht: string; vat: string; ttc: string };
  other_charges?: Array<{ code: string; amount: string }>;
}

/**
 * Les montants du cabinet, ou `null` : la PME en reçoit les totaux, les
 * droits, le sens, la date et la devise — jamais les lignes de l'écriture.
 * Une écriture qui ne se lit pas comme une facture n'en publie aucun : la
 * pièce garde sa lecture.
 */
function versMontantsDuCabinet(m: unknown): MontantsDuCabinet | null {
  if (!m || typeof m !== "object") return null;
  const b = m as MontantsBruts;
  if (!b.lisible || !b.totals) return null;
  return {
    baseHt: b.totals.base_ht,
    tva: b.totals.vat,
    ttc: b.totals.ttc,
    droits: (b.other_charges ?? []).map((d) => ({ code: d.code, amount: d.amount })),
    devise: b.currency,
    documentKind: b.document_kind,
    dateEcriture: b.date_ecriture,
  };
}

/** Forcée, mais l'écriture ne se lit pas comme une facture : le cabinet le voit. */
const ecritureIllisible = (m: unknown) =>
  Boolean(m && typeof m === "object" && (m as MontantsBruts).lisible === false);

/**
 * Les colonnes d'une pièce telles que `versPiece` les lit, préfixées de
 * l'alias de la requête quand elle en joint d'autres.
 */
function colonnesDeLaPiece(alias?: string): string {
  return [
    "id",
    "tenant_id",
    "entity_id",
    "vis",
    "source",
    "storage_path",
    "status",
    "created_at",
    "document_kind",
    "document_kind_statut",
    "cote_declare",
    "gardee_le",
    "transmise_le",
    "source_piece_id",
    "remplace",
    "remplacee_par",
    "version_courante",
  ]
    .map((c) => (alias ? `${alias}.${c}` : c))
    .join(", ");
}

/**
 * Les pièces de sociétés données, chacune avec sa dernière lecture — la
 * requête de `listAvecLecture` et de `listAvecLectureDesSocietes`, écrite une
 * fois.
 *
 * `left join lateral` plutôt qu'une seconde requête recollée en mémoire :
 * la dernière extraction de chaque pièce se choisit là où sont les lignes.
 * Les pièces jamais lues restent dans le résultat, avec des colonnes nulles
 * — les cacher reviendrait à nier qu'elles ont été déposées.
 */
type PieceDeLaListe = ReturnType<typeof versPieceLue>;

async function piecesLuesDe(
  db: Requete,
  tenantIds: readonly string[],
): Promise<Array<{ tenantId: string; pieces: PieceDeLaListe[] }>> {
  if (tenantIds.length === 0) return [];

  /*
   * UNE LECTURE PARTIELLE EST UNE LECTURE.
   *
   * 13 octobre 2026. Cinq pièces de suite affichaient « Émetteur non
   * trouvé », sans date et sans total, alors que la lecture AVAIT trouvé
   * « ALGORIA », « COMPTOIR », « ORBIS ». La cause tient en une ligne :
   * read-piece.ts range sous le contrat « extract.v1.partiel » toute lecture
   * qui ne valide pas le schéma entier, et cette liste ne demandait que
   * « extract.v1 ». Tout ce qui avait été lu devenait invisible parce
   * qu'il manquait autre chose.
   *
   * Cette liste ne promet nulle part d'être complète : elle montre ce qu'on
   * sait. Le préfixe couvre donc les deux contrats.
   */
  /*
   * LE CIRCUIT ET LE SUIVI, D'UN TRAIT (7 novembre 2026).
   *
   * Appeler `app.circuit_de_la_piece` et `app.suivi_de_la_piece` sur chaque
   * ligne coûtait 3,5 ms par pièce : 10 000 pièces ne se lisaient pas en
   * trente secondes. Une pièce sans historique a un circuit et un suivi qui
   * se déduisent de sa ligne et de deux faits par société : on les calcule
   * ici. La lecture, les précisions et ce qu'ont vécu les autres viennent de
   * `app.pieces_de_la_liste` (9 novembre 2026), qui part EN TÊTE de la jointure :
   * les droits y sont lus une fois par société, et non par ligne de chaque
   * vue à RLS — 761 pièces réelles coûtaient 14 s. Même résultat, pièce par
   * pièce : voir `la-liste-des-pieces-dit-la-meme-chose.test.ts`.
   *
   * `piece_accompagne` et `emetteur_dit` sont écrites en ligne : appelées
   * comme fonctions (avec leur `search_path`), elles ne s'inlinaient pas.
   */
  const { rows } = await db.query(
    `with droits as materialized (
       -- Une fois par appel, pas une fois par pièce : « materialized », sans
       -- quoi le planificateur recopie le calcul dans la jointure.
       select t.id as tenant_id,
              t.id in (select app.member_orgs()) as membre,
              -- app.a_le_droit, dont l'ensemble se lit une seule fois.
              coalesce(t.id in (select app.orgs_avec_droit('circuit.recevoir')), false) as recoit,
              -- La société a une comptabilité : le même fait que \`monCabinet\`
              -- (un mandat en vigueur). Sans elle, « À envoyer » n'a pas de
              -- destinataire, et le statut le sait (13 novembre 2026, G5).
              exists (select 1 from engagements_v e
                       where e.pme_org_id = t.id
                         and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on))
                as comptabilite
         from unnest($1::uuid[]) t(id)
     ),
     vecues as materialized (
       select * from app.pieces_de_la_liste($1::uuid[])
     ),
     prenoms as materialized (
       select a.user_id, a.prenom from app.prenoms_des_auteurs($1::uuid[]) a
     ),
     -- Les pièces visibles, lues une fois. Jointes en direct, la vue et ses
     -- droits s'estimaient à quelques dizaines de lignes : le planificateur
     -- les rebalayait pour CHAQUE ligne de \`vecues\` (10 805 × 10 805
     -- comparaisons, 8 s). Posées ici, elles se joignent par hachage.
     lignes as materialized (
       select * from pieces_v p
        where p.tenant_id = any($1::uuid[]) and p.remplacee_par is null and p.archivee_le is null
     )
     select p.tenant_id, p.id, p.status, p.created_at, p.created_by, p.vis, p.gardee_le, p.transmise_le,
              p.document_kind, p.document_kind_statut, p.cote_declare,
              h.payload, dcl.declaration,
              -- Un reçu ou un justificatif qui accompagne sa pièce (la règle de suivi.ts).
              ${EST_ACCOMPAGNANTE} as accompagne,
              -- Un document joint à sa pièce : il part avec elle, sans lecture
              -- (planche 3). L'index des rattachements écarte d'abord les
              -- pièces sans lien ; la règle est celle de la base.
              ${EST_JOINTE} as jointe,
              d.comptabilite,
              -- Le jour du dernier export qui remet cette pièce (G5) ; nul : jamais remise.
              rm.remise_le,
              h.precision_kind,
              -- Le côté d'un avoir dit par une personne, ou proposé par la PME au
              -- cabinet qui tient les livres (« à confirmer »).
              h.precision_sens, h.sens_propose, h.precision_ttc, h.precision_date,
              -- Le nom de l'émetteur corrigé par une personne (R7 : la lecture
              -- reste telle quelle), que la liste préfère au nom lu.
              h.emetteur_dit,
              -- L'en-tête d'une pièce d'un type HORS FACTURE (procès-verbal, relevé, quittance) :
              -- les champs d'en-tête (ref.grille_en_tete) que le sudoku a lus sous la grille de son
              -- type. Leur rôle et le crayon se posent après (enTetesDesPieces). Une facture n'en a pas.
              (select jsonb_agg(jsonb_build_object('champ', l.champ_code, 'valeur', l.valeur))
                 from capture.champs_lus l
                where l.piece_id = p.id and l.valeur is not null and l.rang is null
                  and exists (select 1 from ref.grille_en_tete e
                               where e.grille_code = l.grille_code and e.champ_code = l.champ_code)
                  and l.lecture_id = (select x.lecture_id from capture.champs_lus x
                                       where x.piece_id = p.id
                                       order by x.created_at desc limit 1)) as en_tete,
              (select x.grille_code from capture.champs_lus x
                where x.piece_id = p.id order by x.created_at desc limit 1) as grille_lue,
              -- La dernière lecture du sudoku n'a désigné AUCUNE grille : le type de la pièce
              -- n'est pas reconnu (une tentative sans grille, migration 20261231661810).
              (select x.grille_id is null from capture.champs_lus x
                where x.piece_id = p.id order by x.created_at desc limit 1) as sans_grille,
              (select o.currency from organizations_v o where o.id = p.tenant_id) as devise_dossier,
              -- Ce que la dernière lecture a laissé sous la grille du type : la fiche dit le même état.
              ${etatDeLaGrille("p.id")} as etat_de_la_grille,
              -- Une fois pour la liste, à partir des seules lectures signalées : jamais par pièce.
              p.id in (select app.pieces_non_controlees($1::uuid[])) as non_controlee,
              case when h.a_une_lecture then null else ${REFUS_DE_LECTURE} end as lecture_refusee,
              w.etat as lecture_etat, w.dernier_motif as lecture_motif,
              w.prenable_a as lecture_reessaie_le, w.demande_le as lecture_demande_le,
              -- Forcée, le total, le sens et la date sont ceux du
              -- cabinet : il décide.
              -- Forcée seulement : validée, la fonction ne rend rien (elle ne
              -- lit que les lignes que le cabinet a saisies ou changées).
              case when s.prise = 'forcee'
                   then app.montants_pris_en_charge(p.id) end as du_cabinet,
              ${COLONNES_DU_SUIVI},
              ${COLONNES_DU_CIRCUIT}
         from vecues h
         join lignes p on p.id = h.piece_id
         left join droits d on d.tenant_id = p.tenant_id
         -- Une déclaration déposée porte sa période : son nom et son mois en viennent.
         ${JOINTURE_DE_LA_DECLARATION}
         left join prenoms pr on pr.user_id = p.created_by
         left join (
           select ep.piece_id, max(ep.remis_le) as remise_le
             from exports_pieces_v ep
            where ep.tenant_id = any($1::uuid[])
            group by ep.piece_id
         ) rm on rm.piece_id = p.id
         -- Où en est la pièce chez le cabinet : seulement si elle y est partie.
         -- Sans histoire, elle y est partie à sa transmission, et rien d'autre.
         cross join lateral (
           select case when p.vis <> 'partage' then null
                       when h.a_une_histoire then h.suivi_envoyee
                       else coalesce(p.transmise_le, p.created_at) end as envoyee_le,
                  h.suivi_vue_le as vue_le, h.suivi_vue_par as vue_par,
                  h.suivi_corrigee as corrigee_le, h.suivi_prise_le as prise_le,
                  h.suivi_prise as prise, h.suivi_prise_par as prise_par
         ) s
         -- Le passage siège → propriétaire, et le côté de qui regarde. Sans
         -- histoire : rien n'est passé ; qui reçoit et qui en est l'auteur se
         -- lisent une fois par société et par personne. Le comptable, qui
         -- n'est pas membre, n'en lit rien.
         cross join lateral (
           select case when h.a_une_histoire then h.circuit_recoit
                       when d.membre then d.recoit end as recoit,
                  h.circuit_dernier as dernier, h.circuit_envoyee as envoyee_le,
                  h.circuit_vue_le as vue_le, h.circuit_vue_par as vue_par,
                  h.circuit_retournee as retournee_le, h.circuit_retour_par as retour_par,
                  h.circuit_corrigee as corrigee_le,
                  case when h.a_une_histoire then h.circuit_auteur
                       when d.membre then pr.prenom end as auteur,
                  case when h.a_une_histoire then h.circuit_mienne
                       when d.membre then p.created_by is not distinct from auth.uid() end as mienne
         ) c
         /*
          * LE DERNIER TRAVAIL DE LECTURE, POUR QUE L'ÉCHEC SE VOIE.
          *
          * 24 octobre 2026, Wissem : « rien ne dit que la lecture casse ».
          * L'état est DÉRIVÉ par la vue (rien n'est stocké), une fois pour
          * tout le dossier — pas une sous-requête par pièce.
          */
         left join (
           select distinct on (t.piece_id) t.piece_id, t.etat, t.dernier_motif, t.prenable_a,
                  t.demande_le
             from fabrique.etat_des_travaux_v t
            where t.tenant_id = any($1::uuid[]) and t.nature = 'lecture_piece'
            order by t.piece_id, t.demande_le desc
         ) w on w.piece_id = p.id
        -- Une version précédente n'est pas une pièce de plus (« Reprendre la photo »).
        -- Une pièce archivée a quitté la société : la RLS la laisse lire au
        -- cabinet engagé, et le dirigeant qui est aussi son propre comptable
        -- la revoyait ici, « à reprendre » (recette du 1er novembre 2026).
        where p.tenant_id = any($1::uuid[]) and p.remplacee_par is null and p.archivee_le is null
        order by p.created_at desc`,
    [tenantIds],
  );
  // La base rend les uuid en minuscules ; l'appelant retrouve l'identifiant
  // qu'il a demandé, quelle que soit sa casse.
  const parSociete = new Map<string, PieceDeLaListe[]>(
    tenantIds.map((id) => [id.toLowerCase(), []]),
  );
  // Les décimales de chaque devise (R4) : un total en euros se lit à deux décimales,
  // en dinars à trois — jamais au format d'une autre devise (22 novembre 2026).
  const { rows: devises } = await db.query<{ code: string; exposant: number }>(
    `select code, exposant from ref.devises`,
  );
  const exposants = new Map(devises.map((d) => [d.code, Number(d.exposant)]));
  /*
   * LA RETENUE À LA SOURCE, LA MÊME RÈGLE PARTOUT (pilote, 23 novembre 2026).
   *
   * Quand le dernier jugement de la dernière lecture tranche une retenue, la liste suit la même
   * règle que la fiche (le dirigeant, 23 novembre 2026 : « tout doit être conforme, harmonisé ») :
   * le montant de la pièce est le net à payer, le TTC avant retenue et la retenue l'accompagnent.
   * Une requête pour toute la liste, par l'index des analyses.
   */
  const ids = (rows as Record<string, unknown>[]).map((r) => r["id"] as string);
  const { rows: juges } = ids.length
    ? await db.query(
        `select j.piece_id, j.etat, j.montants ->> 'retenue' as retenue_mineure,
                j.montants ->> 'ttc' as du_mineur, j.montants, j.avoir, j.cases_a_verifier, j.devise
           from unnest($1::uuid[]) t(id)
           cross join lateral (
             select a.piece_id, a.normalisation ->> 'etat' as etat,
                    a.normalisation ->> 'devise' as devise,
                    -- Les montants retenus, lus une fois : la retenue, le dû, et les bases et la
                    -- TVA dont se compose celle d'une pièce à plusieurs taux (tvaJugee).
                    a.normalisation -> 'montants' as montants,
                    -- Le contrôle de nature a reconnu un avoir (titre, ou marque hors du
                    -- titre) : l'alerte de lecture le dit (audit du 1er décembre 2026).
                    exists (select 1 from jsonb_array_elements(a.controles) c
                             where c ->> 'code' = 'nature_piece'
                               and (c -> 'preuves' ->> 'avoir' = 'true'
                                    or c -> 'preuves' ->> 'avoirHorsDuTitre' = 'true')) as avoir,
                    -- Les cases que le jugement dit « à vérifier » et qu'aucune précision n'a
                    -- encore réglées (« C'est juste » ou une correction, 9 décembre 2026) : la
                    -- Bibliothèque les compte. Les états par champ, comme lectureDesChamps.
                    (select count(*)::int
                       from jsonb_array_elements(a.controles) c
                       cross join lateral jsonb_each(
                         case when jsonb_typeof(c -> 'preuves' -> 'etats') = 'object'
                              then c -> 'preuves' -> 'etats' else '{}'::jsonb end) e(champ, v)
                      where c ->> 'code' = 'confiance_lecture' and v ->> 'etat' = 'a_verifier'
                        and not exists (select 1 from precisions_v q
                                         where q.piece_id = a.piece_id and q.champ = e.champ)
                    ) as cases_a_verifier
               from capture.analyses a
               join lateral (select id from capture.extractions x
                              where x.piece_id = a.piece_id order by x.created_at desc limit 1) e
                 on e.id = a.extraction_id
              where a.piece_id = t.id
              order by a.created_at desc limit 1
           ) j`,
        [ids],
      )
    : { rows: [] };
  const jugesParPiece = new Map(
    (juges as Record<string, unknown>[]).map((j) => [String(j["piece_id"]).toLowerCase(), j]),
  );
  /*
   * À QUI SONT LES PIÈCES TYPÉES (OCR-38). Une quittance, un PV, un relevé dont les parties lues ne
   * sont pas la société du dossier se disent « autre société » : la règle est celle du Socle, les
   * champs qui nomment une partie viennent de `ref.grille_parties`. Une facture n'est pas concernée.
   */
  const typees = (rows as Record<string, unknown>[])
    .filter((r) => r["grille_lue"] !== null && r["grille_lue"] !== "facture")
    .map((r) => r["id"] as string);
  /*
   * CE QUE LA PERSONNE A CORRIGÉ D'UNE PIÈCE TYPÉE VAUT DANS TOUTES LES LISTES : l'en-tête se compose
   * de la lecture et du crayon par la règle de la fiche (`lecture-corrigee.ts`), une seule fois ici.
   */
  const typesAEnTete = await typesDeDocumentAEnTete(db);
  const corrections = await correctionsDesPieces(
    db,
    (rows as Record<string, unknown>[])
      .filter(
        (r) =>
          (r["grille_lue"] !== null && r["grille_lue"] !== "facture") ||
          typesAEnTete.has(String(r["document_kind"])),
      )
      .map((r) => r["id"] as string),
  );
  const enTetes = await enTetesDesPieces(
    db,
    (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      tenantId: r["tenant_id"] as string,
      grilleLue: (r["grille_lue"] as string | null) ?? null,
      lus: (r["en_tete"] ?? []) as Array<{ champ: string; valeur: string }>,
    })),
    corrections,
  );
  const titulaires = await auNomDeLaSocieteParPiece(db, typees, corrections);
  /*
   * LE TYPE LU, PAR SON CODE DE TYPE DE DOCUMENT (recu_quittance -> recu_de_paiement) : le référentiel
   * le nomme en fr, en et ar (`referentiel.typesDeDocument`). Une requête pour la liste, seulement
   * pour les grilles typées lues — jamais une sous-requête par pièce (budget de lecture de la liste).
   */
  const typesDeDocument = new Map<string, string>();
  if (typees.length > 0) {
    const grilles = [
      ...new Set(
        (rows as Record<string, unknown>[])
          .map((r) => r["grille_lue"] as string | null)
          .filter((g): g is string => g !== null && g !== "facture"),
      ),
    ];
    const { rows: documents } = await db.query<{
      tenant_id: string;
      grille: string;
      document_type: string | null;
    }>(
      `select o.id as tenant_id, g.code as grille, g.document_type
         from organizations_v o
         join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
         join ref.grilles g on g.pack_version_id = jp.id
        where o.id = any($1::uuid[]) and g.code = any($2::text[]) and g.document_type is not null
        order by jp.effective_from`,
      [
        [...new Set((rows as Record<string, unknown>[]).map((r) => r["tenant_id"] as string))],
        grilles,
      ],
    );
    for (const d of documents)
      typesDeDocument.set(`${d.tenant_id.toLowerCase()}/${d.grille}`, d.document_type!);
  }
  for (const r of rows as Record<string, unknown>[]) {
    const id = String(r["id"]).toLowerCase();
    parSociete
      .get((r["tenant_id"] as string).toLowerCase())
      ?.push(
        versPieceLue(
          r,
          exposants,
          jugesParPiece.get(id),
          titulaires.get(id) ?? null,
          typesDeDocument.get(
            `${String(r["tenant_id"]).toLowerCase()}/${String(r["grille_lue"])}`,
          ) ?? null,
          enTetes.get(id) ?? null,
        ),
      );
  }
  return tenantIds.map((tenantId) => ({
    tenantId,
    pieces: parSociete.get(tenantId.toLowerCase()) ?? [],
  }));
}

/** Un rôle de la vue tel que la base le rend. */
interface RoleEnBase {
  section: RoleDeVue["section"];
  groupe: string | null;
  role: string;
  champ_code: string;
  sens_champ_code: string | null;
  ordre: number;
  type: string | null;
  masque: number | null;
  domaine: string | null;
  devise: string;
  pack: string;
  montre_si_lu: boolean;
  /** Le rôle est la somme des lignes de ces grandeurs de frais. */
  grandeurs?: string[] | null;
  /** Le libellé du champ, quand aucun rôle de la vue ne le nomme. */
  libelle?: string | null;
}

/** Les champs d'une grille, tels que le référentiel les nomme, pour la revue de la comptabilité. */
async function rolesDeLaGrille(
  db: Requete,
  pieceId: string,
  grille: string,
): Promise<RoleEnBase[]> {
  const { rows } = await db.query<RoleEnBase>(
    `select case when gc.repetee then 'rangee' else 'resume' end as section, 'piece' as groupe,
            gc.code as role, gc.code as champ_code, null as sens_champ_code,
            (1000 + row_number() over (order by gc.type = 'montant', gc.parcelle, gc.code))::int as ordre,
            gc.type, c.masque, c.domaine, o.currency as devise, jp.id as pack,
            gc.obligatoire <> 'oui' as montre_si_lu, gc.libelle
       from pieces_v pv
       join organizations_v o on o.id = pv.tenant_id
       join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
       join ref.grilles g on g.pack_version_id = jp.id and g.code = $2
                         and g.valid_from <= current_date
                         and (g.valid_to is null or g.valid_to >= current_date)
       join ref.grille_champs gc on gc.grille_id = g.id
       left join ref.concepts c on c.id = gc.concept_id
      -- Une signature, une case cochée se voient sur la pièce : rien à recopier.
      where pv.id = $1 and gc.type <> 'booleen'
      order by ordre`,
    [pieceId, grille],
  );
  return rows;
}

/** L'écran de famille d'une grille (`ref.grille_ecran`), en vigueur, pour un pack. */
const ECRAN_DE_LA_GRILLE = `select e.famille, e.groupe_cle, e.controle, e.onglets, e.echeance_posee
   from ref.grille_ecran e
  where e.pack_version_id = $1 and e.grille_code = $2
    and e.valid_from <= current_date and (e.valid_to is null or e.valid_to >= current_date)
  order by e.valid_from desc
  limit 1`;

function versEcranDeLaFamille(
  e:
    | {
        famille: string;
        groupe_cle: string | null;
        controle: EcranDeLaFamille["controle"];
        onglets: string[];
        echeance_posee: boolean;
      }
    | undefined,
): EcranDeLaFamille | null {
  return e
    ? {
        famille: e.famille,
        groupeCle: e.groupe_cle,
        controle: e.controle,
        onglets: e.onglets,
        echeancePosee: e.echeance_posee,
      }
    : null;
}

/**
 * La vue d'une pièce lue sans AUCUNE valeur retenue : sa dernière lecture n'a rendu aucun champ.
 *
 * - Lue SANS grille (`20261231661810`) : ni son titre ni sa déclaration n'ont désigné de type ;
 *   l'écran est celui de la grille réservée (`GRILLE_DE_LA_PIECE_NON_RECONNUE`) : il dit le type
 *   choisi par la personne, ou « Autre » (décision du dirigeant, 9 décembre 2026).
 * - Lue sous une grille qui a son écran, sans champ lu (un bulletin de paie que le moteur n'a pas
 *   prouvé) : l'écran de SA grille, sans valeur — jamais celui d'une facture (recette du
 *   9 décembre 2026 : un bulletin, une déclaration mensuelle retombaient sur « TND TTC »).
 *
 * `null` : la pièce n'a pas été lue, ou sa grille n'a pas d'écran (une facture).
 */
async function vueSansChampLu(db: Requete, pieceId: string): Promise<VueDeLaLecture | null> {
  const { rows } = await db.query<{ grille: string | null; sans: boolean }>(
    `select x.grille_code as grille, x.grille_id is null as sans from capture.champs_lus x
      where x.piece_id = $1 order by x.created_at desc, x.lecture_id limit 1`,
    [pieceId],
  );
  const derniere = rows[0];
  if (!derniere) return null;
  if (derniere.sans) return vueDeLEcranSeul(db, pieceId, GRILLE_DE_LA_PIECE_NON_RECONNUE);
  return derniere.grille ? vueDeLEcranSeul(db, pieceId, derniere.grille) : null;
}

/** Un jeton du plan (`token_plan_v`), ses coordonnées en nombres. */
function jetonDuPlan(t: Record<string, unknown>) {
  return {
    page: Number(t["page"]),
    ordinal: Number(t["ordinal"]),
    text: t["text"] as string,
    x0: Number(t["x0"]),
    y0: Number(t["y0"]),
    x1: Number(t["x1"]),
    y1: Number(t["y1"]),
  };
}

/**
 * Le type que la personne a choisi APRÈS la dernière lecture inscrite n'a aucun écran de famille
 * (`ref.grille_ecran.type_au_crayon`) : une facture, un avoir, un bon de commande… La pièce lue
 * comme un chèque puis corrigée en facture d'achat prend alors l'écran commun : la lecture d'avant
 * ne décide plus de son écran (revue de la PR 520). Un type précis choisi ensuite au crayon
 * (`grille`) l'emporte, comme partout.
 */
async function typeChoisiSansEcran(db: Requete, pieceId: string): Promise<boolean> {
  const { rows } = await db.query<{ sans: boolean }>(
    `with dit as (
       select q.valeur, q.decided_at
         from precisions_v q
        where q.piece_id = $1 and q.champ in ('document_kind', 'grille')
        order by q.decided_at desc, q.id
        limit 1)
     select not exists (select 1 from ref.grille_ecran e where e.type_au_crayon = d.valeur) as sans
       from dit d
       join precisions_v k on k.piece_id = $1 and k.champ = 'document_kind'
                          and k.decided_at = d.decided_at and k.valeur = d.valeur
      -- Une pièce jamais lue n'a pas de lecture d'avant : la règle ne la touche pas.
      where d.decided_at > (select max(l.created_at) from capture.champs_lus l
                             where l.piece_id = $1)`,
    [pieceId],
  );
  return rows[0]?.sans ?? false;
}

/**
 * La vue d'une pièce dont l'écran n'affirme AUCUNE valeur : la pièce non reconnue, ou un document
 * de référence (statuts, extrait RNE, attestation CNSS, contrat, bail) que la décision du dirigeant
 * du 9 décembre 2026 réduit à son type et à son aperçu — sa grille n'a aucune ligne de vue. L'écran
 * est celui que `ref.grille_ecran` décrit pour la grille, au pack du dossier ; `null` sans écran.
 */
async function vueDeLEcranSeul(
  db: Requete,
  pieceId: string,
  grille: string,
): Promise<VueDeLaLecture | null> {
  const { rows } = await db.query<{ pack: string }>(
    `select jp.id as pack
       from pieces_v pv
       join organizations_v o on o.id = pv.tenant_id
       join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
      where pv.id = $1
      order by jp.effective_from desc
      limit 1`,
    [pieceId],
  );
  const pack = rows[0]?.pack;
  if (!pack) return null;
  const { rows: ecrans } = await db.query<{
    famille: string;
    groupe_cle: string | null;
    controle: EcranDeLaFamille["controle"];
    onglets: string[];
    echeance_posee: boolean;
  }>(ECRAN_DE_LA_GRILLE, [pack, grille]);
  const ecran = versEcranDeLaFamille(ecrans[0]);
  if (!ecran) return null;
  return construireLaVue(grille, [], [], { montant: (m) => m }, ecran);
}

function versPieceLue(
  r: Record<string, unknown>,
  exposants: ReadonlyMap<string, number>,
  juge?: Record<string, unknown>,
  /** `false` : les parties lues d'une pièce typée ne sont pas la société du dossier. */
  auNomDeLaSociete: boolean | null = null,
  /** Le code de type de document de la grille lue (le référentiel le nomme dans la langue de l'écran). */
  typeLuDocument: string | null = null,
  /** L'en-tête d'une pièce typée, corrections comprises (`enTetesDesPieces`) ; nul : une facture. */
  enTete: EnTeteDeLaPiece | null = null,
) {
  /*
   * CE QUE LA PERSONNE A CORRIGÉ VAUT DANS LA LISTE COMME SUR LA FICHE (pilote, 22 novembre
   * 2026) : le TTC et la date dits à la main, lus par `app.pieces_de_la_liste`.
   */
  const dit = {
    ttc: (r["precision_ttc"] as string | null) ?? null,
    date: (r["precision_date"] as string | null) ?? null,
  };
  const lu = (r["payload"] ?? null) as {
    issuer?: string;
    document_date?: string;
    document_kind?: string;
    currency?: string;
    totals?: { ttc?: string; base_ht?: string; vat?: string };
    lines?: Array<{ vat_amount?: unknown; tax_code?: unknown }>;
  } | null;
  const cab = versMontantsDuCabinet(r["du_cabinet"]);
  /*
   * UN TYPE HORS FACTURE (OCR-26, OCR-27, OCR-38). L'en-tête d'un procès-verbal, d'un relevé, d'une
   * quittance se lit dans les champs de sa grille (`ref.grille_en_tete`), pas dans la désignation
   * d'une facture. Lu, il ne passe qu'APRÈS ce que la lecture de facture et la personne ont dit : il
   * remplit un vide. Corrigé au crayon, il est la parole de la personne : il passe avant toute
   * lecture, et une case vidée reste vide. Le total d'une quittance est son net reçu,
   * en unités mineures dans le champ : il se rend à la précision de la devise du dossier.
   */
  const grilleLue = (r["grille_lue"] as string | null) ?? null;
  const typee = grilleLue !== null && grilleLue !== "facture";
  const etatTypee = versEtatDeLaGrille(r["etat_de_la_grille"]);
  const roleLu = (role: string) => enTete?.roles.get(role) ?? null;
  const deviseDossier = (r["devise_dossier"] as string | null) ?? null;
  const decimalesDossier = deviseDossier === null ? undefined : exposants.get(deviseDossier);
  const totalInscrit = roleLu("total")?.valeur ?? null;
  const totalTypee =
    totalInscrit !== null && /^\d+$/u.test(totalInscrit) && decimalesDossier !== undefined
      ? depuisUniteMineure(Number(totalInscrit), decimalesDossier)
      : null;
  /** Le crayon d'abord (une case vidée vaut « rien »), puis la lecture de facture, puis celle du type. */
  const selonLeCrayon = (role: string, facture: string | null | undefined, type: string | null) =>
    roleLu(role)?.corrige ? type : (facture ?? type);
  // La devise que le jugement a retenue (dite par une personne, sinon lue), à défaut la lecture.
  const deviseRetenue = (juge?.["devise"] as string | null | undefined) ?? lu?.currency ?? null;
  const retenue = netDeLaRetenue(juge, exposants.get(deviseRetenue ?? ""));
  const total =
    cab?.ttc ??
    retenue?.netAPayer ??
    dit.ttc ??
    selonLeCrayon("total", lu?.totals?.ttc, totalTypee);
  const emetteur =
    (r["emetteur_dit"] as string | null) ??
    selonLeCrayon("emetteur", lu?.issuer, roleLu("emetteur")?.valeur ?? null);
  const dateDocument =
    cab?.dateEcriture ??
    dateDeLaPiece(
      selonLeCrayon("date", lu?.document_date, roleLu("date")?.valeur ?? null),
      dit.date,
    );
  /*
   * CE QUE LA PIÈCE DOIT DIRE AVANT DE PARTIR (audit du 1er décembre 2026 : OCR-34, CAB-42).
   * La même règle du Socle pour l'écran de vérification et la file du cabinet. Une pièce qui
   * n'est pas encore lue, ou qui n'a pas à l'être (reçu, document joint), n'a rien à dire.
   */
  const alerte =
    r["status"] === "capturee" || Boolean(r["accompagne"]) || Boolean(r["jointe"])
      ? null
      : alerteDeLecture({
          total,
          emetteur,
          dateDocument,
          // Le total dit à la main, ou tranché par le cabinet : une personne l'a vu sur la pièce.
          totalDitParLaPersonne:
            dit.ttc !== null ||
            cab?.ttc != null ||
            (roleLu("total")?.corrige === true && totalTypee !== null),
          priseEnCharge: versSuivi(r)?.prise != null,
          nonControlee: r["non_controlee"] === true,
          // Lue sans grille : ni titre ni déclaration n'a reconnu son type.
          ...(r["sans_grille"] === true ? { typeNonReconnu: true } : {}),
          // Un type dont la grille ne porte aucun total (relevé, procès-verbal) n'en réclame pas.
          ...(typee
            ? {
                typeSansTotal: etatTypee?.sansTotal === true,
                ...(etatTypee ? { grille: etatTypee } : {}),
                autreSociete: auNomDeLaSociete === false,
              }
            : {}),
          jugement: juge
            ? { etat: (juge["etat"] as string | null) ?? null, avoir: juge["avoir"] === true }
            : null,
        });
  const sensRetenu = sensRetenuDeLaPiece({
    cabinet: cab?.documentKind ?? null,
    type: (r["document_kind"] as string | null) ?? null,
    statut: (r["document_kind_statut"] as string | null) ?? null,
    coteDit: (r["precision_sens"] as string | null) ?? null,
    cotePropose: (r["sens_propose"] as string | null) ?? null,
    lu: lu?.document_kind ?? null,
    coteDeclare: (r["cote_declare"] as string | null) ?? null,
  });
  return {
    id: r["id"] as string,
    status: r["status"] as string,
    createdAt: r["created_at"] as string,
    auteurId: (r["created_by"] as string | null) ?? null,
    vis: r["vis"] as string,
    gardeeLe: (r["gardee_le"] as string | null) ?? null,
    transmiseLe: r["transmise_le"] ? new Date(r["transmise_le"] as string).toISOString() : null,
    accompagne: Boolean(r["accompagne"]),
    jointe: Boolean(r["jointe"]),
    comptabilite: Boolean(r["comptabilite"]),
    remiseLe: r["remise_le"] ? new Date(r["remise_le"] as string).toISOString() : null,
    emetteur,
    declaration: (r["declaration"] as DeclarationDeLaPiece | null) ?? null,
    // La date donnée à la main complète une date non lue, comme sur la fiche.
    dateDocument,
    /*
     * Le sens, par la règle du Socle que la fiche, le jugement et la proposition suivent
     * (`sensRetenuDeLaPiece`, 12 décembre 2026) : cabinet, type confirmé, côté dit, côté
     * proposé au cabinet (il range déjà la pièce chez la PME), lu, puis le type DÉCLARÉ à
     * l'import (G6c). Un type précisé qui n'est pas une facture (un ticket) se dit encore
     * quand aucun sens ne se dit.
     */
    kind:
      sensRetenu?.sens ??
      cab?.documentKind ??
      (lu?.document_kind as string | undefined) ??
      (r["precision_kind"] as string | null),
    // Le TTC corrigé l'emporte sur le TTC lu, comme sur la fiche ; l'écriture du cabinet sur les deux.
    // Une retenue tranchée : le net à payer (TTC − retenue), la même règle que la fiche.
    total,
    // Le TTC avant retenue et la retenue, que la ligne dit sous le net (`null` : aucune).
    retenue: cab || !retenue ? null : { montant: retenue.montant, totalTtc: retenue.totalTtc },
    // La base HT et la TVA lues : l'étape « Vérifier la lecture » les montre (OCR-40). À plusieurs
    // taux sans total imprimé, la TVA que le jugement a prouvée (la somme des taux, 12 décembre 2026).
    ht: lu?.totals?.base_ht ?? null,
    tva:
      lu?.totals?.vat ??
      tvaJugee(juge, exposants.get(deviseRetenue ?? ""), lu?.lines ?? [])?.total ??
      null,
    devise: cab?.devise ?? deviseRetenue,
    decimales: exposants.get(cab?.devise ?? deviseRetenue ?? "") ?? null,
    typeDeDocument: (r["document_kind"] as string | null) ?? null,
    // La grille du type que le sudoku a lu hors facture (`pv_ago`, `releve_bancaire`…) ; nul : une facture.
    typeLu: typee ? grilleLue : null,
    // Le même type, par son code de type de document : l'écran le nomme dans la langue de la personne.
    typeLuDocument: typee ? typeLuDocument : null,
    typeSansTotal: etatTypee?.sansTotal === true,
    alerte,
    casesAVerifier: Number(juge?.["cases_a_verifier"] ?? 0),
    // Un côté proposé par la PME, que le comptable n'a pas encore tranché.
    sensAConfirmer: sensRetenu?.source === "propose",
    suivi: versSuivi(r),
    circuit: versCircuit(r),
    lectureRefusee: (r["lecture_refusee"] ?? null) as { motif: string; le: string } | null,
    // Le motif brut ne quitte jamais le serveur : il peut porter un message
    // technique. Seul son code `lecture.*` reconnu voyage.
    lecture: r["lecture_etat"]
      ? {
          etat: r["lecture_etat"] as EtatDUnTravail,
          demandeLe: new Date(r["lecture_demande_le"] as string | Date).toISOString(),
          code: codeDeLecture(r["lecture_motif"] as string | null),
          refus: motifDuRefus(r["lecture_etat"] as EtatDUnTravail, r["lecture_motif"]),
          reessaieLe:
            r["lecture_reessaie_le"] == null
              ? null
              : new Date(r["lecture_reessaie_le"] as string | Date).toISOString(),
        }
      : null,
  };
}

/**
 * Le jour qui fait foi pour une pièce : la date lue, à défaut celle que la
 * personne a donnée, à défaut la réception — la règle du jugement
 * (`analyserPiece`) — et la juridiction de son dossier.
 */
async function jourDeLaPiece(
  db: Requete,
  pieceId: string,
): Promise<{ jurisdiction: string; jour: string }> {
  const { rows } = await db.query<{
    jurisdiction: string;
    recue_le: string;
    lue: string | null;
    dite: string | null;
  }>(
    `select o.jurisdiction, to_char(v.recue_le, 'YYYY-MM-DD') as recue_le,
            (select x.payload ->> 'document_date' from capture.extractions x
              where x.piece_id = p.id order by x.created_at desc limit 1) as lue,
            (select q.valeur from capture.precisions q
              where q.piece_id = p.id and q.champ = 'document_date'
              order by q.decided_at desc limit 1) as dite
       from capture.pieces p
       join pieces_v v on v.id = p.id
       join identity.organizations o on o.id = p.tenant_id
      where p.id = $1`,
    [pieceId],
  );
  const piece = rows[0];
  if (!piece) throw new Error("piece.not_found");
  return {
    jurisdiction: piece.jurisdiction,
    jour: dateDeLaPiece(piece.lue, piece.dite) ?? piece.recue_le,
  };
}

export const capture = {
  /**
   * Ouvre la ligne d'une pièce et rend son identifiant.
   *
   * L'ordre est inversé par rapport à l'ancien adaptateur, qui déposait le
   * fichier d'abord et enregistrait ensuite. Il le fallait : le chemin contient
   * l'identifiant, et l'identifiant naît de l'insertion. Le chemin est ensuite
   * réécrit dans la même transaction, pour que `storage_path` dise toujours la
   * vérité.
   */
  async enregistrer(
    db: Requete,
    input: {
      tenantId: string;
      entityId?: string | null;
      source: string;
      vis: string;
      idempotencyKey: string;
      contentType?: string | null;
      pageCount?: number | null;
      /**
       * Ce que la personne a DÉCLARÉ au moment de la photo.
       *
       * Déclaré, pas vérifié : le statut posé est « a_confirmer », et la
       * lecture pourra le contredire — c'est elle qui tranche, par la
       * position du matricule. Une déclaration est une intention, pas une
       * preuve.
       */
      documentKind?: string | null;
      /** Le côté déclaré avec un type rangé des deux côtés (« Ventes → Avoir »). */
      coteDeclare?: string | null;
      /**
       * La pièce dont celle-ci est issue : la facture, pour un reçu de
       * paiement ou un justificatif. Sans elle, le cabinet voit un reçu
       * flottant et personne ne peut dire ce qu'il atteste.
       */
      sourcePieceId?: string | null;
      /**
       * Les règlements qu'un reçu ATTESTE — ceux que l'écran a mis dessus.
       *
       * Inscrits dans la même transaction que le reçu (`recu_attester_paiements`) :
       * un reçu sans cette liste ne saurait pas qu'il ne compte plus quand l'un
       * d'eux est annulé.
       */
      paiementsAttestes?: string[] | null;
      /**
       * La pièce que cette photo REMPLACE (« Reprendre la photo ») : la
       * nouvelle prend sa place — retour en cours, rattachements, file du
       * cabinet —, l'ancienne reste comme version précédente. Dans la même
       * transaction que l'enregistrement : une photo de remplacement ne naît
       * jamais sans lien.
       */
      remplace?: string | null;
    },
  ): Promise<{ id: string; chemin: string }> {
    // L'empreinte (`p_sha256`) reste nulle ICI : à l'enregistrement, les octets
    // ne sont pas encore arrivés. Elle est calculée sur le flux reçu et scellée
    // par la route de dépôt (stockage.ts, capture_sceller_empreinte).
    const { rows } = await db.query<{ id: string }>(
      `select public.capture_piece_register($1, $2, $3, $4, $5, $6::app.vis_t,
                                            null, $7::smallint, $8, $9) as id`,
      [
        input.tenantId,
        input.source,
        // Provisoire, réécrit juste après : la RPC exige un chemin non nul, et
        // l'identifiant qui le compose n'existe pas encore.
        `${input.tenantId}/en-cours`,
        input.idempotencyKey,
        input.entityId ?? null,
        // Une photo de remplacement naît privée : c'est `piece_remplacer` qui
        // lui donne la place de l'ancienne, sans en faire une transmission
        // nouvelle (un impayé ne l'empêche pas de corriger une pièce envoyée).
        input.remplace ? "personnel" : input.vis,
        input.pageCount ?? null,
        input.documentKind ?? null,
        input.sourcePieceId ?? null,
      ],
    );
    const id = rows[0]!.id;

    // Le chemin — dossier, puis identifiant — se pose par sa porte, qui le
    // calcule de la pièce elle-même (la clé d'idempotence peut rendre une
    // pièce déjà enregistrée : son dossier vient de la base, pas de l'appel).
    // Un client ne réécrit plus `storage_path` (lot 6, verrous en base).
    const { rows: pose } = await db.query<{ chemin: string }>(
      `select public.capture_piece_poser_chemin($1, $2) as chemin`,
      [id, input.contentType ?? null],
    );
    const chemin = pose[0]!.chemin;

    // Rejouable : la base n'inscrit le côté déclaré qu'une fois.
    if (input.coteDeclare) {
      await db.query(`select public.capture_piece_declarer_le_cote($1, $2)`, [
        id,
        input.coteDeclare,
      ]);
    }

    // Rejouable : la même clé rend le même reçu, et la base n'inscrit la
    // même liste qu'une fois.
    if (input.paiementsAttestes && input.paiementsAttestes.length > 0) {
      await db.query(`select public.recu_attester_paiements($1, $2::uuid[])`, [
        id,
        input.paiementsAttestes,
      ]);
    }
    // Rejouable aussi : la même paire rend `deja`.
    if (input.remplace) {
      await db.query(`select public.piece_remplacer($1, $2)`, [input.remplace, id]);
    }
    return { id, chemin };
  },

  /**
   * Son Mon espace, hors des sociétés qu'il a quittées (lot 4) : il part avec
   * son compte. La base le rend à son auteur seul ; il le télécharge (route
   * `/pieces/:id/contenu`, sous RLS) et le supprime, sans jamais l'envoyer.
   */
  async monEspaceHorsSociete(db: Requete): Promise<PieceDeMonEspace[]> {
    const { rows } = await db.query(
      `select id, tenant_id, societe, created_at, content_type, document_kind
         from public.mon_espace_hors_societe()`,
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      tenantId: r["tenant_id"] as string,
      societe: r["societe"] as string,
      createdAt: new Date(r["created_at"] as string | Date).toISOString(),
      contentType: (r["content_type"] as string | null) ?? null,
      documentKind: (r["document_kind"] as string | null) ?? null,
    }));
  },

  /**
   * Les rangements de SON espace privé dans une société (planche 10) : le
   * rayon et le nom de chaque papier. La base ne rend que ceux de l'appelant.
   */
  async mesRangementsPrives(db: Requete, tenantId: string): Promise<RangementPrive[]> {
    const { rows } = await db.query<{ piece_id: string; rayon: string; nom: string | null }>(
      `select piece_id, rayon, nom from capture.rangements_prives where tenant_id = $1`,
      [tenantId],
    );
    return rows.map((r) => ({ pieceId: r.piece_id, rayon: r.rayon, nom: r.nom }));
  },

  /**
   * La note d'une pièce : son texte (s'il y en a une et que l'appelant lit la pièce — la politique
   * de la table suit `app.piece_lisible`), si elle se change encore, et sa longueur maximale (le
   * réglage de la Tour). Rien n'en part vers un modèle.
   */
  async noteDeLaPiece(db: Requete, pieceId: string): Promise<NoteDeLaPiece> {
    const { rows } = await db.query<{
      texte: string | null;
      ecrite_le: Date | null;
      modifiable: boolean;
      longueur_max: number;
    }>(
      `select n.texte, n.ecrite_le,
              app.note_de_piece_modifiable($1::uuid) as modifiable,
              app.note_de_piece_longueur_max() as longueur_max
         from (select 1) x
         left join capture.notes_de_piece n on n.piece_id = $1::uuid`,
      [pieceId],
    );
    const r = rows[0]!;
    return {
      texte: r.texte,
      ecriteLe: r.ecrite_le ? new Date(r.ecrite_le).toISOString() : null,
      modifiable: r.modifiable,
      longueurMax: Number(r.longueur_max),
    };
  },

  /** Écrire, remplacer ou (vide) effacer la note d'une pièce, par sa porte. La base borne et fige. */
  async ecrireLaNote(
    db: Requete,
    pieceId: string,
    texte: string,
  ): Promise<{ pieceId: string; texte: string | null; ecriteLe: string | null }> {
    if (typeof texte !== "string") throw refusMetier("refus.saisie.mal_formee");
    const { rows } = await db.query<{
      r: { pieceId: string; texte: string | null; ecriteLe: string | null };
    }>(`select public.piece_note_ecrire($1, $2) as r`, [pieceId, texte]);
    const r = rows[0]!.r;
    return {
      pieceId: r.pieceId,
      texte: r.texte,
      ecriteLe: r.ecriteLe ? new Date(r.ecriteLe).toISOString() : null,
    };
  },

  /** Ranger un papier privé : son rayon, et son nom s'il en a un. Pour soi seul. */
  async rangerPrive(
    db: Requete,
    pieceId: string,
    rayon: string,
    nom: string | null,
  ): Promise<RangementPrive> {
    if (typeof rayon !== "string" || rayon.trim().length === 0 || rayon.length > 40)
      throw refusMetier("refus.saisie.mal_formee");
    if (nom !== null && (typeof nom !== "string" || nom.length > 80))
      throw refusMetier("refus.saisie.mal_formee");
    const { rows } = await db.query<{ r: { piece_id: string; rayon: string; nom: string | null } }>(
      `select public.piece_privee_ranger($1, $2, $3) as r`,
      [pieceId, rayon, nom],
    );
    const r = rows[0]!.r;
    return { pieceId: r.piece_id, rayon: r.rayon, nom: r.nom };
  },

  /**
   * Renommer un rayon de son espace privé : le mot change sur tous ses rangements de la
   * société, jamais sur ceux d'un autre (UX-15). Renvoie combien de papiers ont changé de rayon.
   */
  async renommerRayon(
    db: Requete,
    tenantId: string,
    ancien: string,
    nouveau: string,
  ): Promise<{ renommes: number }> {
    for (const mot of [ancien, nouveau])
      if (typeof mot !== "string" || mot.trim().length === 0 || mot.length > 40)
        throw refusMetier("refus.saisie.mal_formee");
    const { rows } = await db.query<{ r: { renommes: number } }>(
      `select public.rayon_renommer($1, $2, $3) as r`,
      [tenantId, ancien, nouveau],
    );
    return { renommes: Number(rows[0]!.r.renommes) };
  },

  async lister(db: Requete, tenantId: string) {
    // Une pièce remplacée par une nouvelle photo quitte les listes : elle
    // reste, comme version précédente, derrière celle qui la remplace.
    const { rows } = await db.query(
      `select ${colonnesDeLaPiece()}
         from pieces_v where tenant_id = $1 and remplacee_par is null and archivee_le is null
        order by created_at desc limit 100`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map(versPiece);
  },

  /**
   * Le dossier d'une pièce : sa dernière extraction, ses citations, son plan de
   * tokens. Les octets ne sont pas ici — ils ont leur route.
   */
  /**
   * Les pièces d'un dossier, chacune avec sa dernière lecture.
   *
   * `left join lateral` plutôt qu'une seconde requête recollée en mémoire :
   * la dernière extraction de chaque pièce se choisit là où sont les lignes.
   * Les pièces jamais lues restent dans le résultat, avec des colonnes nulles
   * — les cacher reviendrait à nier qu'elles ont été déposées.
   */
  async listAvecLecture(db: Requete, tenantId: string) {
    const [lot] = await piecesLuesDe(db, [tenantId]);
    return lot?.pieces ?? [];
  },

  /**
   * Les pièces de PLUSIEURS sociétés, chacune avec sa dernière lecture — UN
   * aller-retour, UNE requête, quel que soit le nombre de sociétés.
   *
   * 7 novembre 2026, recette d'un propriétaire de nombreuses sociétés : la
   * bibliothèque appelait `listAvecLecture` une fois par société. Cent
   * sociétés, cent transactions, cent fois le même plan — l'écran attendait
   * la plus lente. La base filtre toujours (RLS) : une société où l'appelant
   * n'est pas membre revient vide, jamais en erreur.
   *
   * Rendu dans l'ordre demandé, une entrée par société, même vide : l'écran
   * range chaque lot sous la clé de sa société.
   */
  async listAvecLectureDesSocietes(db: Requete, tenantIds: string[]) {
    return piecesLuesDe(db, idsDeSocietes(tenantIds));
  },

  async dossier(db: Requete, pieceId: string) {
    const { rows: pieces } = await db.query(
      `select ${colonnesDeLaPiece()} from pieces_v where id = $1`,
      [pieceId],
    );
    const brut = (pieces as Record<string, unknown>[])[0];
    if (!brut) throw new Error("piece.not_found");

    const [
      { rows: ex },
      { rows: cit },
      { rows: tok },
      { rows: prec },
      { rows: refus },
      { rows: suivi },
      { rows: circuit },
      { rows: montants },
      { rows: juge },
      { rows: exposant },
      { rows: archive },
      { rows: client },
      { rows: remise },
      { rows: ttcImprime },
      { rows: deviseDuReglement },
    ] = await Promise.all([
      db.query(
        `select id, contract, payload, flags, created_at
           from extractions_v where piece_id = $1 order by created_at desc limit 1`,
        [pieceId],
      ),
      db.query(`select field, page, bbox, zone from citations_v where piece_id = $1`, [pieceId]),
      db.query(
        `select page, ordinal, text, x0, y0, x1, y1
           from token_plan_v where piece_id = $1 order by ordinal`,
        [pieceId],
      ),
      // La dernière précision par champ : ce que la personne a tranché.
      // Les champs de la lecture (montants du pied, lignes) portent en plus qui
      // a saisi et quand : le cabinet voit la valeur lue, la valeur saisie,
      // l'auteur. `app.auteur_d_une_precision` ne rend le nom qu'à qui lit la pièce.
      db.query(
        `select distinct on (champ) champ, valeur, decided_at,
                app.est_un_champ_de_lecture(champ) as de_lecture,
                case when app.est_un_champ_de_lecture(champ) or champ = any($2::text[])
                     then app.auteur_d_une_precision(id) end as par,
                -- « C'est juste » : la précision redit la valeur lue (9 décembre 2026).
                case when app.est_un_champ_de_lecture(champ) or champ = any($2::text[])
                     then app.precision_confirme_la_lecture(id) end as confirme
           from precisions_v where piece_id = $1 order by champ, decided_at desc`,
        [pieceId, [CHAMP_DE_L_EMETTEUR, CHAMP_DE_LA_DATE]],
      ),
      db.query(`select ${REFUS_DE_LECTURE} as lecture_refusee from pieces_v p where p.id = $1`, [
        pieceId,
      ]),
      // Où elle en est chez le cabinet — la même lecture que les listes.
      db.query(`select ${COLONNES_DU_SUIVI} from app.suivi_de_la_piece($1) s`, [pieceId]),
      // Où elle en est chez le propriétaire, et de quel côté on la regarde.
      db.query(`select ${COLONNES_DU_CIRCUIT} from app.circuit_de_la_piece($1) c`, [pieceId]),
      // Forcée, ses montants sont ceux du cabinet ; validée, ceux de la lecture.
      db.query(`select app.montants_pris_en_charge($1) as m`, [pieceId]),
      // Ce que le dernier jugement de la dernière lecture a VÉRIFIÉ : un champ
      // que l'arithmétique prouve se dit « prouvé par le calcul », pas « lu ».
      db.query(
        `select a.normalisation ->> 'etat' as etat, a.normalisation -> 'fermes' as fermes,
                a.normalisation ->> 'baseProposee' as base_proposee,
                -- La retenue à la source que le jugement a retenue, et le dû avant elle
                -- (« Total TTC » quand le TTC imprimé est le net à payer), en unités mineures.
                a.normalisation -> 'montants' ->> 'retenue' as retenue_mineure,
                a.normalisation -> 'montants' ->> 'ttc' as du_mineur,
                -- Les bases et la TVA retenues : la TVA de chaque taux s'en compose (tvaJugee).
                a.normalisation -> 'montants' as montants
           from capture.analyses a
           join lateral (select id from capture.extractions x
                          where x.piece_id = a.piece_id order by x.created_at desc limit 1) e
             on e.id = a.extraction_id
          where a.piece_id = $1
          order by a.created_at desc limit 1`,
        [pieceId],
      ),
      // Les décimales de la devise de la pièce, au référentiel : celles de la saisie.
      db.query(
        `select d.exposant
           from capture.pieces p
           join identity.organizations o on o.id = p.tenant_id
           left join lateral (select x.payload ->> 'currency' as devise from capture.extractions x
                               where x.piece_id = p.id order by x.created_at desc limit 1) x on true
           join ref.devises d
             on d.code = coalesce((select q.valeur from precisions_v q
                                    where q.piece_id = p.id and q.champ = 'currency'
                                    order by q.decided_at desc limit 1),
                                  nullif(upper(x.devise), ''), o.currency)
          where p.id = $1`,
        [pieceId],
      ),
      // Le mandat a pris fin : la pièce se lit dans l'archive de la
      // comptabilité qui l'a prise en charge, sans aucun geste (1.6).
      db.query<{ a: { mandatClosLe: string } | null }>(
        `select public.piece_archive_lire($1) as a`,
        [pieceId],
      ),
      /*
       * Le client que la dernière lecture a nommé : le champ qui nomme une partie
       * (`ref.grille_parties`, nature `nom`) et dont le rôle sur la pièce est `client`
       * (`app.champ_client_lu`, la règle que la porte suit aussi). Sur une vente, l'émetteur est
       * la société elle-même : c'est le client que l'écran nomme (audit du 9 décembre 2026).
       * Le nom dit au crayon l'emporte (`app.client_dit`, 12 décembre 2026) ; la zone reste celle
       * du nom lu.
       */
      db.query<{
        valeur: string | null;
        citation: { page: number; bbox: Record<string, number> } | null;
      }>(
        `select coalesce(app.client_dit($1), l.valeur) as valeur,
                -- Sa zone : l'union des jetons qu'il cite, dans le plan de la lecture qui fait foi
                -- (token_plan_v), sur une seule page, comme vueDeLaLecture.
                (select jsonb_build_object(
                          'page', min(t.page),
                          'bbox', jsonb_build_object('x0', min(t.x0)::float8, 'y0', min(t.y0)::float8,
                                                     'x1', max(t.x1)::float8, 'y1', max(t.y1)::float8))
                   from jsonb_to_recordset(coalesce(l.citations, '[]'::jsonb)) as c(page int, ordinal int)
                   join token_plan_v t
                     on t.piece_id = l.piece_id and t.page = c.page and t.ordinal = c.ordinal
                 having count(*) > 0 and count(distinct t.page) = 1) as citation
           from (select 1) as un
           left join capture.champs_lus l on l.id = app.champ_client_lu($1)`,
        [pieceId],
      ),
      /*
       * La remise globale que le sudoku a lue au pied (9 décembre 2026) : elle n'est pas dans
       * l'extraction, la base HT lue est déjà nette. La fiche la MONTRE, sans crayon. Le champ
       * se désigne par son concept (R12), pas par le code d'une grille ; une remise de ligne
       * porte un rang.
       */
      db.query<{ valeur: string; prouvee: boolean }>(
        `select l.valeur, l.statut = 'prouve' as prouvee
           from capture.champs_lus l
           join ref.grille_champs gc on gc.id = l.grille_champ_id
           join ref.concepts c on c.id = gc.concept_id
          where l.piece_id = $1 and c.code = 'remise' and l.rang is null and l.valeur is not null
            and l.lecture_id = (select x.lecture_id from capture.champs_lus x
                                 where x.piece_id = $1 order by x.created_at desc limit 1)
          limit 1`,
        [pieceId],
      ),
      /*
       * LE TTC IMPRIMÉ AVANT LE TIMBRE (12 décembre 2026, ticket de pharmacie : « Total TTC
       * 118,047 », timbre 1,000, « Net à payer 119,047 »). La chaîne reçoit le net comme total ;
       * le TTC que la pièce imprime avant lui reste lu, au concept `total_ttc` (R12), et la fiche
       * le MONTRE, sans crayon. Seulement quand la même lecture lit aussi un net à payer qui en
       * diffère : sinon, le total suffit.
       */
      db.query<{ valeur: string; prouvee: boolean }>(
        `select t.valeur, t.statut = 'prouve' as prouvee
           from capture.champs_lus t
           join ref.grille_champs gt on gt.id = t.grille_champ_id
           join ref.concepts ct on ct.id = gt.concept_id and ct.code = 'total_ttc'
           join capture.champs_lus n
             on n.lecture_id = t.lecture_id and n.piece_id = t.piece_id
            and n.rang is null and n.valeur is not null and n.valeur <> t.valeur
           join ref.grille_champs gn on gn.id = n.grille_champ_id
           join ref.concepts cn on cn.id = gn.concept_id and cn.code = 'net_a_payer'
          where t.piece_id = $1 and t.rang is null and t.valeur is not null
            and t.lecture_id = (select x.lecture_id from capture.champs_lus x
                                 where x.piece_id = $1 order by x.created_at desc limit 1)
          limit 1`,
        [pieceId],
      ),
      // La devise dans laquelle elle se règle : celle que `capture.un_reglement_dit_vrai` exige.
      db.query<{ code: string; decimales: number }>(
        `select d.code, d.exposant as decimales
           from ref.devises d where d.code = app.devise_de_la_piece(app.version_courante($1))`,
        [pieceId],
      ),
    ]);

    const extraction = (ex as Record<string, unknown>[])[0];
    const precisions = Object.fromEntries(
      (prec as Record<string, unknown>[]).map((p) => [p["champ"] as string, p["valeur"] as string]),
    );
    /*
     * L'extraction est immuable (R7) ; la précision la complète sans la
     * toucher. Le payload RENDU porte la réponse de la personne — là où la
     * lecture avait laissé un vide, et aussi là où la personne a corrigé le
     * type après lecture (23 octobre 2026) : ce qu'elle a confirmé l'emporte,
     * comme dans le jugement (`scan/analyse.ts`). L'écran, la proposition
     * d'écriture et la liste voient le même type ; la base garde les deux.
     */
    const brutLu = extraction?.["payload"];
    /*
     * Un type rangé selon le côté (un avoir, un bon de livraison) ne dit pas s'il
     * est d'achat ou de vente : il ne remplace pas le sens lu, et le côté dit
     * (précision `sens`) l'emporte (22 novembre 2026). Avant, « avoir » prenait la
     * place du sens et la pièce retombait aux achats.
     */
    const { rows: rangement } = precisions["document_kind"]
      ? await db.query<{ selon_le_cote: boolean }>(
          `select dossier_si_vente is not null as selon_le_cote
             from ref.document_types where code = $1`,
          [precisions["document_kind"]],
        )
      : { rows: [] };
    const typeSelonLeCote = rangement[0]?.selon_le_cote === true;
    const corrections: CorrectionDeLecture[] = (prec as Record<string, unknown>[])
      /*
       * La date dite au crayon corrige la lecture quand une date AVAIT été lue (10 décembre 2026) ;
       * donnée à une pièce sans date lue, elle comble un manque et n'est pas une correction.
       */
      .filter(
        (r) =>
          r["de_lecture"] === true ||
          (r["champ"] === CHAMP_DE_LA_DATE && valeurDuChemin(brutLu, CHAMP_DE_LA_DATE) !== null),
      )
      .map((r) => ({
        champ: r["champ"] as string,
        valeur: r["valeur"] as string,
        lue: valeurDuChemin(brutLu, r["champ"] as string),
        par: (r["par"] as string | null) ?? null,
        le: new Date(r["decided_at"] as string).toISOString(),
        confirme: r["confirme"] === true,
      }));
    /*
     * Ce que la personne a CONFIRMÉ (« C'est juste », 9 décembre 2026) : les champs de la lecture
     * et le nom de l'émetteur dont la dernière précision redit la valeur lue. Le cabinet le voit
     * avant de valider.
     */
    const confirmations = (prec as Record<string, unknown>[])
      .filter((r) => r["confirme"] === true)
      .map((r) => ({ champ: r["champ"] as string, par: (r["par"] as string | null) ?? null }));
    const payloadRendu = (() => {
      const brutPayload = extraction?.["payload"];
      if (!brutPayload || typeof brutPayload !== "object") return brutPayload;
      const p = { ...(brutPayload as Record<string, unknown>) };
      if (precisions["document_kind"] && !typeSelonLeCote) {
        p["document_kind"] = precisions["document_kind"];
      }
      if (precisions["sens"]) p["document_kind"] = precisions["sens"];
      // La date donnée à la main l'emporte sur la date lue (10 décembre 2026,
      // `dateDeLaPiece`). Sans elle, la fiche redemandait la date pour toujours.
      const date = dateDeLaPiece(
        p["document_date"] as string | null | undefined,
        precisions["document_date"],
      );
      if (date) p["document_date"] = date;
      // Le nom de l'émetteur corrigé (3 novembre 2026) l'emporte sur le nom
      // lu, comme le type : la personne a la pièce sous les yeux, la lecture
      // a pu prendre un logo pour un nom (« MITEK » pour « MyTek »).
      if (precisions["issuer"]) p["issuer"] = precisions["issuer"];
      // Ce que la personne a corrigé sur la facture (10 novembre 2026) : le
      // pied porte la valeur retenue ; la valeur lue reste dans `corrections`.
      for (const c of corrections) mettreLaValeur(p, c.champ, c.valeur);
      return p;
    })();
    const duCabinet = versMontantsDuCabinet((montants as Record<string, unknown>[])[0]?.["m"]);
    const exposantBrut = (exposant as Record<string, unknown>[])[0]?.["exposant"];
    const exposantDeLaPiece = exposantBrut == null ? null : Number(exposantBrut);
    return {
      piece: versPiece(brut),
      extraction: extraction
        ? {
            id: extraction["id"] as string,
            contract: extraction["contract"] as string,
            payload: payloadRendu,
            // Un constat du moteur que la personne a tranché ne se redit pas à l'écran.
            flags: drapeauxEnVigueur(
              extraction["flags"] as Array<{ field?: unknown; code?: unknown }> | null,
              (prec as Array<{ champ: string }>).map((r) => r.champ),
            ),
            createdAt: extraction["created_at"] as string,
          }
        : null,
      precisions,
      corrections,
      confirmations,
      prouves:
        (juge as Record<string, unknown>[])[0]?.["etat"] === "tranche" &&
        Array.isArray((juge as Record<string, unknown>[])[0]?.["fermes"])
          ? ((juge as Record<string, unknown>[])[0]!["fermes"] as string[])
          : [],
      /*
       * La retenue à la source (pilote, 22 novembre 2026 : MAP, « RAS 14,280, net à payer
       * 462,720 »). Le jugement la retient ; la fiche la montre avec le dû avant elle, et le
       * TTC imprimé devient le net à payer. Les montants viennent du moteur (R3), en décimales
       * de la devise de la pièce ; `null` sans retenue ou sans jugement qui ferme.
       *
       * `null` aussi quand les montants sont ceux de l'écriture du cabinet, comme dans la liste
       * (`listAvecLectureDesSocietes`) : son TTC est HT + TVA + droits, le dû AVANT retenue, et
       * la fiche l'aurait titré « Net à payer » à côté d'une retenue qui ne s'en déduit pas.
       */
      retenue: duCabinet
        ? null
        : retenueJugee(
            (juge as Record<string, unknown>[])[0],
            (exposant as Record<string, unknown>[])[0]?.["exposant"],
          ),
      // La TVA de chaque taux et leur total, prouvés par le jugement ; jamais pour le cabinet,
      // dont l'écriture dit sa propre TVA.
      tvaDuJugement: duCabinet
        ? null
        : tvaJugee(
            (juge as Record<string, unknown>[])[0],
            (exposant as Record<string, unknown>[])[0]?.["exposant"],
            ((payloadRendu as Record<string, unknown> | null)?.["lines"] ?? []) as Array<{
              vat_amount?: unknown;
              tax_code?: unknown;
            }>,
          ),
      // La base qu'un taux nul prouverait sans la saisie qui ne tient pas : un geste la prend.
      baseProposee:
        ((juge as Record<string, unknown>[])[0]?.["base_proposee"] as string | null | undefined) ??
        null,
      decimalesDeLaPiece: exposantDeLaPiece,
      deviseDuReglement: deviseDuReglement[0] ?? null,
      archive: archive[0]?.a ?? null,
      client: client[0]?.valeur ?? null,
      remiseLue: remise[0] ?? null,
      /*
       * Le TTC imprimé avant le timbre, en décimales de la devise de la pièce (la lecture
       * inscrit des unités mineures) ; `null` sans lui, ou quand le cabinet a écrit les montants.
       */
      ttcImprime:
        duCabinet || !ttcImprime[0] || exposantDeLaPiece === null
          ? null
          : {
              valeur: depuisUniteMineure(Number(ttcImprime[0].valeur), exposantDeLaPiece),
              prouvee: ttcImprime[0].prouvee,
            },
      /*
       * Les matricules fiscaux lus, émetteur et client (12 décembre 2026), avec le champ qui
       * les cite : les clés sont celles du contrat de lecture, une seule fois définies.
       */
      matricules: matriculesLus(payloadRendu),
      identifiantEtranger: await identifiantEtranger(
        db,
        payloadRendu,
        precisions[`references.${REFERENCE_DE_L_IDENTIFIANT_ETRANGER}`],
      ),
      suivi: suivi[0] ? versSuivi(suivi[0] as Record<string, unknown>) : null,
      circuit: circuit[0] ? versCircuit(circuit[0] as Record<string, unknown>) : null,
      montantsDuCabinet: duCabinet,
      ecritureIllisible: ecritureIllisible((montants as Record<string, unknown>[])[0]?.["m"]),
      lectureRefusee: ((refus as Record<string, unknown>[])[0]?.["lecture_refusee"] ?? null) as {
        motif: string;
        le: string;
      } | null,
      citations: [
        ...(cit as Record<string, unknown>[]).map((c) => ({
          field: c["field"] as string,
          page: Number(c["page"]),
          bbox: c["bbox"] ?? { x0: 0, y0: 0, x1: 0, y1: 0 },
          zone: (c["zone"] as string | null) ?? null,
        })),
        // Le client lu garde sa preuve : la toucher ouvre la pièce sur sa zone.
        ...(client[0]?.citation
          ? [{ field: "client", ...client[0].citation, zone: null as string | null }]
          : []),
      ],
      tokens: (tok as Record<string, unknown>[]).map(jetonDuPlan),
    };
  },

  /**
   * Tout ce que la lecture citée doit savoir avant d'appeler l'œil.
   *
   * Les requêtes sont celles de l'ancien flux, à la virgule près — même tri sur
   * le pack, même absence de filtre de validité sur les charges. Améliorer l'une
   * d'elles ici changerait ce que le modèle reçoit, donc ce qu'il rend : ce
   * n'est pas un portage, c'est une décision, et elle se prend ailleurs.
   */
  async contexteLecture(db: Requete, pieceId: string) {
    const { rows: pieces } = await db.query(
      `select id, tenant_id, storage_path, source, content_type,
              to_char(recue_le, 'YYYY-MM-DD') as recue_le,
              document_kind, document_kind_statut, type_declare, cote_declare,
              (select q.valeur from precisions_v q
                where q.piece_id = pieces_v.id and q.champ = 'sens'
                order by q.decided_at desc limit 1) as cote_dit,
              (select x.flags from capture.extractions x
                where x.piece_id = pieces_v.id
                order by x.created_at desc limit 1) as drapeaux
         from pieces_v where id = $1`,
      [pieceId],
    );
    const piece = (pieces as Record<string, unknown>[])[0];
    if (!piece) throw new Error("piece.introuvable");
    const choisie = await grilleChoisie(db, pieceId);

    // Le nom et le matricule du dossier : c'est ce qui permet de dire si la
    // pièce est émise PAR lui (vente) ou POUR lui (achat) — et, quand aucune
    // des deux parties n'est lui, de ne pas trancher.
    const { rows: orgs } = await db.query(
      `select name, legal_id, identifiant_unique, jurisdiction, currency from organizations_v where id = $1`,
      [piece["tenant_id"] as string],
    );
    const org = (orgs as Record<string, unknown>[])[0];
    // ============================== NI JURIDICTION NI DEVISE PAR DÉFAUT
    //
    // Un `?? "TN"` ici choisissait le pack tunisien pour un dossier dont la
    // juridiction manque, et l'échelle du millime avec lui. R4, corollaire :
    // un référentiel silencieusement faux produit un résultat plausible, et
    // c'est la pire forme d'erreur. Les deux colonnes sont NOT NULL en base :
    // si la ligne manque, c'est la pièce qui ne mène nulle part.
    if (!org) throw new Error("organisation.introuvable");
    const jurisdiction = org["jurisdiction"] as string;

    const { rows: packs } = await db.query(
      `select id from ref_packs_v
        where jurisdiction = $1 and effective_from <= current_date
        order by effective_from desc limit 1`,
      [jurisdiction],
    );
    const packId = (packs as Record<string, unknown>[])[0]?.["id"] as string | undefined;
    if (!packId) throw new Error("pack.absent");

    // Toutes les devises du référentiel : exposant, séparateur décimal,
    // marques imprimées. La relecture décide de celle de la PIÈCE
    // (`deviseDeLaPiece`), comme le jugement — et non plus de celle du
    // dossier seule (revue de la PR 144) : « 2.800 » se lit de deux façons à
    // trois décimales, « 100,000 » d'une seule quand la virgule est le
    // séparateur décimal de la devise, et « 100,00 € » n'est pas en dinars.
    const devises = await lireLesDevises(db);

    const [{ rows: taux }, { rows: charges }, { rows: tiers }] = await Promise.all([
      db.query(
        // Un code réservé à un côté dit un traitement : aucune pièce ne l'imprime.
        `select code, label, rate from ref_tva_rates_v where pack_version_id = $1 and sens = 'tous'`,
        [packId],
      ),
      db.query(`select code, label from ref_fiscal_charges_v where pack_version_id = $1`, [packId]),
      // Les tiers déjà connus du dossier. Sans eux, l'œil relit « DREAM OPTIC »
      // comme un inconnu à chaque facture, alors qu'il porte un code auxiliaire
      // et un compte. Les rapprocher reste le travail du filtre : on donne la
      // liste au modèle, il ne l'invente pas.
      db.query(
        `select code, raison_sociale, nature, identifiant_fiscal
           from tiers_v where tenant_id = $1 and actif order by nature, code`,
        [piece["tenant_id"] as string],
      ),
    ]);
    // Comment le pack écrit une date et un matricule, au jour de réception.
    const regles = await lireLesReglesDeLecture(db, packId, piece["recue_le"] as string);
    // Les mots des formes juridiques : ils ne disent pas qu'un tiers est sur la pièce.
    const formesJuridiques = [...(await motsDesFormesJuridiques(db, packId))];

    return {
      formesJuridiques,
      // Ce que cette lecture peut envoyer à un fournisseur extérieur (`envoi-externe.ts`).
      envoi: await capture.envoiDeLaLecture(db, piece["tenant_id"] as string),
      // Le lecteur Google, s'il est en marche : il tient la place de Qwen (`google-docai.ts`).
      google: await capture.lecteurGoogle(db),
      piece: {
        id: piece["id"] as string,
        tenantId: piece["tenant_id"] as string,
        storagePath: piece["storage_path"] as string,
        source: piece["source"] as string,
        contentType: (piece["content_type"] as string | null) ?? null,
        // Le jour de sa réception : les règles du sudoku s'y lisent quand la
        // pièce n'a pas de date lue (comme le jugement, `analyse.ts`).
        recueLe: piece["recue_le"] as string,
        // Le sens que la personne a CONFIRMÉ (à la capture, ou corrigé après la
        // lecture) : il place le dossier, et l'autre matricule est le tiers. Un sens
        // seulement lu (« a_confirmer ») n'est pas une déclaration.
        sens: sensConfirme(
          piece["document_kind"] as string | null,
          piece["document_kind_statut"] as string | null,
          piece["cote_dit"] as string | null,
        ),
        // Le sens du type déclaré à l'import : il ne sert que si le moteur, seul, ne prouve
        // pas le sens (23 décembre 2026).
        sensDeclare: sensDeclareALImport(
          piece["type_declare"] as string | null,
          piece["cote_declare"] as string | null,
        ),
        // Le type que la personne a déclaré : sans titre reconnu, il désigne la grille de la pièce
        // (`grilleDeLaPiece`). Le type CONFIRMÉ d'abord, sinon celui choisi à l'import (la chemise
        // Banque, Achats…), qui vaut même si le moteur échoue (24 décembre 2026, le dirigeant :
        // « upload à partir de la chemise banque, le type de doc est reconnu même si le moteur
        // échoue »). Un type seulement lu ou proposé n'est pas une déclaration.
        ...(() => {
          const declare =
            piece["document_kind_statut"] === "confirme" && piece["document_kind"]
              ? (piece["document_kind"] as string)
              : ((piece["type_declare"] as string | null) ?? null);
          return declare ? { typeDeclare: declare } : {};
        })(),
        // La grille que la personne a choisie AU CRAYON, parmi celles d'un même type
        // (`grilleChoisie`) : elle l'emporte sur le titre imprimé et sur le type déclaré.
        ...(choisie ? { grilleChoisie: choisie } : {}),
        // Une pièce lue à moitié le reste quand son type change (`relireSousLeTypeChoisi`).
        pagesNonLues: pagesNonLuesDe(piece["drapeaux"] as Array<{ code?: unknown }> | null),
      },
      jurisdiction,
      currency: org["currency"] as string,
      devises,
      regles,
      dossier: {
        raisonSociale: (org["name"] as string) ?? "",
        // Le matricule, ou à défaut l'identifiant RNE dont la lettre tient (`identiteDuDossier`).
        identifiantFiscal: identiteDuDossier(
          org["legal_id"] as string | null,
          org["identifiant_unique"] as string | null,
          regles.matricule,
        ),
      },
      packId,
      // `rate` et les montants restent des NOMBRES ici, comme les rendait
      // PostgREST. Le web les remet en chaîne exactement comme avant : une
      // décimale de plus dans l'invite changerait la lecture.
      taxCodes: (taux as Record<string, unknown>[]).map((t) => ({
        code: t["code"] as string,
        label: (t["label"] as string) ?? (t["code"] as string),
        rate: Number(t["rate"]),
      })),
      chargeCodes: (charges as Record<string, unknown>[]).map((c) => ({
        code: c["code"] as string,
        label: (c["label"] as string) ?? (c["code"] as string),
      })),
      tiers: (tiers as Record<string, unknown>[]).map((x) => ({
        code: x["code"] as string,
        raisonSociale: x["raison_sociale"] as string,
        nature: x["nature"] as string,
        identifiantFiscal: (x["identifiant_fiscal"] as string | null) ?? null,
      })),
    };
  },

  /**
   * La grille d'un type de document et les paramètres du pack, pour le sudoku,
   * AU JOUR de la pièce ; et son mode (`lecture.sudoku` : observe ou désigne),
   * résolu pour le dossier comme tout réglage (le dossier, son cabinet, le
   * pack). Tout vient de la base : rien n'est écrit dans le code (R4).
   *
   * Le MODE se résout au jour de la LECTURE, pas à celui de la pièce : c'est un
   * choix de fonctionnement du cabinet, pas une règle fiscale datée. Résolu à la
   * date de la pièce, une facture antérieure au défaut du pack n'avait aucun
   * mode, et le sudoku se taisait (relevé le 1er novembre 2026).
   */
  async contexteSudoku(
    db: Requete,
    dossierId: string,
    packId: string,
    grilleCode: string,
    deviseCode: string,
    jour: string,
  ): Promise<ContexteDuSudokuBranche> {
    // Le mode se lit au jour DU DOSSIER, dans son fuseau : au jour UTC du serveur, un
    // réglage arrêté le jour même ne valait pas entre minuit local et minuit UTC
    // (5 novembre 2026, `20261205092400`).
    const { rows } = await db.query<{ j: string }>(
      `select to_char(public.jour_du_dossier($1), 'YYYY-MM-DD') as j`,
      [dossierId],
    );
    const [contexte, reglages] = await Promise.all([
      lireLeContexteDuSudoku(db, packId, grilleCode, deviseCode, jour),
      lireLesReglagesComptables(db, dossierId, packId, rows[0]!.j),
    ]);
    // Les cases du matricule imprimées en tableau, comme pour une carte lue depuis la fiche.
    const cases = await lireLesCasesDuMatricule(
      db,
      packId,
      grilleCode,
      jour,
      contexte.regles.codeDuMatricule,
    );
    return {
      ...contexte,
      ...(cases ? { cases } : {}),
      mode: modeDuSudoku(reglages),
      relectureDesCellules: relectureDesCellules(reglages),
      zonesParIa: zonesParIa(reglages),
    };
  },

  /**
   * La grille d'un document lu HORS DOSSIER — la carte d'identification fiscale, que l'écran de
   * la fiche lit avant même qu'un dossier n'existe — et la devise du pack de la juridiction, au
   * jour de la lecture (le jour de la base). Ni réglage ni mode : aucun dossier ne les porte, et
   * rien ne s'inscrit. Une juridiction sans pack lève (R4 : aucun repli implicite).
   */
  async contexteHorsDossier(
    db: Requete,
    jurisdiction: string,
    grilleCode: string,
  ): Promise<{ contexte: ContexteDuSudoku; devise: DeviseLue; cases?: CasesDuMatricule }> {
    const { rows } = await db.query<{ id: string; jour: string; currency: string }>(
      `select id, currency, to_char(current_date, 'YYYY-MM-DD') as jour
         from ref.jurisdiction_packs
        where jurisdiction = $1 and effective_from <= current_date
        order by effective_from desc limit 1`,
      [jurisdiction],
    );
    const pack = rows[0];
    if (!pack) throw new Error("pack.absent");
    const devise = (await lireLesDevises(db)).find((d) => d.code === pack.currency);
    if (!devise) throw new Error(`devise du pack inconnue du référentiel : ${pack.currency}`);
    const contexte = await lireLeContexteDuSudoku(db, pack.id, grilleCode, devise.code, pack.jour);
    // Les cases du matricule imprimées en tableau (la carte de la DGI) : relues une à une quand
    // le matricule ne se lit pas avec la page (`cases-de-la-carte.ts`).
    const cases = await lireLesCasesDuMatricule(
      db,
      pack.id,
      grilleCode,
      pack.jour,
      contexte.regles.codeDuMatricule,
    );
    return { contexte, devise, ...(cases ? { cases } : {}) };
  },

  /**
   * Ce que le sudoku a lu, champ par champ, prouvé ou non. Une lecture ne se
   * réécrit pas (R7) : chaque passage ajoute ses lignes sous un même
   * `lecture_id`, et l'inscription la plus récente fait foi, en entier.
   */
  async inscrireChampsLus(db: Requete, input: ChampsLusAInscrire): Promise<{ inscrits: number }> {
    // Par la porte (`capture_champs_lus_inscrire`) : seules les portes écrivent.
    const { rows } = await db.query<{ n: number }>(
      `select public.capture_champs_lus_inscrire($1, $2, $3::date, $4, $5, $6::jsonb) as n`,
      [
        input.pieceId,
        input.packId,
        input.jour,
        input.grille,
        input.issue,
        JSON.stringify(input.champs),
      ],
    );
    return { inscrits: rows[0]?.n ?? 0 };
  },

  /**
   * Ce que le lecteur prouvé a lu sur la pièce, pour qu'on le VOIE avant de
   * l'allumer : la dernière inscription (un seul `lecture_id`), son issue et
   * ses champs. Rien n'est écrit ; la lecture passe sous l'identité de
   * l'appelant, et la politique de `capture.champs_lus` (celle de la pièce)
   * décide de ce qu'il voit — un inconnu ne relit rien.
   *
   * Le rôle et la famille d'experts ne sont pas dans la ligne : ils se lisent
   * par le champ de la grille et son concept (R12). Leurs libellés, et celui
   * de l'avertissement, viennent de `ref.labels` dans la langue demandée, le
   * français à défaut, le code en dernier. Le libellé du champ est celui de la
   * grille : aucun espace de noms ne le traduit encore.
   */
  async lectureObservee(
    db: Requete,
    pieceId: string,
    locale: string,
  ): Promise<LectureObservee | null> {
    const { rows } = await db.query<{
      lecture_id: string;
      issue: LectureObservee["issue"];
      le: Date | string;
      grille_code: string | null;
      grille_nom: string | null;
      champ_code: string | null;
      champ_libelle: string | null;
      role: string | null;
      role_libelle: string | null;
      expert: string | null;
      expert_libelle: string | null;
      statut: ChampObserve["statut"] | null;
      valeur: string | null;
      rang: number | null;
      instance: string | null;
      citations: unknown;
      avertissement: string | null;
      avertissement_libelle: string | null;
      valeur_libelle: string | null;
    }>(
      `with derniere as (
         select l.lecture_id
           from capture.champs_lus l
          where l.piece_id = $1
          order by l.created_at desc, l.lecture_id
          limit 1)
       select l.lecture_id, l.issue, l.created_at as le,
              l.grille_code, g.nom as grille_nom,
              l.champ_code, gc.libelle as champ_libelle,
              gc.role, coalesce(rd.value, rf.value, gc.role) as role_libelle,
              c.expert, coalesce(ed.value, ef.value, c.expert) as expert_libelle,
              l.statut, l.valeur, l.rang, l.instance, l.citations,
              l.avertissement,
              coalesce(ad.value, af.value, l.avertissement) as avertissement_libelle,
              coalesce(vd.value, vf.value) as valeur_libelle
         from capture.champs_lus l
         join derniere d on d.lecture_id = l.lecture_id
         left join ref.grilles g on g.id = l.grille_id
         left join ref.grille_champs gc on gc.id = l.grille_champ_id
         left join ref.concepts c on c.id = gc.concept_id
         left join ref_labels_v rd on rd.ns = 'concept_role' and rd.key = gc.role and rd.locale = $2
         left join ref_labels_v rf on rf.ns = 'concept_role' and rf.key = gc.role and rf.locale = 'fr'
         left join ref_labels_v ed on ed.ns = 'concept_expert' and ed.key = c.expert and ed.locale = $2
         left join ref_labels_v ef on ef.ns = 'concept_expert' and ef.key = c.expert and ef.locale = 'fr'
         left join ref_labels_v ad
           on ad.ns = 'avertissement_lecture' and ad.key = l.avertissement and ad.locale = $2
         left join ref_labels_v af
           on af.ns = 'avertissement_lecture' and af.key = l.avertissement and af.locale = 'fr'
         -- Une valeur codée (le sens, la nature d'une opération) se dit par le libellé de son
         -- code dans le domaine de sa notion : l'espace de noms des libellés EST le domaine.
         left join ref_labels_v vd on vd.ns = c.domaine and vd.key = l.valeur and vd.locale = $2
         left join ref_labels_v vf on vf.ns = c.domaine and vf.key = l.valeur and vf.locale = 'fr'
        where l.piece_id = $1
        order by l.rang nulls first, gc.parcelle, gc.code, l.instance nulls first`,
      [pieceId, locale],
    );
    const tete = rows[0];
    if (!tete) return null;
    const code = (c: string | null, libelle: string | null) =>
      c === null ? null : { code: c, libelle: libelle ?? c };
    return {
      lectureId: tete.lecture_id,
      issue: tete.issue,
      grille: code(tete.grille_code, tete.grille_nom),
      le: new Date(tete.le).toISOString(),
      // La ligne de tentative (champ nul) ne porte que l'issue : elle n'est pas un champ.
      champs: rows
        .filter((r) => r.champ_code !== null && r.statut !== null)
        .map((r) => ({
          code: r.champ_code!,
          libelle: r.champ_libelle ?? r.champ_code!,
          role: code(r.role, r.role_libelle),
          expert: code(r.expert, r.expert_libelle),
          statut: r.statut!,
          valeur: r.valeur,
          valeurLibelle: r.valeur_libelle,
          rang: r.rang,
          instance: r.instance,
          citations: Array.isArray(r.citations) ? r.citations : [],
          avertissement: code(r.avertissement, r.avertissement_libelle),
        })),
    };
  },

  /**
   * Ce que la dernière lecture d'une pièce TYPÉE (relevé, procès-verbal) a trouvé, regroupé pour être
   * relu à « Vérifier la lecture » : les soldes et les lignes d'un relevé, le quorum, l'affectation, les
   * résolutions et leurs voix d'un procès-verbal, et ce qui se ferme (OCR-26, OCR-27).
   *
   * Les rôles de la vue (quel champ de la grille est « solde initial », « votes pour »…) sont ceux de
   * `ref.grille_vue` pour la juridiction du dossier (R4) ; le regroupement et la fermeture sont ceux du
   * Socle (`construireLaVue`, pur). Les montants sont rendus à la précision de la devise du dossier.
   * Rien n'est écrit ; la lecture passe sous l'identité de l'appelant : qui ne peut pas lire la pièce
   * n'en voit rien. `null` : aucune lecture typée (une facture, une pièce non lue).
   */
  async vueDeLaLecture(
    db: Requete,
    pieceId: string,
    locale = "fr",
    options: { readonly revue?: boolean } = {},
  ): Promise<VueDeLaLecture | null> {
    const { rows: lus } = await db.query<{
      grille_id: string | null;
      grille_code: string;
      champ_code: string;
      rang: number | null;
      valeur: string | null;
      statut: ChampLuPourLaVue["statut"];
      citation: CitationDeLaVue | null;
      libelle: string | null;
    }>(
      /*
       * La zone de chaque valeur : l'union des jetons qu'elle cite, dans le plan de la dernière
       * lecture, sur une seule page (une valeur à cheval sur deux pages ne se montre pas en zone).
       */
      `with derniere as (
         select l.lecture_id
           from capture.champs_lus l
          where l.piece_id = $1
          order by l.created_at desc, l.lecture_id
          limit 1),
       plan as (
         select x.id from capture.extractions x
          where x.piece_id = $1
          order by x.created_at desc
          limit 1)
       select l.grille_id, l.grille_code, l.champ_code, l.rang, l.valeur, l.statut,
              (select jsonb_build_object(
                        'page', min(t.page),
                        'bbox', jsonb_build_object('x0', min(t.x0)::float8, 'y0', min(t.y0)::float8,
                                                   'x1', max(t.x1)::float8, 'y1', max(t.y1)::float8))
                 from jsonb_to_recordset(coalesce(l.citations, '[]'::jsonb)) as c(page int, ordinal int)
                 join capture.token_plan t
                   on t.piece_id = l.piece_id and t.page = c.page and t.ordinal = c.ordinal
                  and t.extraction_id is not distinct from (select id from plan)
               having count(*) > 0 and count(distinct t.page) = 1) as citation,
              -- Une valeur codée (le sens d'un solde) se dit par le libellé de son code dans
              -- le domaine de sa notion, comme à « Ce que le lecteur a lu ».
              coalesce(vd.value, vf.value) as libelle
         from capture.champs_lus l
         join derniere d on d.lecture_id = l.lecture_id
         left join ref.grille_champs gc on gc.id = l.grille_champ_id
         left join ref.concepts c on c.id = gc.concept_id
         left join ref_labels_v vd on vd.ns = c.domaine and vd.key = l.valeur and vd.locale = $2
         left join ref_labels_v vf on vf.ns = c.domaine and vf.key = l.valeur and vf.locale = 'fr'
        where l.piece_id = $1 and l.champ_code is not null and l.statut is not null`,
      [pieceId, locale],
    );
    const choisie = await grilleChoisie(db, pieceId);
    /*
     * La revue de la comptabilité voit aussi les rubriques d'une pièce typée où rien n'a été lu
     * (« À compléter », maquette des chemises du 24 décembre 2026) : la grille du type choisi, ou
     * celle du type de la pièce. La société garde l'écran de la pièce non lue.
     */
    const grille =
      lus[0]?.grille_code ??
      (options.revue === true
        ? (choisie ?? (await grilleDuTypeSansLecture(db, pieceId)) ?? undefined)
        : undefined);
    // Le type précis choisi au crayon l'emporte sur la grille lue : la personne a corrigé.
    if (choisie && choisie !== grille) {
      const vue = await vueDeLEcranSeul(db, pieceId, choisie);
      if (vue) return vue;
    }
    if (await typeChoisiSansEcran(db, pieceId)) return null;
    if (!grille) return vueSansChampLu(db, pieceId);
    const { rows: roles } = await db.query<RoleEnBase>(
      `select v.section, v.groupe, v.role, v.champ_code, v.sens_champ_code, v.ordre, gc.type,
              v.masque, c.domaine, o.currency as devise, jp.id as pack, v.montre_si_lu,
              v.grandeurs
         from pieces_v pv
         join organizations_v o on o.id = pv.tenant_id
         join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
         join ref.grille_vue v on v.pack_version_id = jp.id and v.grille_code = $2
         left join ref.grilles g on g.pack_version_id = v.pack_version_id and g.code = v.grille_code
         left join ref.grille_champs gc on gc.grille_id = g.id and gc.code = v.champ_code
         left join ref.concepts c on c.id = gc.concept_id
        where pv.id = $1
          and v.valid_from <= current_date and (v.valid_to is null or v.valid_to >= current_date)
          -- Un rôle de la seule revue de la comptabilité (le titulaire du compte) ne se montre
          -- pas à la société.
          and (not v.revue_seule or $3)
        order by v.ordre`,
      [pieceId, grille, options.revue === true],
    );
    /*
     * Une vue qui ne nomme pas la pièce (un virement n'y a que son montant), ou aucune vue (un bail,
     * des statuts) : la revue de la comptabilité lit aussi les champs que le référentiel rend
     * obligatoires, et ceux que le lecteur a trouvés. La société garde son écran.
     */
    if (options.revue === true && !roles.some((r) => r.groupe === "titre")) {
      const vus = new Set(roles.map((r) => r.champ_code));
      roles.push(
        ...(await rolesDeLaGrille(db, pieceId, grille)).filter((r) => !vus.has(r.champ_code)),
      );
    }
    // Aucune ligne de vue : l'écran de la grille, s'il en a un, sans aucune valeur affichée.
    if (roles.length === 0) return vueDeLEcranSeul(db, pieceId, grille);
    const { rows: devises } = await db.query<{ exposant: number }>(
      `select exposant from ref.devises where code = $1`,
      [roles[0]!.devise],
    );
    const decimales = devises[0] ? Number(devises[0].exposant) : undefined;
    /*
     * L'écran de la famille (`ref.grille_ecran`) : ce qui fait l'information clé, le contrôle
     * montré dessous, les onglets. Sans ligne, la pièce garde l'écran commun.
     */
    const { rows: ecrans } = await db.query<{
      famille: string;
      groupe_cle: string | null;
      controle: EcranDeLaFamille["controle"];
      onglets: string[];
      echeance_posee: boolean;
    }>(ECRAN_DE_LA_GRILLE, [roles[0]!.pack, grille]);
    const ecran = versEcranDeLaFamille(ecrans[0]);
    // Une devise absente du référentiel ne se devine pas (R4) : les montants restent en unités mineures.
    const montant = (mineure: string) =>
      decimales === undefined ? mineure : depuisUniteMineure(Number(mineure), decimales);
    /*
     * Une rubrique que toutes les pièces de la grille n'impriment pas (`montre_si_lu` : la forme
     * juridique d'une carte de la DGI) ne se montre que lue : son absence n'est pas un échec.
     */
    /*
     * Ce que la personne a corrigé au crayon, posé sur la lecture ; un relevé corrigé, rejugé par
     * le Socle (`lectureCorrigee`). Une case corrigée n'a plus de zone sur la pièce.
     */
    const grilleId =
      lus.find((l) => l.grille_id !== null)?.grille_id ??
      (
        await db.query<{ id: string }>(
          `select g.id from ref.grilles g
            where g.pack_version_id = $1 and g.code = $2
              and g.valid_from <= current_date and (g.valid_to is null or g.valid_to >= current_date)
            order by g.valid_from desc limit 1`,
          [roles[0]!.pack, grille],
        )
      ).rows[0]?.id ??
      null;
    const { champs: corriges } = lectureCorrigee(
      lus.map((l) => ({
        champ: l.champ_code,
        rang: l.rang === null ? null : Number(l.rang),
        valeur: l.valeur,
        statut: l.statut as string | null,
        citation: l.citation,
        libelle: l.libelle,
      })),
      await correctionsDeLaPiece(db, pieceId),
      grilleId ? await structureDuReleve(db, grilleId) : null,
      (c) => ({ ...c, statut: "conforme", citation: null, libelle: null }),
    );
    const champsLus = new Set(corriges.filter((l) => l.valeur !== null).map((l) => l.champ));
    return construireLaVue(
      grille,
      roles
        .filter((r) => !r.montre_si_lu || champsLus.has(r.champ_code))
        .map((r) => ({
          section: r.section,
          groupe: r.groupe,
          role: r.role,
          champ: r.champ_code,
          sensChamp: r.sens_champ_code,
          ordre: Number(r.ordre),
          type: r.type ?? "texte",
          masque: r.masque === null ? null : Number(r.masque),
          domaine: r.domaine,
          libelle: r.libelle ?? null,
          grandeurs: r.grandeurs ?? null,
        })),
      corriges.map((l) => ({
        ...l,
        statut: l.statut as ChampLuPourLaVue["statut"],
        citation: l.corrige ? null : l.citation,
      })),
      { montant },
      ecran,
      roles.some((r) => r.grandeurs)
        ? (
            await db.query<{ motif: string; grandeur: string; avecUnFraisDuJour: boolean }>(
              `select motif, grandeur, avec_un_frais_du_jour as "avecUnFraisDuJour"
                 from ref.libelles_de_frais_bancaires order by rang`,
            )
          ).rows
        : [],
    );
  },

  /**
   * Persiste le résultat de la lecture, et les articles cités qui en découlent.
   *
   * Les deux RPC sont ici dans UNE transaction, là où l'ancien flux les appelait
   * l'une après l'autre par le réseau. Une lecture persistée sans ses articles
   * n'existe plus.
   */
  /**
   * Ce que la personne précise quand la lecture ne pouvait pas conclure.
   * Une entrée nouvelle, jamais une modification : la fonction SQL contraint
   * le champ, la valeur et l'état de la pièce.
   */
  async preciser(
    db: Requete,
    pieceId: string,
    champ: string,
    valeur: string,
  ): Promise<{ id: string | null; champ: string; valeur: string }> {
    // `id` est nul quand la personne redit le nom déjà retenu : rien ne s'écrit.
    const { rows } = await db.query(`select public.capture_precision_persist($1, $2, $3) as p`, [
      pieceId,
      champ,
      valeur,
    ]);
    const p = (rows as Array<{ p: { id: string | null; champ: string; valeur: string } }>)[0]?.p;
    if (!p) throw new Error("precision.non_enregistree");
    return { id: p.id, champ: p.champ, valeur: p.valeur };
  },

  /**
   * Corriger la lecture d'une pièce TYPÉE au crayon : l'en-tête et les lignes d'un relevé, les
   * champs d'un procès-verbal (24 décembre 2026, maquette validée par le dirigeant).
   *
   * Chaque correction nomme un champ de la grille de la pièce et, pour une ligne, son rang ; une
   * valeur nulle vide la case. Un montant s'écrit en décimal et part en unités mineures de la
   * devise du dossier, sans rien arrondir. Redire la valeur lue vaut « C'est juste ». La porte
   * (`capture_lecture_corriger`) inscrit des précisions et borne la saisie ; elle passe sous
   * l'identité de l'appelant, membre de la société ou du cabinet ; elle refuse un relevé dont les
   * lignes sont déjà importées, sous le verrou de l'import.
   */
  async corrigerLaLecture(
    db: Requete,
    pieceId: string,
    corrections: readonly {
      readonly champ: string;
      readonly rang: number | null;
      readonly valeur: string | null;
    }[],
  ): Promise<{ corrigees: number }> {
    if (!Array.isArray(corrections) || corrections.length === 0)
      throw refusMetier("refus.saisie.incomplete");
    const { rows: lues } = await db.query<{ grille_code: string }>(
      `select l.grille_code from capture.champs_lus l
        where l.piece_id = $1 and l.grille_code is not null
        order by l.created_at desc, l.lecture_id limit 1`,
      [pieceId],
    );
    const grille =
      (await grilleChoisie(db, pieceId)) ??
      lues[0]?.grille_code ??
      (await grilleDuTypeSansLecture(db, pieceId));
    if (!grille) throw refusMetier("refus.precision.grille_non_proposee");
    const { rows: champs } = await db.query<{ code: string; type: string; devise: string }>(
      `select f.code, f.type, o.currency as devise
         from pieces_v pv
         join organizations_v o on o.id = pv.tenant_id
         join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
         join ref.grilles g on g.pack_version_id = jp.id and g.code = $2
         join ref.grille_champs f on f.grille_id = g.id
        where pv.id = $1`,
      [pieceId, grille],
    );
    const typeDe = new Map(champs.map((c) => [c.code, c.type]));
    const exposant = champs[0] ? await exposantDeLaDevise(db, champs[0].devise) : null;
    const versLaBase = (champ: string, valeur: string | null): string | null => {
      if (valeur === null || valeur.trim() === "" || typeDe.get(champ) !== "montant") return valeur;
      if (exposant === null) throw refusMetier("refus.precision.devise_inconnue");
      try {
        return enUnitesExactes(valeur.replace(/[\s\u00a0\u202f]/gu, ""), exposant).toString();
      } catch {
        throw refusMetier("refus.precision.montant_illisible");
      }
    };
    const { rows } = await db.query<{ n: number }>(
      `select public.capture_lecture_corriger($1, $2, $3::jsonb) as n`,
      [
        pieceId,
        grille,
        JSON.stringify(
          corrections.map((c) => ({
            champ: c.champ,
            rang: c.rang,
            valeur: versLaBase(c.champ, c.valeur) ?? "",
          })),
        ),
      ],
    );
    return { corrigees: Number(rows[0]?.n ?? 0) };
  },

  /**
   * Corriger une composante de la facture lue — le crayon (10 novembre 2026).
   *
   * Trois temps, dans l'ordre : la précision s'inscrit (R7, la porte borne la
   * saisie), la pièce est rejugée, et le jugement REVIENT. Le message que la
   * personne lit — « la facture tombe juste » ou « pas encore » — est tiré de
   * ce jugement : la saisie est une hypothèse (R3), le moteur déterministe
   * tranche, l'écran répète.
   */
  async corrigerLeChamp(db: Requete, pieceId: string, champ: string, valeur: string) {
    const p = await capture.preciser(db, pieceId, champ, valeur);
    const j = await analyserPiece(db, pieceId);
    const n = j.normalisation;
    const exposant = n.devise ? await exposantDeLaDevise(db, n.devise) : null;
    const enDecimales = (v: number | null) =>
      v === null || exposant === null ? null : depuisUniteMineure(v, exposant);
    const bases = n.montants.bases.map((b) => b.ht);
    const montants =
      exposant === null || n.etat !== "tranche"
        ? null
        : {
            baseHt: bases.some((b) => b === null)
              ? null
              : enDecimales(bases.reduce<number>((a, b) => a + (b ?? 0), 0)),
            tva: enDecimales(n.montants.tva),
            droits: n.montants.autres.map(enDecimales),
            ttc: enDecimales(n.montants.ttc),
            // Le montant que le moteur retient, jamais une retenue nulle.
            ...(n.montants.retenue ? { retenue: enDecimales(n.montants.retenue) } : {}),
          };
    /*
     * Les lignes tiennent-elles ? Le jugement des montants tient le pied ; une
     * ligne qui ne vaut pas quantité × prix, ou des lignes qui ne font pas la
     * base, ne laissent pas dire « la facture tombe juste » (R3 : le moteur, pas
     * l'écran). La tolérance et les décimales sont celles du référentiel.
     */
    let lignesEnDefaut: string[] = [];
    if (/^articles\[/.test(p.champ) && exposant !== null) {
      const { rows: lues } = await db.query<{ payload: Record<string, unknown> }>(
        `select payload from capture.extractions where piece_id = $1
          order by created_at desc limit 1`,
        [pieceId],
      );
      const { rows: dites } = await db.query<{ champ: string; valeur: string }>(
        `select distinct on (champ) champ, valeur from capture.precisions
          where piece_id = $1 and app.est_un_champ_de_lecture(champ)
          order by champ, decided_at desc`,
        [pieceId],
      );
      const { rows: packs } = await db.query<{ pack_version_id: string }>(
        `select pack_version_id from capture.analyses where id = $1`,
        [j.id],
      );
      const { jour } = await jourDeLaPiece(db, pieceId);
      const parametres = await lireParametres(db, packs[0]!.pack_version_id, jour);
      const retenu = appliquerLesPrecisions(
        (lues[0]?.payload ?? {}) as Parameters<typeof appliquerLesPrecisions>[0],
        () => null,
        dites,
        { decimales: exposant, separateur: "," },
      ).payload;
      lignesEnDefaut = lignesQuiNeTiennentPas(
        retenu.articles ?? [],
        retenu.totals?.base_ht,
        exposant,
        parametres["lecture.tolerance_arrondi_mineure"],
      );
    }
    const ferme = n.etat === "tranche" && lignesEnDefaut.length === 0;
    const { rows: champsDonnes } = await db.query<{ champ: string }>(
      `select distinct champ from capture.precisions where piece_id = $1`,
      [pieceId],
    );
    const donnes = new Set(champsDonnes.map((d) => d.champ));
    return {
      id: p.id,
      champ: p.champ,
      valeur: p.valeur,
      jugement: {
        ferme,
        etat: n.etat,
        devise: n.devise,
        montants,
        // Le moteur dit que ça ne ferme pas ; il ne dit pas lequel des
        // montants est faux. On désigne ce qui reste lu par la machine : une
        // valeur qu'une personne a donnée l'emporte, on ne la lui redemande pas.
        aVerifier: ferme
          ? []
          : [
              ...new Set([
                // Le pied lui-même ne ferme pas : une ligne corrigée n'en est pas la
                // cause, et le moteur ne dit pas lequel des montants du pied est faux.
                ...(n.etat !== "tranche" && /^articles\[/.test(p.champ)
                  ? ["totals.base_ht", "totals.vat", "totals.ttc"]
                  : []),
                ...(n.totalNonLu ? ["totals.ttc"] : []),
                ...lignesEnDefaut,
              ]),
            ].filter((c) => !donnes.has(c)),
      },
    };
  },

  /**
   * Les codes de TVA qu'une ligne peut porter, au référentiel à la date de la
   * pièce : la date lue, à défaut celle que la personne a donnée, à défaut la
   * réception (même règle que le jugement). Le pack, puis ses libellés
   * traduits ; aucun taux n'est écrit ici (R4).
   */
  async codesDeTva(db: Requete, pieceId: string, locale: string) {
    const piece = await jourDeLaPiece(db, pieceId);
    const { rows } = await db.query<{ code: string; label: string; taux: string }>(
      `select distinct on (t.code) t.code, t.rate::text as taux,
              coalesce(demandee.value, francais.value, t.label) as label
         from ref.tva_rates t
         left join ref_labels_v demandee
           on demandee.ns = 'tva_rate' and demandee.key = t.code and demandee.locale = $3
         left join ref_labels_v francais
           on francais.ns = 'tva_rate' and francais.key = t.code and francais.locale = 'fr'
        where t.pack_version_id = (select j.id from ref.jurisdiction_packs j
                                    where j.jurisdiction = $1 and j.effective_from <= $2::date
                                    order by j.effective_from desc limit 1)
          and t.sens = 'tous'
          and t.valid_from <= $2::date and (t.valid_to is null or t.valid_to >= $2::date)
        order by t.code, t.valid_from desc`,
      [piece.jurisdiction, piece.jour, locale],
    );
    return rows;
  },

  /**
   * Les retenues à la source qu'une personne peut CHOISIR pour une pièce dont la lecture n'a
   * pas lu la retenue (décision du dirigeant, 2 décembre 2026) : celles du référentiel en
   * vigueur à la DATE de la pièce, dans son sens (la TVA retenue par un payeur public ne joue
   * qu'à la vente), avec leur libellé traduit, leur famille, leur base et leur seuil. Aucun
   * taux ni libellé n'est écrit ici (R4) ; le libellé se dit dans la langue demandée, à défaut
   * en français.
   */
  async retenuesAChoisir(db: Requete, pieceId: string, locale: string) {
    const piece = await jourDeLaPiece(db, pieceId);
    // Le sens de la pièce : celui que la personne a dit, à défaut celui de la lecture.
    const { rows: sens } = await db.query<{ sens: string | null }>(
      `select coalesce(
                (select q.valeur from capture.precisions q
                  where q.piece_id = p.id and q.champ = 'sens'
                  order by q.decided_at desc limit 1),
                (select x.payload ->> 'document_kind' from capture.extractions x
                  where x.piece_id = p.id order by x.created_at desc limit 1),
                p.document_kind) as sens
         from capture.pieces p where p.id = $1`,
      [pieceId],
    );
    const court =
      sens[0]?.sens === "facture_achat"
        ? "achat"
        : sens[0]?.sens === "facture_vente"
          ? "vente"
          : null;
    const { rows } = await db.query<{
      code: string;
      taux: string;
      libelle: string;
      seuil: string | null;
      base: "ttc" | "tva";
      famille: "ir" | "tva";
      sens: "tous" | "achat" | "vente";
    }>(
      `select r.code, r.taux::text as taux,
              coalesce(demandee.value, francais.value, r.libelle) as libelle,
              r.seuil::text as seuil, r.base, r.famille, r.sens
         from ref.retenues_au_reglement($1, $2::date) r
         left join ref_labels_v demandee
           on demandee.ns = 'retenue_au_reglement' and demandee.key = r.code
          and demandee.locale = $3
         left join ref_labels_v francais
           on francais.ns = 'retenue_au_reglement' and francais.key = r.code
          and francais.locale = 'fr'
        where $4::text is null or r.sens in ('tous', $4)
        order by r.rang, r.code`,
      [piece.jurisdiction, piece.jour, locale, court],
    );
    return rows;
  },

  /**
   * Corriger la retenue à la source en CHOISISSANT un taux du référentiel (ou « aucune
   * retenue », `code = null`) : la personne ne saisit jamais un montant.
   *
   * Le montant est CALCULÉ ici (`montantDeLaRetenueChoisie`, Socle) sur la base et la TVA que
   * la pièce imprime, avec le taux et le seuil du référentiel à la date de la pièce ; il
   * s'inscrit comme une précision de `totals.withholding` (R7), puis le moteur rejuge le net et
   * le jugement revient, exactement comme pour tout champ du crayon. La saisie est une
   * hypothèse (R3) : le moteur déterministe juge, le cabinet valide. Un code inconnu à la date de la
   * pièce, un seuil non atteint ou une base illisible sont refusés, jamais devinés.
   */
  async corrigerLaRetenue(db: Requete, pieceId: string, code: string | null) {
    const CHAMP = "totals.withholding";
    // « Aucune retenue » : une décision, inscrite comme un montant nul.
    if (code === null) return capture.corrigerLeChamp(db, pieceId, CHAMP, "0");
    const refus = (cle: string, valeurs: Record<string, string> = {}) =>
      Object.assign(new Error(refusAvecValeurs(cle, valeurs)), { code: "22023" });
    const choix = (await capture.retenuesAChoisir(db, pieceId, "fr")).find((c) => c.code === code);
    if (!choix) throw refus("refus.retenue.taux_inconnu");
    const j = await jugerLaPiece(db, pieceId);
    const devise = (await lireLesDevises(db)).find((d) => d.code === j.normalisation.devise);
    if (!devise) throw refus("refus.retenue.base_inconnue");
    const calcul = montantDeLaRetenueChoisie(baseDeLaRetenue(j.normalisation, devise), choix);
    if (calcul.cas === "base_inconnue") throw refus("refus.retenue.base_inconnue");
    if (calcul.cas === "sous_le_seuil")
      throw refus("refus.retenue.sous_le_seuil", { seuil: calcul.seuil });
    return capture.corrigerLeChamp(db, pieceId, CHAMP, calcul.montant);
  },

  /**
   * Juger une pièce lue : normalisation des montants, contrôles motivés,
   * verdict — posés dans `capture.analyses`. Voir `scan/analyse.ts`.
   */
  async analyser(db: Requete, pieceId: string) {
    return analyserPiece(db, pieceId);
  },

  /**
   * Relire la dernière lecture avec les règles de sa grille : ce qu'elles disent s'inscrit et se voit à
   * la tour, sans changer l'état de la pièce. Voir `regles-de-grille/controler.ts`.
   */
  async controlerLesRegles(db: Requete, pieceId: string) {
    return controlerLesRegles(db, pieceId);
  },

  /** Rend la ligne inscrite (`capture.extractions`) : le journal la référence, sans la recopier. */
  async persisterLecture(
    db: Requete,
    input: LectureAPersister,
  ): Promise<{ extractionId: string | null }> {
    const { rows } = await db.query<{ r: { extraction_id?: string } | null }>(
      `select public.capture_read_persist($1, $2::jsonb, $3, $4::jsonb, $5::jsonb, $6::jsonb,
                                          $7, $8::jsonb) as r`,
      [input.pieceId, ...argumentsDeLecture(input)],
    );

    await projeterLesArticles(db, input);
    if (input.champsLus) await capture.inscrireChampsLus(db, input.champsLus);
    return { extractionId: rows[0]?.r?.extraction_id ?? null };
  },

  /**
   * La relecture de nuit est-elle ACTIVE pour le dossier de cette pièce ? La
   * base le dit (`app.relecture_de_nuit` : le réglage du dossier, de son
   * cabinet, puis le défaut du pack) ; ce dépôt ne lit aucune valeur.
   */
  async relectureDeNuit(db: Requete, pieceId: string): Promise<boolean> {
    const { rows } = await db.query<{ active: boolean }>(
      `select app.relecture_de_nuit(tenant_id) is not null as active from pieces_v where id = $1`,
      [pieceId],
    );
    if (!rows[0]) throw new Error("refus.introuvable.piece");
    return rows[0].active;
  },

  /**
   * Inscrire la relecture de la lecture qui fait foi. L'heure (« pas avant »)
   * est celle de la base : la lecture + le délai du dossier.
   */
  async inscrireRelecture(
    db: Requete,
    pieceId: string,
    consigne: { lecteur: string; paddleTente: boolean; lignes?: boolean },
  ): Promise<{ travailId: string; deja: boolean; pasAvant: string }> {
    const { rows } = await db.query<{
      r: { travail_id: string; deja: boolean; pas_avant: string };
    }>(`select fabrique.relecture_inscrire($1, $2::jsonb) as r`, [
      pieceId,
      JSON.stringify(consigne),
    ]);
    const r = rows[0]!.r;
    return { travailId: r.travail_id, deja: r.deja, pasAvant: r.pas_avant };
  },

  /**
   * Le plan de jetons de la DERNIÈRE lecture de la pièce, tel que la base le garde : la relecture
   * sous le type choisi au crayon le rejoue par le moteur seul (`relireSousLeTypeChoisi`), sans
   * relever la pièce une seconde fois. Vide : la pièce n'a jamais été lue.
   */
  async planDeLaPiece(db: Requete, pieceId: string) {
    const { rows } = await db.query(
      `select page, ordinal, text, x0, y0, x1, y1, confidence, faible, manque
         from token_plan_v where piece_id = $1 order by page, ordinal`,
      [pieceId],
    );
    // Les doutes du mot suivent le plan : sans eux, un mot mal lu à la première lecture se
    // rejouerait comme sûr. Absents quand le lecteur ne les a pas rendus.
    return (rows as Record<string, unknown>[]).map((t) => ({
      ...jetonDuPlan(t),
      confidence: t["confidence"] === null ? null : Number(t["confidence"]),
      ...(t["faible"] === null ? {} : { faible: Number(t["faible"]) }),
      ...(t["manque"] === null ? {} : { manque: Number(t["manque"]) }),
    }));
  },

  /** Ce qu'une relecture doit savoir avant de payer un modèle (`fabrique.relecture_a_faire`). */
  async relectureAFaire(db: Requete, travailId: string): Promise<RelectureAFaire> {
    const { rows } = await db.query<{
      r: {
        piece_id: string;
        extraction_id: string;
        contract: string;
        flags: Array<{ code: string }>;
        consigne: { lecteur: string; paddleTente: boolean; lignes?: boolean };
        abstention: string | null;
        trace: string | null;
      };
    }>(`select fabrique.relecture_a_faire($1) as r`, [travailId]);
    const r = rows[0]!.r;
    return {
      pieceId: r.piece_id,
      extractionId: r.extraction_id,
      contract: r.contract,
      flags: r.flags,
      consigne: r.consigne,
      abstention: r.abstention,
      trace: r.trace,
    };
  },

  /**
   * Persister une relecture RETENUE : une lecture nouvelle (R7), par sa porte
   * (`capture_relecture_persist`), qui exige le travail pris et revérifie
   * qu'aucune personne n'a corrigé la pièce depuis.
   */
  async persisterRelecture(
    db: Requete,
    input: LectureAPersister & { travailId: string },
  ): Promise<{ extractionId: string | null }> {
    const { rows } = await db.query<{ r: { extraction_id?: string } | null }>(
      `select public.capture_relecture_persist($1, $2, $3::jsonb, $4, $5::jsonb, $6::jsonb,
                                               $7::jsonb, $8, $9::jsonb) as r`,
      [input.travailId, input.pieceId, ...argumentsDeLecture(input)],
    );

    await projeterLesArticles(db, input, true);
    if (input.champsLus) await capture.inscrireChampsLus(db, input.champsLus);
    return { extractionId: rows[0]?.r?.extraction_id ?? null };
  },

  /**
   * Donner à la main la date qu'on n'a pas su lire — ou confirmer, ou corriger, une date lue
   * (10 décembre 2026 : la date dite l'emporte, `dateDeLaPiece`).
   *
   * ================================================================= POURQUOI
   *
   * Depuis le 5 octobre 2026, une pièce dont la date n'a pas été lue a une
   * période NULLE — « pas de rangement plutôt qu'un rangement faux ». C'était
   * juste, et c'est resté incomplet : l'écran des charges annonçait « 3 pièces
   * attendent leur date » et aucun geste ne les débloquait. Une impasse
   * annoncée reste une impasse.
   *
   * Deux temps, et le second est celui qu'on oublie : la précision s'inscrit,
   * puis les articles SE REPROJETTENT. Sans la reprojection, la date serait
   * enregistrée et la pièce resterait hors de tous les mois — le drapeau
   * changerait, pas le chiffre.
   */
  async daterLaPiece(
    db: Requete,
    pieceId: string,
    date: string,
  ): Promise<{ periode: string | null }> {
    await db.query(`select public.capture_precision_persist($1, 'document_date', $2)`, [
      pieceId,
      date,
    ]);

    // Ce qu'il faut pour reprojeter : la dernière lecture, le type tranché, et
    // le pack du dossier. Rien n'est recalculé — ce sont les mêmes valeurs qui
    // ont servi à la lecture, avec la date en plus.
    const { rows } = await db.query<{
      tenant_id: string;
      document_kind: string | null;
      payload: { articles?: unknown[] } | null;
      jurisdiction: string;
    }>(
      `select p.tenant_id, p.document_kind, e.payload, o.jurisdiction
         from pieces_v p
         join organizations_v o on o.id = p.tenant_id
         left join lateral (
           select payload from extractions_v x
            where x.piece_id = p.id order by x.created_at desc limit 1
         ) e on true
        where p.id = $1`,
      [pieceId],
    );
    const ligne = rows[0];
    if (!ligne) throw new Error("refus.introuvable.piece");

    const articles = ligne.payload?.articles ?? [];
    if (articles.length === 0) return { periode: date.slice(0, 7) };

    const { rows: packs } = await db.query<{ id: string }>(
      `select id from ref_packs_v
        where jurisdiction = $1 and effective_from <= $2
        order by effective_from desc limit 1`,
      [ligne.jurisdiction, date],
    );
    const packId = packs[0]?.id;
    if (!packId) {
      // R4 : pas de repli. Un dossier sans pack à cette date ne se projette
      // pas en silence sous un pack voisin.
      throw new Error(`aucun pack en vigueur au ${date} pour ${ligne.jurisdiction}`);
    }

    await projeterLesArticles(db, {
      pieceId,
      packId,
      articles,
      documentKind: ligne.document_kind,
      documentDate: date,
    });
    return { periode: date.slice(0, 7) };
  },

  /**
   * Le dossier que l'assistant a le droit de lire.
   *
   * Reproduit `loadMalicaContext` requête pour requête, limites comprises :
   * 500 pièces, 25 écritures, 20 échéances, 40 motifs, 80 citations.
   */
  async contexteAssistant(db: Requete, tenantId: string, pieceId: string | null) {
    const { rows: orgs } = await db.query(
      `select name, kind, jurisdiction, currency, validation_mode
         from organizations_v where id = $1`,
      [tenantId],
    );
    const org = (orgs as Record<string, unknown>[])[0];
    if (!org) throw new Error("organisation.introuvable");

    /*
     * La fiche fiscale du dossier.
     *
     * Sans elle, Malica ne sait pas si le client est assujetti à la TVA ni
     * s'il relève du réel : elle ne peut donc ni qualifier une opération ni
     * répondre sur la déduction. Elle supposerait, ou elle interrogerait.
     *
     * Absente, elle reste NULLE. Un dossier sans fiche n'est pas un dossier au
     * régime réel par défaut — c'est un dossier dont on ignore le régime, et
     * Malica doit le dire plutôt que de choisir.
     */
    const { rows: fiches } = await db.query(
      `select f.regime_imposition, f.regime_tva, f.prorata_tva, f.secteur,
              f.debut_activite, f.cloture_exercice, f.valid_from,
              ri.libelle as regime_imposition_libelle,
              rt.libelle as regime_tva_libelle
         from identity.fiches_fiscales f
         left join ref.regimes_fiscaux ri
           on ri.jurisdiction = $2 and ri.axe = 'imposition'
          and ri.code = f.regime_imposition
          and ri.valid_from <= f.valid_from
          and (ri.valid_to is null or ri.valid_to > f.valid_from)
         left join ref.regimes_fiscaux rt
           on rt.jurisdiction = $2 and rt.axe = 'tva'
          and rt.code = f.regime_tva
          and rt.valid_from <= f.valid_from
          and (rt.valid_to is null or rt.valid_to > f.valid_from)
        where f.tenant_id = $1 and f.valid_to is null
        order by f.valid_from desc limit 1`,
      [tenantId, org["jurisdiction"] as string],
    );
    const fiche = (fiches as Record<string, unknown>[])[0] ?? null;

    const [
      { rows: packs },
      { rows: pieces },
      { rows: ecritures },
      { rows: echeances },
      { rows: motifs },
    ] = await Promise.all([
      db.query(
        // `id` est indispensable : la résolution des rôles joint dessus. Sans lui,
        // les 160 rôles remontaient « aucun compte » et l'''IA aurait répondu
        // qu'''aucune imputation n'''existe.
        `select id, version, effective_from from ref_packs_v
            where jurisdiction = $1 and effective_from <= current_date
            order by effective_from desc limit 1`,
        [org["jurisdiction"] as string],
      ),
      db.query(
        `select id, status from pieces_v
          where tenant_id = $1 and remplacee_par is null and archivee_le is null limit 500`,
        [tenantId],
      ),
      db.query(
        `select id, date_ecriture, journal, libelle, status from ecritures_v
            where tenant_id = $1 order by date_ecriture desc limit 25`,
        [tenantId],
      ),
      db.query(
        `select label, due_date, status from echeances_v
            where tenant_id = $1 order by due_date limit 20`,
        [tenantId],
      ),
      db.query(
        `select code, severity, requires_note from ref_rejet_motifs_v
            where active = true and usage = 'retour' limit 40`,
      ),
    ]);

    const ids = (ecritures as Record<string, unknown>[]).map((e) => e["id"] as string);
    const { rows: lignes } = ids.length
      ? await db.query(
          `select ecriture_id, ordinal, account_code, libelle, debit, credit, tax_code
             from ecriture_lignes_v where ecriture_id = any($1::uuid[]) order by ordinal`,
          [ids],
        )
      : { rows: [] as Record<string, unknown>[] };

    let piece: unknown = null;
    if (pieceId) {
      const { rows: p } = await db.query(`select id, status, source from pieces_v where id = $1`, [
        pieceId,
      ]);
      const brut = (p as Record<string, unknown>[])[0];
      if (brut) {
        const [{ rows: ex }, { rows: cit }] = await Promise.all([
          db.query(
            `select contract, payload, flags from extractions_v
              where piece_id = $1 order by created_at desc limit 1`,
            [pieceId],
          ),
          db.query(`select field, page, zone from citations_v where piece_id = $1 limit 80`, [
            pieceId,
          ]),
        ]);
        const extraction = (ex as Record<string, unknown>[])[0];
        piece = {
          id: brut["id"] as string,
          status: brut["status"] as string,
          source: brut["source"] as string,
          contract: (extraction?.["contract"] as string | undefined) ?? null,
          extract: extraction?.["payload"] ?? null,
          flags: extraction?.["flags"] ?? null,
          citations: (cit as Record<string, unknown>[]).map((c) => ({
            field: c["field"] as string,
            page: Number(c["page"]),
            zone: (c["zone"] as string | null) ?? null,
          })),
        };
      }
    }

    // ------------------------------------------- ce que le cabinet a arrêté
    //
    // Sans cela, Malica répondrait sur le plan livré et contredirait le
    // paramétrage — elle citerait 4371 quand le cabinet a choisi autre chose.
    //
    // La résolution est celle du moteur, à trois niveaux : le dossier d'abord,
    // le cabinet qui le mandate ensuite, le pack en dernier. Le cabinet se
    // trouve par l'engagement, puisque c'est lui qui porte les règles maison.
    const pack = (packs as Record<string, unknown>[])[0];

    const { rows: roles } = await db.query(
      `select r.code, r.libelle,
              coalesce(d.account_code, c.account_code, p.account_code) as compte,
              case when d.account_code is not null then 'dossier'
                   when c.account_code is not null then 'cabinet'
                   when p.account_code is not null then 'pack'
                   else 'aucun' end as origine
         from ref.account_roles r
         left join ref.role_bindings p
           on p.role_code = r.code and p.pack_version_id = $2
         left join parametrage_role_bindings_v d
           on d.role_code = r.code and d.portee = 'dossier' and d.portee_id = $1
         left join parametrage_role_bindings_v c
           on c.role_code = r.code and c.portee = 'cabinet'
          and c.portee_id in (select cabinet_org_id from engagements_v where pme_org_id = $1)
        order by r.code`,
      [tenantId, (pack?.["id"] as string | undefined) ?? null],
    );

    const [{ rows: sousComptes }, { rows: auxiliaires }] = await Promise.all([
      db.query(
        `select account_code, label, parent_code from plan_comptable_v
          where tenant_id = $1 and not ferme order by account_code`,
        [tenantId],
      ),
      db.query(
        `select code, raison_sociale, nature, compte_collectif
           from tiers_v where tenant_id = $1 and actif order by nature, code`,
        [tenantId],
      ),
    ]);
    return {
      organisation: {
        name: org["name"] as string,
        kind: org["kind"] as string,
        jurisdiction: org["jurisdiction"] as string,
        currency: org["currency"] as string,
        validationMode: org["validation_mode"] as string,
      },
      pack: pack
        ? { version: pack["version"] as string, effectiveFrom: pack["effective_from"] as string }
        : null,
      // Ce que le client EST au regard de l'impôt. Nul quand on l'ignore.
      fiche: fiche
        ? {
            regimeImposition: (fiche["regime_imposition_libelle"] as string | null) ?? null,
            regimeTva: (fiche["regime_tva_libelle"] as string | null) ?? null,
            prorataTva: fiche["prorata_tva"] === null ? null : String(fiche["prorata_tva"]),
            secteur: (fiche["secteur"] as string | null) ?? null,
            debutActivite: (fiche["debut_activite"] as string | null) ?? null,
            clotureExercice: (fiche["cloture_exercice"] as string | null) ?? null,
          }
        : null,
      pieces: (pieces as Record<string, unknown>[]).map((p) => ({
        status: (p["status"] as string) ?? "inconnu",
      })),
      ecritures: (ecritures as Record<string, unknown>[]).map((e) => ({
        id: e["id"] as string,
        date: e["date_ecriture"] as string,
        journal: e["journal"] as string,
        libelle: e["libelle"] as string,
        status: e["status"] as string,
      })),
      // Les montants restent des nombres, comme les rendait PostgREST : le web
      // les remet en chaîne à l'identique avant de composer l'invite.
      lignes: (lignes as Record<string, unknown>[]).map((l) => ({
        ecritureId: l["ecriture_id"] as string,
        compte: l["account_code"] as string,
        libelle: (l["libelle"] as string) ?? "",
        debit: Number(l["debit"]),
        credit: Number(l["credit"]),
        taxCode: (l["tax_code"] as string | null) ?? null,
      })),
      echeances: (echeances as Record<string, unknown>[]).map((e) => ({
        label: e["label"] as string,
        dueDate: e["due_date"] as string,
        status: e["status"] as string,
      })),
      motifs: (motifs as Record<string, unknown>[]).map((m) => ({
        code: m["code"] as string,
        severity: m["severity"] as string,
        requiresNote: Boolean(m["requires_note"]),
      })),
      // Le paramétrage tel qu'il s'applique à CE dossier. Les 160 rôles, pas
      // seulement ceux qui diffèrent : Malica doit pouvoir répondre « sur quel
      // compte » à n'importe quelle question, pas seulement sur les cas que le
      // cabinet a retouchés.
      roles: (roles as Record<string, unknown>[]).map((r) => ({
        code: r["code"] as string,
        libelle: r["libelle"] as string,
        compte: (r["compte"] as string | null) ?? null,
        origine: r["origine"] as string,
      })),
      sousComptes: (sousComptes as Record<string, unknown>[]).map((c) => ({
        code: c["account_code"] as string,
        libelle: c["label"] as string,
        parent: c["parent_code"] as string,
      })),
      tiers: (auxiliaires as Record<string, unknown>[]).map((x) => ({
        code: x["code"] as string,
        raisonSociale: x["raison_sociale"] as string,
        nature: x["nature"] as string,
        compteCollectif: x["compte_collectif"] as string,
      })),
      piece,
    };
  },

  /**
   * Le verdict de la base sur une lecture : permise ou non, et pourquoi.
   *
   * Ce dépôt ne décide rien : il relaie `public.lecture_autorisee`, qui porte
   * le plafond (R3, R6). Le motif est celui du référentiel, rendu tel quel.
   */
  async lectureAutorisee(db: Requete, pieceId: string) {
    const { rows } = await db.query<{ v: VerdictDeLecture }>(
      "select public.lecture_autorisee($1) as v",
      [pieceId],
    );
    return rows[0]!.v;
  },

  /**
   * Inscrire POURQUOI une lecture a été refusée, pour que l'écran le dise.
   *
   * La base rejoue le verdict et n'inscrit que son propre motif (code, jamais
   * une phrase). Rend le verdict.
   */
  async inscrireRefusDeLecture(db: Requete, pieceId: string) {
    const { rows } = await db.query<{ v: VerdictDeLecture }>(
      "select public.lecture_refusee_inscrire($1) as v",
      [pieceId],
    );
    return rows[0]!.v;
  },

  /**
   * Compter une lecture rendue — la SEULE écriture de `facturation.lectures`.
   *
   * `public.lecture_consommer` refuse d'elle-même si son verdict n'autorise
   * pas, et ne compte pas deux fois une pièce déjà comptée.
   */
  async consommerLecture(db: Requete, pieceId: string) {
    const { rows } = await db.query<{ v: VerdictDeLecture }>(
      "select public.lecture_consommer($1) as v",
      [pieceId],
    );
    return rows[0]!.v;
  },

  /** Journal d'un appel d'agent. Rend l'identifiant de la trace, ou null. */
  /**
   * La chaîne de désignation en vigueur (Claude, puis DeepSeek), maillon par
   * maillon, avec la dépense de la période et le verdict `epuise` calculés par
   * la base. Réservée au serveur : la dépense d'un fournisseur est celle de
   * toute la plateforme.
   */
  async chaineDeDesignation(db: Requete): Promise<unknown> {
    const { rows } = await db.query<{ c: unknown }>("select public.designation_chaine() as c");
    return rows[0]?.c ?? [];
  },

  /**
   * Ce que la lecture peut envoyer à un fournisseur extérieur, pour cette organisation (sans
   * elle, le plus strict des réglages de l'appelant). Réservée au serveur ; relue et appliquée
   * par `malica/lecture/envoi-externe.ts`, le seul point de passage.
   */
  async envoiDeLaLecture(db: Requete, tenantId: string | null): Promise<string | null> {
    const { rows } = await db.query<{ n: string | null }>(
      "select public.lecture_envoi_externe($1) as n",
      [tenantId],
    );
    return rows[0]?.n ?? null;
  },

  /**
   * La chaîne des zones en vigueur (`plateforme.reglages_zones`) : maillon par maillon, son
   * fournisseur et comment l'appeler (protocole, URL, accès, délai — jamais une clé), la dépense
   * de la période et le verdict `epuise`. Réservée au serveur.
   */
  async chaineDesZones(db: Requete): Promise<unknown> {
    const { rows } = await db.query<{ c: unknown }>("select public.zones_chaine() as c");
    return rows[0]?.c ?? [];
  },

  /**
   * Le lecteur Google en marche (`plateforme.reglages_lecteur_google`) : son adresse, son modèle,
   * son délai et ce qui reste de pages ce mois-ci. Nul quand il est arrêté. Réservé au serveur.
   */
  async lecteurGoogle(db: Requete): Promise<ReglageDuLecteurGoogle | null> {
    const { rows } = await db.query<{ g: ReglageDuLecteurGoogle | null }>(
      "select public.lecture_google() as g",
    );
    return rows[0]?.g ?? null;
  },

  /**
   * Réserver des pages avant de les envoyer à Google : toutes, ou aucune. Une réservation ne se
   * rend pas, même si Google échoue. Réservé au serveur.
   */
  async reserverPagesGoogle(db: Requete, pages: number): Promise<boolean> {
    const { rows } = await db.query<{ r: boolean }>(
      "select public.lecture_google_reserver($1::integer) as r",
      [pages],
    );
    return rows[0]?.r === true;
  },

  async journaliserAgent(
    db: Requete,
    input: {
      /** Nul pour la seule carte fiscale, lue avant que son dossier existe. */
      tenantId: string | null;
      agent: string;
      model: string;
      role: string;
      status: string;
      latencyMs: number;
      tokensIn?: number | null;
      tokensOut?: number | null;
      pieceId?: string | null;
      erreur?: string | null;
      /** Coupé en route : la base estime les jetons que le fournisseur n'a pas dits. */
      coupe?: boolean;
    },
  ): Promise<string | null> {
    const { rows } = await db.query<{ id: string | null }>(
      `select public.agents_run_log($1, $2, $3, $4, $5, $6::integer,
                                    $7::integer, $8::integer, $9, $10, $11) as id`,
      [
        input.tenantId,
        input.agent,
        input.model,
        input.role,
        input.status,
        input.latencyMs,
        input.tokensIn ?? null,
        input.tokensOut ?? null,
        input.pieceId ?? null,
        input.erreur ?? null,
        input.coupe ?? false,
      ],
    );
    return rows[0]?.id ?? null;
  },

  /**
   * Supprimer une pièce qui n'est pas partie, ou que le cabinet a retournée.
   *
   * ============================================== CE QUI DÉCIDE, ET OÙ
   *
   * Pas ici. C'est `capture_piece_supprimer` qui refuse — pièce transmise et
   * non retournée, pièce engagée, pièce servant de justificatif —, qui
   * archive une pièce qu'une écriture contre-passée retient, et la RLS qui
   * décide de ce que l'appelant voit. Cette méthode ne fait qu'enchaîner deux
   * gestes que la base ne peut pas faire seule : demander, puis effacer les
   * octets d'une pièce effacée.
   *
   * L'ordre compte. On lit le tenant AVANT la suppression : après, la ligne
   * n'existe plus et l'on ne saurait plus où est le fichier.
   */
  /**
   * ====================================================== LE SECOND ARGUMENT
   *
   * `capture_piece_supprimer(piece, p_par_accord)` : le second argument dit
   * « le cabinet a donné son accord ». Seul `piece_repondre` a le droit de le
   * poser à vrai. Depuis un écran il vaut TOUJOURS `false`, et cette méthode
   * est ce que l'écran appelle : elle le passe, et refuse tout autre valeur.
   * Sans ce refus, un client qui écrirait `true` dans son appel supprimerait
   * une pièce transmise sans l'accord de personne.
   */
  async supprimer(db: Requete, pieceId: string, parAccord: false = false): Promise<boolean> {
    if (parAccord !== false) {
      throw Object.assign(new Error("refus.geste.non_permis"), { code: "42501" });
    }
    // La base efface, ou archive une pièce qu'une écriture contre-passée
    // retient : celle-là garde ses octets.
    const faite = await effacerPar(db, pieceId, async () => {
      const { rows } = await db.query<{ issue: "supprimee" | "archivee" }>(
        `select public.capture_piece_supprimer($1, $2) as issue`,
        [pieceId, parAccord],
      );
      return { effacee: rows[0]?.issue === "supprimee" };
    });
    /*
     * Pilote, 21 novembre 2026 (journal 7635D7D6 et quatre autres) : sur le téléphone, une
     * fiche restée à l'écran après que la pièce soit partie appelait « Supprimer » cinq fois,
     * et chaque fois l'écran tombait en panne (« suppression sans effet »). Une pièce que
     * l'appelant ne voit plus n'est pas une panne : c'est un refus, dit dans sa langue.
     */
    if (!faite) throw new Error("refus.introuvable.piece");
    return true;
  },

  /**
   * « Renvoyer » : la pièce retournée repart à qui l'a retournée — au
   * propriétaire (le siège), au cabinet (qui lui transmet) —, son retour clos.
   *
   * Rien ne s'inscrit ici, et c'est le propos (« Malica sans blocage »,
   * 28 octobre 2026) : le renvoi faisait inscrire par la PME l'écriture de la
   * pièce — et, après une contre-passation, celle de l'ANCIENNE lecture. Le
   * cabinet propose maintenant sur la lecture courante, ou force.
   */
  async renvoyer(db: Requete, pieceId: string): Promise<{ le: string }> {
    const { rows } = await db.query<{ le: string }>(
      `select public.piece_renvoyer($1) ->> 'le' as le`,
      [pieceId],
    );
    return { le: new Date(rows[0]!.le).toISOString() };
  },

  /**
   * La fiche d'une pièce qui en ACCOMPAGNE une autre — un reçu produit par
   * Malica, le justificatif photographié d'un règlement — ou `null`.
   *
   * La base dit tout (`piece_qui_accompagne`) : le genre, la pièce mère, les
   * règlements attestés ou prouvés, s'il compte encore et pourquoi pas, et —
   * pour un justificatif — les règlements sans preuve où il peut aller. Les
   * libellés viennent du référentiel, dans la langue demandée.
   */
  /**
   * Ce que la PME lit d'un retour — du cabinet, ou du propriétaire au siège :
   * motif (libellé du référentiel), note, date, qui l'a retournée, le geste
   * demandé et s'il est fait (`piece_retour`). `null` hors retour.
   */
  async retourDeLaPiece(db: Requete, pieceId: string, locale: string) {
    const { rows } = await db.query<{ r: Record<string, unknown> | null }>(
      `select public.piece_retour($1, $2) as r`,
      [pieceId, locale],
    );
    const r = rows[0]?.r ?? null;
    if (!r) return null;
    return {
      le: new Date(r["le"] as string).toISOString(),
      note: (r["note"] as string | null) ?? null,
      motif: r["motif"] as string,
      motifLibelle: r["motifLibelle"] as string,
      geste: r["geste"] as GesteDeRetour,
      chez: r["chez"] as "proprietaire" | "cabinet",
      qui: (r["qui"] as string | null) ?? null,
      fait: Boolean(r["fait"]),
    };
  },

  /**
   * La réponse à un retour — du client au cabinet, ou du siège au propriétaire
   * qui la lui a retournée —, tracée et notifiée.
   */
  async repondreAuCabinet(db: Requete, pieceId: string, texte: string): Promise<void> {
    await db.query(`select public.piece_repondre_au_cabinet($1, $2)`, [pieceId, texte]);
  },

  async pieceQuiAccompagne(db: Requete, pieceId: string, locale: string) {
    const { rows } = await db.query<{ f: PieceQuiAccompagneBrute | null }>(
      `select public.piece_qui_accompagne($1) as f`,
      [pieceId],
    );
    const f = rows[0]?.f ?? null;
    if (!f) return null;

    /*
     * La base rend des CODES ; leurs noms viennent du référentiel, dans la
     * langue demandée, le français à défaut, le code en dernier (R4). Une
     * requête pour tous les moyens de la fiche.
     */
    const codes = [...new Set([...f.reglements, ...f.candidats].map((r) => r.moyenCode))];
    const { rows: noms } = await db.query<{
      code: string;
      moyen: string;
      par: string;
      preuve: string;
    }>(
      `select c.code,
              coalesce(md.value, mf.value, c.code) as moyen,
              coalesce(pd.value, pf.value, c.code) as par,
              coalesce(jd.value, jf.value, c.code) as preuve
         from unnest($1::text[]) as c(code)
         left join ref_labels_v md on md.ns = 'moyen_paiement' and md.key = c.code and md.locale = $2
         left join ref_labels_v mf on mf.ns = 'moyen_paiement' and mf.key = c.code and mf.locale = 'fr'
         left join ref_labels_v pd on pd.ns = 'moyen_paiement_par' and pd.key = c.code and pd.locale = $2
         left join ref_labels_v pf on pf.ns = 'moyen_paiement_par' and pf.key = c.code and pf.locale = 'fr'
         left join ref_labels_v jd on jd.ns = 'justificatif_du_moyen' and jd.key = c.code and jd.locale = $2
         left join ref_labels_v jf on jf.ns = 'justificatif_du_moyen' and jf.key = c.code and jf.locale = 'fr'`,
      [codes, locale],
    );
    const nom = new Map(noms.map((n) => [n.code, n]));
    const { rows: motif } = f.annulation
      ? await db.query<{ libelle: string }>(
          `select coalesce(
                    (select value from ref_labels_v where ns = 'paiement_motif_annulation'
                        and key = $1 and locale = $2),
                    (select value from ref_labels_v where ns = 'paiement_motif_annulation'
                        and key = $1 and locale = 'fr'),
                    $1) as libelle`,
          [f.annulation.motifCode, locale],
        )
      : { rows: [] };

    const montantMineur = (v: number | string | null) => (v === null ? null : Number(v));
    // Chaque montant se lit aux décimales de SA devise, au référentiel (R4).
    const devises = [...new Set([...f.reglements, ...f.candidats].map((r) => r.devise))];
    const exposants = new Map<string, number>();
    for (const devise of devises) exposants.set(devise, await exposantDeLaDevise(db, devise));
    return {
      genre: f.genre,
      vis: f.vis,
      creeLe: new Date(f.creeLe).toISOString(),
      mere: f.mere,
      reglements: f.reglements.map((r) => ({
        ...r,
        moyen: nom.get(r.moyenCode)?.moyen ?? r.moyenCode,
        moyenPar: nom.get(r.moyenCode)?.par ?? r.moyenCode,
        nomDeLaPreuve: nom.get(r.moyenCode)?.preuve ?? r.moyenCode,
        montantMineur: montantMineur(r.montantMineur),
        decimales: exposants.get(r.devise)!,
      })),
      vaut: f.vaut,
      annulation: f.annulation
        ? {
            paiementId: f.annulation.paiementId,
            le: new Date(f.annulation.le).toISOString(),
            motif: motif[0]?.libelle ?? f.annulation.motifCode,
          }
        : null,
      candidats: f.candidats.map((c) => ({
        ...c,
        moyen: nom.get(c.moyenCode)?.moyen ?? c.moyenCode,
        montantMineur: montantMineur(c.montantMineur),
        decimales: exposants.get(c.devise)!,
      })),
    };
  },

  /**
   * Rattacher un justificatif à un autre règlement, sans preuve, du dossier.
   * Il quitte les règlements qu'il prouvait par un fait nouveau (R7).
   */
  async deplacerJustificatif(db: Requete, pieceId: string, paiementId: string): Promise<void> {
    await db.query(`select public.justificatif_deplacer($1, $2)`, [pieceId, paiementId]);
  },

  /**
   * Reprendre la photo : la nouvelle devient la preuve des mêmes règlements,
   * l'ancienne disparaît — dans la même transaction, ou rien. Une pièce
   * transmise au cabinet ne se remplace pas sans son accord.
   */
  async remplacerJustificatif(db: Requete, ancienId: string, nouveauId: string): Promise<boolean> {
    // L'ancienne photo d'un justificatif n'a pas d'écriture : elle est effacée.
    return effacerPar(db, ancienId, async () => {
      await db.query(`select public.justificatif_remplacer($1, $2)`, [ancienId, nouveauId]);
      return { effacee: true };
    });
  },

  /** Supprimer un reçu, ou un justificatif après l'avoir détaché de ses règlements. */
  async supprimerPieceQuiAccompagne(db: Requete, pieceId: string): Promise<boolean> {
    return effacerPar(db, pieceId, async () => {
      const { rows } = await db.query<{ effacee: boolean }>(
        `select public.piece_qui_accompagne_supprimer($1) as effacee`,
        [pieceId],
      );
      return { effacee: rows[0]?.effacee === true };
    });
  },

  enregistrerPaiement,

  /**
   * Les pièces ISSUES d'une pièce : son reçu, ses justificatifs.
   *
   * Le cabinet doit pouvoir les télécharger avec la facture — « aussi du reçu
   * de dépense ou revenu ». Sans cette lecture, les documents existent, sont
   * transmis, et restent introuvables depuis la pièce qu'ils accompagnent.
   */
  async piecesIssuesDe(db: Requete, pieceId: string) {
    const { rows } = await db.query(
      // Ceux de toutes ses versions : un reçu reste issu de la facture dont la
      // photo a été reprise.
      `select ${colonnesDeLaPiece()}
         from pieces_v where source_piece_id in (select app.versions_de_la_piece($1))
        order by created_at`,
      [pieceId],
    );
    return (rows as Record<string, unknown>[]).map(versPiece);
  },

  /**
   * Les documents RATTACHÉS à une pièce après sa lecture, dans un sens ou dans
   * l'autre : un bon de livraison, un avoir, un devis (24 octobre 2026).
   *
   * L'état courant d'une paire LOGIQUE est son dernier fait (`rattachements_v`,
   * bouts lus à leur version courante) ; une paire détachée n'est plus rendue.
   * `pieces_v` fait le reste : une pièce que ce lecteur ne voit pas
   * n'apparaît pas, même rattachée.
   */
  async piecesRattachees(db: Requete, pieceId: string) {
    const { rows } = await db.query(
      `select ${colonnesDeLaPiece("p")}
         from rattachements_v r
         join pieces_v p
           on p.id = case when r.piece_id = $1 then r.piece_liee_id else r.piece_id end
        where (r.piece_id = $1 or r.piece_liee_id = $1) and r.fait = 'rattache'
        order by r.created_at`,
      [pieceId],
    );
    return (rows as Record<string, unknown>[]).map(versPiece);
  },

  /** Rattacher un document à une pièce. La base garde les règles (voir la migration). */
  async rattacher(db: Requete, pieceId: string, autreId: string): Promise<{ deja: boolean }> {
    const { rows } = await db.query<{ deja: boolean }>(
      `select (public.piece_rattacher($1, $2) ->> 'deja')::boolean as deja`,
      [pieceId, autreId],
    );
    return { deja: Boolean(rows[0]?.deja) };
  },

  /** Détacher un document — un fait nouveau, motivé ; le rattachement reste au registre. */
  async detacher(db: Requete, pieceId: string, autreId: string, motif: string): Promise<void> {
    await db.query(`select public.piece_detacher($1, $2, $3)`, [pieceId, autreId, motif]);
  },

  /**
   * Rattacher une preuve à un paiement DÉJÀ inscrit.
   *
   * Le paiement est en ajout seul : il ne se réécrit pas. La preuve tardive
   * est donc une écriture nouvelle, et c'est la dernière qui vaut — reprendre
   * une photo floue est le cas normal.
   */
  async rattacherJustificatif(db: Requete, paiementId: string, pieceId: string): Promise<void> {
    await db.query(`select public.paiement_rattacher_justificatif($1, $2)`, [paiementId, pieceId]);
  },

  /** Ce qui reste dû d'une pièce : le compte de la base, que la règle d'un règlement applique. */
  async soldeDUnePiece(db: Requete, pieceId: string): Promise<SoldeDUnePiece | null> {
    const [{ rows }, { rows: avoirs }] = await Promise.all([
      db.query<{
        devise: string;
        total: string | null;
        eteint: string;
        retenue: string;
        a_verifier: boolean;
        suivie: boolean;
      }>(
        `select s.devise, s.total_mineur::text as total, s.eteint_mineur::text as eteint,
                s.retenue_mineur::text as retenue, s.retenue_a_verifier as a_verifier,
                p.vis = 'partage' and exists (
                  select 1 from identity.engagements g
                   where g.pme_org_id = p.tenant_id
                     and app.engagement_en_vigueur(g.status, g.starts_on, g.ends_on)) as suivie
           from app.solde_de_la_piece($1) s
           join pieces_v p on p.id = app.version_courante($1)`,
        [pieceId],
      ),
      db.query<{ id: string; reference: string | null; montant: string }>(
        `select a.avoir_id as id, x.references as reference, a.montant_mineur::text as montant
           from app.avoirs_deduits($1) a
           left join lateral (
             select nullif(btrim(e.payload -> 'references' ->> 'numero'), '') as references
               from extractions_v e where e.piece_id = a.avoir_id
              order by e.created_at desc limit 1) x on true
          order by a.avoir_id`,
        [pieceId],
      ),
    ]);
    const s = rows[0];
    if (!s) return null;
    return {
      devise: s.devise,
      totalMineur: s.total === null ? null : Number(s.total),
      eteintMineur: Number(s.eteint),
      avoirs: avoirs.map((a) => ({
        pieceId: a.id,
        reference: a.reference,
        montantMineur: Number(a.montant),
      })),
      retenueMineur: Number(s.retenue),
      retenueAVerifier: s.a_verifier,
      suivieParLaComptabilite: s.suivie,
    };
  },

  /**
   * L'amende à laquelle expose un achat payé en espèces : le texte daté la dit
   * (`app.amende_pour_especes`), sur ce qui est payé en espèces — les règlements déjà inscrits sur
   * cette facture et celui-ci, sans celui qu'il corrige. La part payée autrement n'y entre pas.
   * Un règlement en devise se compte au cours de son jour ; sans cours, rien ne se dit.
   */
  async amendePourEspeces(
    db: Requete,
    pieceId: string,
    moyenCode: string,
    jour: string,
    montantMineur: number,
    corrigeId: string | null = null,
  ): Promise<AmendePourEspeces | null> {
    const { rows } = await db.query<AmendePourEspeces>(
      `with achat as (
         select p.id, p.tenant_id, app.pack_de_la_piece(p.id) as pack, o.currency, d.exposant
           from pieces_v p
           join organizations_v o on o.id = p.tenant_id
           join ref.devises d on d.code = o.currency
          where p.id = app.version_courante($1)
            and app.cote_de_la_piece(p.id) = 'facture_achat' and not app.est_un_avoir(p.id)
       ), en_especes as (
         select a.pack, s.devise, $5::bigint as mineur, $3::date as jour
           from achat a
           join ref_payment_means_v m on m.pack_version_id = a.pack
            and m.code = $2 and m.role_achat = $4
            and m.valid_from <= $3::date and (m.valid_to is null or m.valid_to >= $3::date)
          cross join lateral app.solde_de_la_piece(a.id) s
          union all
         select r.pack_version_id, r.devise, r.montant_mineur, r.paye_le
           from paiements_v r
           join ref_payment_means_v m on m.pack_version_id = r.pack_version_id
            and m.code = r.moyen_code and m.role_achat = $4
          where r.piece_id in (select app.versions_de_la_piece($1))
            and r.montant_mineur is not null and r.annule_paiement_id is null and not r.eteint
            and r.id is distinct from $6::uuid
       ), paye as (
         select sum(e.mineur / power(10::numeric, de.exposant)
                    * case when e.devise = a.currency then 1 else c.taux / c.unite end) as montant,
                bool_and(e.devise = a.currency or c.taux is not null) as compte
           from en_especes e
          cross join achat a
           join ref.devises de on de.code = e.devise
           left join lateral (
             select max(r.valeur) filter (where r.code = 'change.source') as source,
                    max(r.valeur) filter (where r.code = 'change.recul_jours')::integer as recul
               from app.regle_de_change(a.tenant_id, e.pack, e.jour) r
           ) g on e.devise <> a.currency
           left join lateral app.cours_applicable(a.tenant_id, e.devise, a.currency, e.jour,
                                                  g.source, g.recul) c on e.devise <> a.currency
       )
       select round(f.seuil, a.exposant)::text as seuil, round(f.amende, a.exposant)::text as amende,
              a.currency as devise, f.reference
         from achat a
        cross join paye
        cross join lateral app.amende_pour_especes(a.tenant_id, paye.montant, $3::date) f
        where paye.compte
          and exists (select 1 from ref_payment_means_v m
                       where m.pack_version_id = a.pack and m.code = $2 and m.role_achat = $4)`,
      [pieceId, moyenCode, jour, ROLE_DE_LA_CAISSE, montantMineur, corrigeId],
    );
    return rows[0] ?? null;
  },

  /**
   * Les avoirs et les doubles de ces sociétés, en une requête et sans borne : ce que « Parler à
   * Malica » laisse hors de ses sommes. Seules les pièces marquées reviennent ; la liste des pièces
   * ne porte pas ce calcul. Les mêmes règles que `reglementsDesFactures`, sous la même identité.
   */
  async piecesHorsDesSommes(
    db: Requete,
    tenantIds: string[],
  ): Promise<Array<{ id: string; avoir: boolean; doublon: boolean }>> {
    const { rows } = await db.query<{ id: string; avoir: boolean; doublon: boolean }>(
      `with marquees as materialized (
         select p.id, app.est_un_avoir(p.id) as avoir, p.doublon_de is not null as doublon
           from capture.pieces p
          where p.tenant_id = any($1::uuid[])
            and p.archivee_le is null and p.vis <> 'personnel')
       select id, avoir, doublon from marquees where avoir or doublon`,
      [idsDeSocietes(tenantIds)],
    );
    return rows;
  },

  /**
   * Où en est le règlement de PLUSIEURS factures, d'un seul appel : ce que « Parler à Malica » lit
   * pour dire les impayés. Pour chacune, le solde de la base (`app.solde_de_la_piece`, celui de la
   * fiche), ses règlements vivants, l'échéance et le client lus. Rien n'est jugé ici : l'état se
   * dit par la règle du Socle (`engines/reglements/etat`), la même que l'écran de la pièce.
   *
   * Sous l'identité de l'appelant : `pieces_v` et la porte du solde écartent ce qu'il ne lit pas.
   * L'espace personnel et les pièces archivées ou remplacées n'y sont pas ; un avoir et un doublon
   * se signalent, pour que personne ne les compte comme une facture à payer.
   */
  async reglementsDesFactures(
    db: Requete,
    tenantId: string,
    pieceIds: readonly string[],
  ): Promise<ReglementDUneFacture[]> {
    if (pieceIds.length === 0) return [];
    const [{ rows }, { rows: packs }] = await Promise.all([
      db.query<{
        id: string;
        devise: string;
        exposant: number;
        total: string | null;
        avoirs: string;
        retenue: string;
        a_verifier: boolean;
        avoir: boolean;
        doublon: boolean;
        client: string | null;
        numero: string | null;
        echeance: string | null;
        reglements: Array<{
          moyen: string;
          montant: string | null;
          dette: string | null;
          devise: string;
          payeLe: string | null;
          createdAt: string;
        }>;
      }>(
        `select p.id, s.devise, d.exposant, s.total_mineur::text as total,
                s.avoirs_mineur::text as avoirs, s.retenue_mineur::text as retenue,
                s.retenue_a_verifier as a_verifier, app.est_un_avoir(p.id) as avoir,
                exists (select 1 from capture.pieces c
                         where c.id = p.id and c.doublon_de is not null) as doublon,
                coalesce(app.client_dit(p.id),
                         (select l.valeur from capture.champs_lus l
                           where l.id = app.champ_client_lu(p.id))) as client,
                -- Le numéro que le papier porte, comme la fiche des avoirs le lit.
                (select nullif(btrim(e.payload -> 'references' ->> 'numero'), '')
                   from extractions_v e where e.piece_id = p.id
                  order by e.created_at desc limit 1) as numero,
                -- L'échéance que le papier imprime : la correction d'une personne d'abord, puis la
                -- dernière lecture. La notion du dictionnaire la désigne, jamais un délai supposé.
                coalesce(
                (select c.valeur from precisions_v c
                  where c.piece_id = p.id
                    and c.champ in ('lu.date_echeance', 'lu.date_limite_paiement')
                  order by c.decided_at desc, c.id desc limit 1),
                (select l.valeur from capture.champs_lus l
                  where l.piece_id = p.id and l.rang is null and l.valeur is not null
                    and l.champ_code in ('date_echeance', 'date_limite_paiement')
                    and l.lecture_id = (select x.lecture_id from capture.champs_lus x
                                         where x.piece_id = p.id
                                         order by x.created_at desc, x.lecture_id limit 1)
                  order by l.champ_code limit 1)) as echeance,
                coalesce((select jsonb_agg(jsonb_build_object(
                                   'moyen', r.moyen_code, 'montant', r.montant_mineur::text,
                                   'dette', round(app.dette_eteinte(r.id) * power(10::numeric, dr.exposant))::bigint::text,
                                   'devise', r.devise, 'payeLe', r.paye_le,
                                   'createdAt', r.created_at) order by r.created_at)
                            from paiements_v r
                            join ref.devises dr on dr.code = r.devise
                           where not r.eteint
                             and r.piece_id in (select app.versions_de_la_piece(p.id))), '[]') as reglements
           from pieces_v p
          cross join lateral app.solde_de_la_piece(p.id) s
           join ref.devises d on d.code = s.devise
          where p.tenant_id = $1 and p.id = any($2::uuid[])
            and p.remplacee_par is null and p.archivee_le is null and p.vis <> 'personnel'`,
        [tenantId, pieceIds],
      ),
      db.query<{ pack: string | null; jour: string }>(
        `select app.pack_du_dossier($1::uuid, current_date) as pack, current_date::text as jour`,
        [tenantId],
      ),
    ]);
    // Comment le pays écrit une date ; sans pack, l'échéance reste « non lue ».
    const pack = packs[0]?.pack;
    const dates =
      pack && rows.some((r) => r.echeance !== null)
        ? (await lireLesReglesDeLecture(db, pack, packs[0]!.jour)).dates
        : null;
    return rows.map((r) => ({
      pieceId: r.id,
      devise: r.devise,
      decimales: Number(r.exposant),
      totalMineur: r.total === null ? null : Number(r.total),
      avoirsMineur: Number(r.avoirs),
      retenueMineur: Number(r.retenue),
      retenueAVerifier: r.a_verifier,
      avoir: r.avoir,
      doublon: r.doublon,
      client: r.client,
      numero: r.numero,
      echeance: r.echeance !== null && dates ? normalizeDate(r.echeance, dates) : null,
      reglements: r.reglements.map((x) => ({
        moyenCode: x.moyen,
        montantMineur: x.montant === null ? null : Number(x.montant),
        detteEteinteMineur: x.dette === null ? null : Number(x.dette),
        devise: x.devise,
        payeLe: x.payeLe,
        createdAt: x.createdAt,
        eteint: false,
      })),
    }));
  },

  /** Les paiements d'une pièce, du plus ancien au plus récent. */
  async paiementsDUnePiece(db: Requete, pieceId: string) {
    const { rows } = await db.query(
      `select p.id, p.moyen_code, p.montant_mineur, p.devise, p.paye_le,
              p.justificatif_piece_id, p.created_at, p.reference,
              p.annule_paiement_id, p.annulation_motif_id, p.eteint, p.pack_version_id,
              app.dette_eteinte(p.id)::text as brut,
              (select e.id from ecritures_v e
                where e.paiement_id = p.id and e.nature = 'reglement'
                  and e.reverses_id is not null and e.status = 'proposee'
                order by e.created_at desc limit 1) as annulation_a_inscrire
         from paiements_v p
        -- Les règlements de toutes ses versions : une photo reprise garde ceux
        -- saisis sur l'ancienne, qui restent inscrits où ils sont nés (R7).
        where p.piece_id in (select app.versions_de_la_piece($1)) order by p.created_at`,
      [pieceId],
    );
    /*
     * La dette éteinte se lit par `app.dette_eteinte`, la même fonction que la
     * proposition de règlement ; ses décimales sont celles de la devise du
     * paiement (`ref.devises`), comme la proposition (revue de #148 : une
     * seule source d'exposant).
     */
    const decimalesDe = new Map<string, Promise<number>>();
    const decimales = (devise: string) => {
      let d = decimalesDe.get(devise);
      if (!d) {
        d = exposantDeLaDevise(db, devise);
        decimalesDe.set(devise, d);
      }
      return d;
    };
    const lignes = rows as Record<string, unknown>[];
    const dettes = await Promise.all(
      lignes.map(async (r) => {
        const brut = r["brut"] as string | null;
        const jour = r["paye_le"] as string | null;
        if (brut == null || jour == null) return null;
        const d = await decimales(r["devise"] as string);
        return Number(enUnitesExactes(brut, d));
      }),
    );
    const exposants = await Promise.all(lignes.map((r) => decimales(r["devise"] as string)));
    return lignes.map((r, i) => ({
      id: r["id"] as string,
      moyenCode: r["moyen_code"] as string,
      montantMineur: r["montant_mineur"] === null ? null : Number(r["montant_mineur"]),
      detteEteinteMineur: dettes[i] ?? null,
      devise: r["devise"] as string,
      decimales: exposants[i]!,
      payeLe: (r["paye_le"] as string | null) ?? null,
      justificatifPieceId: (r["justificatif_piece_id"] as string | null) ?? null,
      createdAt: (r["created_at"] as Date).toISOString(),
      /** Le numéro du chèque, de la traite, la référence du virement. */
      reference: (r["reference"] as string | null) ?? null,
      /** Le paiement que cette ligne éteint, s'il s'agit d'une annulation. */
      annulePaiementId: (r["annule_paiement_id"] as string | null) ?? null,
      annulationMotifId: (r["annulation_motif_id"] as string | null) ?? null,
      /**
       * Éteint : annulé, ou annulation d'un autre.
       *
       * La vue répond pour les deux faces, et aucun écran ne choisit. « Ce
       * qui est payé aujourd'hui » est la somme des lignes NON éteintes —
       * une seule définition, un seul endroit.
       */
      eteint: Boolean(r["eteint"]),
      /** La contre-passation proposée qui attend l'expert du dossier. */
      annulationAInscrire: (r["annulation_a_inscrire"] as string | null) ?? null,
    }));
  },

  /**
   * Annuler un paiement — par une écriture nouvelle, motivée.
   *
   * Le 13 octobre 2026, une facture portait deux paiements au TTC plein :
   * le dirigeant avait voulu changer de moyen, et l'écran n'offrait
   * qu'« ajouter ». Le reçu qu'on en aurait tiré attestait le double.
   *
   * La table refuse l'UPDATE (R7) : un paiement est un fait déclaré, daté,
   * qui a pu partir au cabinet. La fonction du Socle inscrit donc la ligne
   * qui l'éteint, et refuse d'annuler deux fois ou d'annuler une annulation.
   */
  async annulerPaiement(db: Requete, paiementId: string, motifId: string): Promise<void> {
    await db.query(`select public.paiement_annuler($1, $2)`, [paiementId, motifId]);
  },

  /** Les motifs d'annulation du référentiel, traduits. */
  async motifsDAnnulation(db: Requete, locale: string) {
    const { rows } = await db.query(
      `select m.id, m.code, m.requires_note, m.pour, m.remplace,
              -- Proposé à la personne : en vigueur, et pas « systeme » (le
              -- motif qu'écrit la base quand un règlement éteint « pas encore
              -- payé »). Les autres restent lisibles : l'historique les nomme.
              (m.valid_to is null and m.pour <> 'systeme') as proposable,
              coalesce(l.value, m.code) as libelle
         from ref.paiement_motifs_annulation m
         left join ref.labels l
           on l.ns = 'paiement_motif_annulation' and l.key = m.code and l.locale = $1
        order by m.rang, m.code`,
      [locale],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      code: r["code"] as string,
      libelle: r["libelle"] as string,
      exigeUneNote: Boolean(r["requires_note"]),
      pour: r["pour"] as "reglement" | "non_paye" | "systeme",
      proposable: Boolean(r["proposable"]),
      remplace: Boolean(r["remplace"]),
    }));
  },

  corrigerPaiement,
};
