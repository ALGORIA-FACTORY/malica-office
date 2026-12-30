/**
 * Les exports du cabinet — FEC et CSV.
 *
 * ============================================================== POURQUOI
 *
 * Un cabinet qui ne peut pas partir n'est pas un client, c'est un otage. Ce
 * dépôt sort les écritures COMPTABILISÉES telles que la base les tient : la
 * fonction `export_lignes_lire` porte la définition de « comptabilisé », le
 * numéro définitif de l'écriture, les libellés de journal et de compte. Ici on ne décide
 * rien : on met en forme, on mesure, on empreint, on journalise.
 *
 * Les trois formats sont des affaires de fichier, pas de droit : le fichier
 * des écritures aligne les dix-huit colonnes du FEC français, séparées par
 * des barres — sans prétendre à sa conformité, que rien dans ce dépôt ne
 * décrit ni n'atteste (recette du 11 novembre 2026 : l'écran disait « FEC ·
 * format légal ») ; les CSV portent une
 * marque d'ordre d'octets pour qu'un tableur les ouvre en UTF-8. Les montants
 * sortent avec la précision du pack — jamais une décimale posée ici.
 *
 * Les fonctions de mise en forme sont pures et exportées : elles se prouvent
 * sans base ni réseau (voir `exports.test.ts`).
 */

import { createHash } from "node:crypto";

import type {
  ApercuDeLot,
  ChampDImport,
  CodeDuLogiciel,
  ConstatsDExport,
  EcritureALExporter,
  ExportRecent,
  FormatDeLot,
  FormatDImport,
  LogicielComptable,
  LogicielDuDossier,
  LotDEcritures,
  PlanDuLogiciel,
  PlanImporte,
} from "@malica/socle/ports/repositories";
import { dateSelon } from "@malica/socle/date-d-import";
import { sommeDecimale } from "@malica/socle/somme-decimale";

import type { Requete } from "../db.ts";
import { lirePlan, natureDuPlan } from "../lire-un-plan.ts";
import { classeurXlsx, TYPE_MIME_XLSX, type Cellule } from "../xlsx.ts";
import { dec } from "./decimal.ts";
import { referentiel } from "./referentiel.ts";

/** Les formats que ce dépôt sait produire. Le libellé humain vit dans l'écran. */
const FORMATS_EXPORT = ["fec", "csv_ecritures", "csv_plan"] as const;
type FormatExport = (typeof FORMATS_EXPORT)[number];
/** Les formats du journal du jour, tels que le journal des exports les nomme. */
export type FormatDuJournalExporte = "journal_csv" | "journal_xlsx";

/** Les dix-huit colonnes du fichier des écritures comptables, dans l'ordre du format. */
export const COLONNES_FEC = [
  "JournalCode",
  "JournalLib",
  "EcritureNum",
  "EcritureDate",
  "CompteNum",
  "CompteLib",
  "CompAuxNum",
  "CompAuxLib",
  "PieceRef",
  "PieceDate",
  "EcritureLib",
  "Debit",
  "Credit",
  "EcritureLet",
  "DateLet",
  "ValidDate",
  "Montantdevise",
  "Idevise",
] as const;

/** Les colonnes du CSV des écritures — un grand livre à plat. */
export const COLONNES_CSV_ECRITURES = [
  "dossier",
  "journal",
  "journal_libelle",
  "numero",
  "date",
  "compte",
  "compte_libelle",
  "libelle",
  "debit",
  "credit",
  "code_taxe",
  "devise",
  "piece",
  "date_piece",
  "comptabilisee_le",
  "validee_le",
] as const;

/** Les colonnes du CSV du plan comptable. */
const COLONNES_CSV_PLAN = ["compte", "libelle", "parent", "classe", "origine"] as const;

/** Une ligne comptabilisée, telle que la base la rend pour un fichier. */
export interface LigneExport {
  clientTenantId: string;
  clientNom: string;
  clientLegalId: string | null;
  ecritureId: string;
  /** Le numéro définitif, complet : « ACH-2026-000147 ». */
  numero: string;
  journal: string;
  journalLibelle: string;
  dateEcriture: string;
  ordinal: number;
  compte: string;
  compteLibelle: string;
  pieceRef: string | null;
  pieceDate: string;
  ecritureLibelle: string;
  ligneLibelle: string;
  debit: string;
  credit: string;
  taxCode: string | null;
  /** La date de SUPERVISION ; `null` tant que le cabinet n'a pas validé (ANO-007). */
  valideLe: string | null;
  /**
   * Le jour où l'écriture est entrée au journal. La colonne
   * « comptabilisee_le » portait la date de supervision, vide pour une
   * écriture forcée ou pas encore revue (recette du 11 novembre 2026).
   */
  comptabiliseeLe: string | null;
  devise: string;
  /** La devise de la pièce et le montant qu'elle imprime, quand l'écriture en est convertie. */
  deviseOrigine?: string | null;
  montantOrigine?: string | null;
  /**
   * Le compte auxiliaire du tiers — son matricule — et son nom, sur la seule
   * ligne de contrepartie (401, 411…). Lus sur la pièce : `null` quand la
   * lecture n'a pas de matricule, et la colonne reste vide.
   */
  tiersNum?: string | null;
  tiersLib?: string | null;
  /**
   * Le code de lettrage de la ligne et le jour où il a été posé ; absents : la ligne n'est pas
   * lettrée. Une facture réglée en partie ne l'est pas.
   */
  lettrage?: { code: string; le: string } | null;
  /**
   * Le numéro de l'écriture dans un lot traduit pour un logiciel : « 042-0001 », le lot puis
   * le rang de l'écriture.
   */
  cle?: string;
}

/** Un compte du plan, tel qu'il sort : le pack livré, puis ce que le cabinet a ouvert. */
interface CompteExport {
  compte: string;
  libelle: string;
  parent: string | null;
  classe: string;
  origine: string;
}

/** La marque d'ordre d'octets : sans elle, un tableur ouvre l'UTF-8 en charabia. */
const BOM = "\uFEFF";
const FIN_DE_LIGNE = "\r\n";
const SEPARATEUR_CSV = ";";
const SEPARATEUR_FEC = "|";

/** AAAAMMJJ, depuis une date ISO. */
export function dateFec(iso: string): string {
  return iso.slice(0, 10).replaceAll("-", "");
}

/** Un champ FEC ne contient ni barre ni saut de ligne : ils deviennent des espaces. */
function champFec(v: string | null | undefined): string {
  return (v ?? "")
    .replace(/[|\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Un champ CSV : entouré de guillemets dès qu'il porte un séparateur, un
 * guillemet ou un saut de ligne.
 *
 * Et désarmé s'il commence comme une formule (relecture du 29 octobre 2026) :
 * un libellé lu sur une pièce — donc écrit par un tiers — qui commence par
 * `=`, `+`, `-`, `@`, une tabulation ou un retour chariot s'exécute dans le
 * tableur qui ouvre le fichier. Une apostrophe en tête le garde texte. Un
 * nombre décimal écrit (`-12.500`) n'est pas une formule : il reste nombre.
 * À réévaluer à la phase « logiciel et API » (spec §4) : un import machine
 * lirait l'apostrophe comme une donnée.
 */
function champCsv(v: string | null | undefined): string {
  const brut = v ?? "";
  const s = /^[=+\-@\t\r]/.test(brut) && !/^-?\d+(\.\d+)?$/.test(brut) ? `'${brut}` : brut;
  return /[;"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/**
 * Le FEC, dix-huit colonnes séparées par des barres.
 *
 * Le montant en devise et son code ne sont renseignés que si la pièce est
 * dans une autre devise (son montant d'origine, aux décimales de cette devise),
 * ou si l'écriture elle-même est tenue dans une autre devise que celle du
 * pack : sinon les deux colonnes restent vides, comme le format le demande. Le tiers (`CompAuxNum`,
 * `CompAuxLib`) est porté sur la ligne de contrepartie depuis le 20 octobre
 * 2026, lu sur la pièce ; sans matricule lu, il reste vide. Le code et la date de
 * lettrage (`EcritureLet`, `DateLet`) sont ceux du compte de tiers ; une ligne
 * non lettrée les laisse vides.
 *
 * `EcritureLib` nomme l'ÉCRITURE — « Facture VERRES DE TUNISIE 2026-114 » —,
 * pas la ligne : le libellé d'une ligne est, dans ce produit, celui du
 * compte importé du plan, et `CompteLib` le porte déjà. Le libellé de ligne
 * ne sert que de repli, pour une écriture qui n'en aurait pas.
 */
function libelleDEcriture(l: LigneExport): string {
  return l.ecritureLibelle || l.ligneLibelle;
}
export function formaterFec(
  lignes: LigneExport[],
  decimales: number,
  deviseDuPack: string,
): string {
  const sortie = [COLONNES_FEC.join(SEPARATEUR_FEC)];
  for (const l of lignes) {
    const autreDevise = l.devise !== deviseDuPack;
    const montant = Number(l.debit) !== 0 ? l.debit : l.credit;
    sortie.push(
      [
        champFec(l.journal),
        champFec(l.journalLibelle),
        champFec(l.numero),
        dateFec(l.dateEcriture),
        champFec(l.compte),
        champFec(l.compteLibelle),
        champFec(l.tiersNum),
        champFec(l.tiersNum ? l.tiersLib : ""),
        champFec(l.pieceRef),
        dateFec(l.pieceDate),
        champFec(libelleDEcriture(l)),
        dec(l.debit, decimales),
        dec(l.credit, decimales),
        champFec(l.lettrage?.code),
        l.lettrage ? dateFec(l.lettrage.le) : "",
        l.valideLe ? dateFec(l.valideLe) : "",
        l.montantOrigine ?? (autreDevise ? dec(montant, decimales) : ""),
        champFec(l.deviseOrigine ?? (autreDevise ? l.devise : "")),
      ].join(SEPARATEUR_FEC),
    );
  }
  return sortie.join(FIN_DE_LIGNE) + FIN_DE_LIGNE;
}

/** Un CSV : marque d'ordre d'octets, en-tête, lignes. */
export function formaterCsv(entete: readonly string[], lignes: string[][]): string {
  const sortie = [entete.join(SEPARATEUR_CSV)];
  for (const l of lignes) sortie.push(l.map(champCsv).join(SEPARATEUR_CSV));
  return BOM + sortie.join(FIN_DE_LIGNE) + FIN_DE_LIGNE;
}

/** Les rangées du CSV des écritures : les montants en chaînes décimales, le reste en texte. */
function rangeesDesEcritures(lignes: LigneExport[], decimales: number): Cellule[][] {
  const t = (v: string): Cellule => ({ texte: v });
  return lignes.map((l) => [
    t(l.clientNom),
    t(l.journal),
    t(l.journalLibelle),
    t(l.numero),
    t(l.dateEcriture),
    t(l.compte),
    t(l.compteLibelle),
    t(libelleDEcriture(l)),
    { montant: dec(l.debit, decimales) },
    { montant: dec(l.credit, decimales) },
    t(l.taxCode ?? ""),
    t(l.devise),
    t(l.pieceRef ?? ""),
    t(l.pieceDate),
    t(l.comptabiliseeLe ?? ""),
    t(l.valideLe ?? ""),
  ]);
}

const texteDeCellule = (c: Cellule) => ("montant" in c ? c.montant : c.texte);

export function formaterCsvEcritures(lignes: LigneExport[], decimales: number): string {
  return formaterCsv(
    COLONNES_CSV_ECRITURES,
    rangeesDesEcritures(lignes, decimales).map((r) => r.map(texteDeCellule)),
  );
}

function formaterCsvPlan(comptes: CompteExport[]): string {
  return formaterCsv(
    COLONNES_CSV_PLAN,
    comptes.map((c) => [c.compte, c.libelle, c.parent ?? "", c.classe, c.origine]),
  );
}

/** La définition d'un format d'import, telle que la base la fige dans un lot. */
export type DefinitionDImport = Omit<FormatDImport, "id">;

const SEPARATEURS: Readonly<Record<DefinitionDImport["separateur"], string>> = {
  ";": ";",
  ",": ",",
  "|": "|",
  tab: "\t",
};

/**
 * Un champ du fichier d'import : entre guillemets s'il porte le séparateur, un guillemet ou un
 * saut de ligne. Pas d'apostrophe de désarmement : le fichier est lu par un logiciel, pas par
 * un tableur, et une apostrophe y serait une donnée (voir `champCsv`).
 */
function champDImport(v: string, separateur: string): string {
  return v.includes(separateur) || /["\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

/**
 * Le tableau d'un lot dans le format d'import du cabinet : une rangée par ligne d'écriture,
 * les colonnes dans l'ordre décrit. `niveaux` dit, pour chaque champ, s'il est celui de
 * l'écriture : avec `ecritureUneFois`, il ne s'écrit qu'à la première ligne de l'écriture.
 * Les montants restent des chaînes décimales à point : le CSV les écrit avec la décimale du
 * format, le classeur en fait des nombres.
 */
export function tableauSelonLeFormat(
  lignes: LigneExport[],
  def: DefinitionDImport,
  decimales: number,
  niveaux: ReadonlyMap<string, ChampDImport["niveau"]>,
): { entete: string[]; lignes: Cellule[][] } {
  const valeur = (l: LigneExport, champ: string): Cellule => {
    const texte = (v: string): Cellule => ({ texte: v });
    switch (champ) {
      case "journal":
        return texte(l.journal);
      case "journal_libelle":
        return texte(l.journalLibelle);
      case "numero":
        return texte(l.cle ?? l.numero);
      case "date":
        return texte(dateSelon(l.dateEcriture, def.formatDate));
      case "piece":
        return texte(l.pieceRef ?? "");
      case "date_piece":
        return texte(dateSelon(l.pieceDate, def.formatDate));
      case "libelle":
        return texte(libelleDEcriture(l));
      case "compte":
        return texte(l.compte);
      case "compte_libelle":
        return texte(l.compteLibelle);
      case "tiers_num":
        return texte(l.tiersNum ?? "");
      case "tiers_lib":
        return texte((l.tiersNum && l.tiersLib) || "");
      case "libelle_ligne":
        return texte(l.ligneLibelle);
      case "debit":
        return { montant: dec(l.debit, decimales) };
      case "credit":
        return { montant: dec(l.credit, decimales) };
      case "code_taxe":
        return texte(l.taxCode ?? "");
      case "devise":
        return texte(l.devise);
      default:
        return texte("");
    }
  };
  const rangees: Cellule[][] = [];
  let precedente: string | null = null;
  for (const l of lignes) {
    const suite = def.ecritureUneFois && l.ecritureId === precedente;
    rangees.push(
      def.colonnes.map((c) =>
        suite && niveaux.get(c.champ) === "ecriture" ? { texte: "" } : valeur(l, c.champ),
      ),
    );
    precedente = l.ecritureId;
  }
  return { entete: def.entete ? def.colonnes.map((c) => c.entete) : [], lignes: rangees };
}

/** Le fichier texte d'un lot dans le format d'import du cabinet — voir `tableauSelonLeFormat`. */
export function formaterSelonLeFormat(
  lignes: LigneExport[],
  def: DefinitionDImport,
  decimales: number,
  niveaux: ReadonlyMap<string, ChampDImport["niveau"]>,
): string {
  const sep = SEPARATEURS[def.separateur];
  const tableau = tableauSelonLeFormat(lignes, def, decimales, niveaux);
  const champ = (c: Cellule) =>
    champDImport(
      "montant" in c ? (def.decimale === "," ? c.montant.replace(".", ",") : c.montant) : c.texte,
      sep,
    );
  const sortie: string[] = [];
  if (tableau.entete.length > 0)
    sortie.push(tableau.entete.map((e) => champDImport(e, sep)).join(sep));
  for (const r of tableau.lignes) sortie.push(r.map(champ).join(sep));
  return sortie.join(FIN_DE_LIGNE) + FIN_DE_LIGNE;
}

/** SHA-256 du contenu — texte en UTF-8, ou octets —, en hexadécimal : l'empreinte que le journal garde. */
export function empreinte(contenu: string | Uint8Array): string {
  const h = createHash("sha256");
  return (typeof contenu === "string" ? h.update(contenu, "utf8") : h.update(contenu)).digest(
    "hex",
  );
}

export function tailleEnOctets(contenu: string | Uint8Array): number {
  return typeof contenu === "string" ? Buffer.byteLength(contenu, "utf8") : contenu.byteLength;
}

/** Un nom de fichier ne garde que lettres et chiffres du nom qu'on lui donne. */
function radical(nom: string): string {
  return nom.normalize("NFD").replace(/[^A-Za-z0-9]+/g, "") || "export";
}

function estFormat(v: string): v is FormatExport {
  return (FORMATS_EXPORT as readonly string[]).includes(v);
}

/**
 * Un refus rédigé pour l'appelant.
 *
 * Il porte le code d'un refus — le même que nos déclencheurs — sans nom de
 * table ni de contrainte : `refusLisible` le reconnaît, et la route le rend
 * en 400 avec sa phrase. Un `Error` nu sortirait en « erreur interne », et
 * l'écran n'aurait rien à dire de plus.
 */
export class RefusExport extends Error {
  readonly code = "22023";
}

function versLigne(r: Record<string, unknown>): LigneExport {
  return {
    clientTenantId: r["client_tenant_id"] as string,
    clientNom: (r["client_nom"] as string) ?? "",
    clientLegalId: (r["client_legal_id"] as string | null) ?? null,
    ecritureId: r["ecriture_id"] as string,
    numero: r["numero"] as string,
    journal: r["journal"] as string,
    journalLibelle: (r["journal_libelle"] as string) ?? "",
    dateEcriture: r["date_ecriture"] as string,
    ordinal: Number(r["ordinal"]),
    compte: r["compte"] as string,
    compteLibelle: (r["compte_libelle"] as string) ?? "",
    pieceRef: (r["piece_ref"] as string | null) ?? null,
    pieceDate: r["piece_date"] as string,
    ecritureLibelle: (r["ecriture_libelle"] as string) ?? "",
    ligneLibelle: (r["ligne_libelle"] as string) ?? "",
    debit: String(r["debit"] ?? "0"),
    credit: String(r["credit"] ?? "0"),
    taxCode: (r["tax_code"] as string | null) ?? null,
    valideLe: (r["valide_le"] as string | null) ?? null,
    comptabiliseeLe: (r["comptabilisee_le"] as string | null) ?? null,
    devise: r["devise"] as string,
    deviseOrigine: (r["devise_origine"] as string | null) ?? null,
    montantOrigine: r["montant_origine"] == null ? null : String(r["montant_origine"]),
    tiersNum: (r["tiers_num"] as string | null) ?? null,
    tiersLib: (r["tiers_lib"] as string | null) ?? null,
  };
}

/** Ce qu'un export construit avant d'être journalisé — ou seulement mesuré. */
interface Construit {
  /** Du texte (CSV, TXT), ou les octets d'un classeur. */
  contenu: string | Uint8Array;
  lignes: number;
  nomDeFichier: string;
  typeMime: string;
  packId: string;
}

async function lignesDe(
  db: Requete,
  cabinetTenantId: string,
  clientTenantId: string | null,
  du: string,
  au: string,
): Promise<LigneExport[]> {
  const { rows } = await db.query(
    `select client_tenant_id, client_nom, client_legal_id, ecriture_id, numero, journal,
            journal_libelle, date_ecriture, ordinal, compte, compte_libelle, piece_ref,
            piece_date, ecriture_libelle, ligne_libelle, debit, credit, tax_code, valide_le,
            devise, tiers_num, tiers_lib, comptabilisee_le, devise_origine, montant_origine
       from public.export_lignes_lire($1, $2, $3, $4)`,
    [cabinetTenantId, clientTenantId, du, au],
  );
  const { rows: lettrees } = await db.query<{
    ecriture_id: string;
    ordinal: number;
    code: string;
    le: string;
  }>(
    `select ecriture_id, ordinal, code, lettre_le::text as le
       from public.export_lettrages_lire($1, $2, $3, $4)`,
    [cabinetTenantId, clientTenantId, du, au],
  );
  const lettrages = new Map(
    lettrees.map((l) => [`${l.ecriture_id}|${l.ordinal}`, { code: l.code, le: l.le }]),
  );
  return (rows as Record<string, unknown>[]).map((r) => {
    const l = versLigne(r);
    return { ...l, lettrage: lettrages.get(`${l.ecritureId}|${l.ordinal}`) ?? null };
  });
}

async function planDe(
  db: Requete,
  cabinetTenantId: string,
  packId: string,
): Promise<CompteExport[]> {
  const { rows } = await db.query(
    `select account_code, label, parent_code, account_class, 'pack' as origine
       from ref_accounts_v where pack_version_id = $2
     union all
     select account_code, label, parent_code, account_class, origine
       from plan_comptable_v where tenant_id = $1
     order by 1`,
    [cabinetTenantId, packId],
  );
  return (rows as Record<string, unknown>[]).map((r) => ({
    compte: r["account_code"] as string,
    libelle: (r["label"] as string) ?? "",
    parent: (r["parent_code"] as string | null) ?? null,
    classe: String(r["account_class"] ?? ""),
    origine: r["origine"] as string,
  }));
}

/** Ce que tout export lit avant d'écrire une ligne : qui exporte, quoi, à quelle précision. */
export interface ContexteDExport {
  cabinetNom: string;
  packId: string;
  deviseDuPack: string;
  decimales: number;
  /** Le radical du nom de fichier : le matricule du périmètre, à défaut son nom. */
  nomDuPerimetre: string;
}

/**
 * Le pack en vigueur pour la juridiction du cabinet donne la précision
 * monétaire et la devise de référence ; sans pack, on lève — un export sans
 * précision connue serait un chiffre inventé.
 */
export async function contexteDExport(
  db: Requete,
  cabinetTenantId: string,
  clientTenantId: string | null,
): Promise<ContexteDExport> {
  const { rows: orgs } = await db.query(
    `select id, name, legal_id, jurisdiction from organizations_v where id = any($1::uuid[])`,
    [clientTenantId ? [cabinetTenantId, clientTenantId] : [cabinetTenantId]],
  );
  const cabinet = (orgs as Record<string, unknown>[]).find((o) => o["id"] === cabinetTenantId);
  if (!cabinet) throw new RefusExport("refus.introuvable.cabinet");
  const client = clientTenantId
    ? ((orgs as Record<string, unknown>[]).find((o) => o["id"] === clientTenantId) ?? null)
    : null;
  if (clientTenantId && !client) throw new RefusExport("refus.introuvable.dossier");

  const pack = await referentiel.activePack(db, cabinet["jurisdiction"] as string);
  if (!pack) throw new RefusExport("refus.referentiel.pack_absent");
  const params = await referentiel.socleParams(db, pack.id);

  const perimetre = client ?? cabinet;
  return {
    cabinetNom: cabinet["name"] as string,
    packId: pack.id,
    deviseDuPack: pack.currency,
    decimales: params.moneyDecimals,
    nomDuPerimetre: radical(
      (perimetre["legal_id"] as string | null) ?? (perimetre["name"] as string),
    ),
  };
}

/** Le type d'un fichier CSV, tel que le navigateur le reçoit. */
export const TYPE_MIME_CSV = "text/csv;charset=utf-8";

/** Construit le fichier d'une période, à la précision du pack du cabinet. */
async function construire(
  db: Requete,
  cabinetTenantId: string,
  clientTenantId: string | null,
  du: string,
  au: string,
  format: string,
): Promise<Construit> {
  if (!estFormat(format)) throw new RefusExport("refus.export.format_absent");
  if (format === "fec" && !clientTenantId) {
    throw new RefusExport("refus.export.fec_par_dossier");
  }
  if (du > au) throw new RefusExport("refus.export.periode_a_l_envers");

  const ctx = await contexteDExport(db, cabinetTenantId, clientTenantId);

  if (format === "csv_plan") {
    const comptes = await planDe(db, cabinetTenantId, ctx.packId);
    return {
      contenu: formaterCsvPlan(comptes),
      lignes: comptes.length,
      nomDeFichier: `plan-comptable-${radical(ctx.cabinetNom)}-${dateFec(au)}.csv`,
      typeMime: TYPE_MIME_CSV,
      packId: ctx.packId,
    };
  }

  const lignes = await lignesDe(db, cabinetTenantId, clientTenantId, du, au);
  return fichierDesEcritures(format, lignes, ctx, du, au, null);
}

/**
 * Le fichier des écritures, dix-huit colonnes ou CSV, pour une période ou un lot : le même
 * moteur, seul le nom du fichier porte le numéro du lot.
 */
function fichierDesEcritures(
  format: "fec" | "csv_ecritures",
  lignes: LigneExport[],
  ctx: ContexteDExport,
  du: string,
  au: string,
  lot: number | null,
  classeur = false,
): Construit {
  const suffixe = suffixeDeLot(lot);
  if (format === "fec") {
    // Le fichier dix-huit colonnes a sa forme légale : il ne se remet pas en classeur.
    if (classeur) throw new RefusExport("refus.export.format_absent");
    return {
      contenu: formaterFec(lignes, ctx.decimales, ctx.deviseDuPack),
      lignes: lignes.length,
      nomDeFichier: `ecritures-18-colonnes-${ctx.nomDuPerimetre}-${dateFec(au)}${suffixe}.txt`,
      typeMime: "text/plain;charset=utf-8",
      packId: ctx.packId,
    };
  }
  const nom = `ecritures-${ctx.nomDuPerimetre}-${dateFec(du)}-${dateFec(au)}${suffixe}`;
  if (classeur)
    return {
      ...enClasseur(
        nom,
        COLONNES_CSV_ECRITURES,
        rangeesDesEcritures(lignes, ctx.decimales),
        au,
        lot,
      ),
      lignes: lignes.length,
      packId: ctx.packId,
    };
  return {
    contenu: formaterCsvEcritures(lignes, ctx.decimales),
    lignes: lignes.length,
    nomDeFichier: `${nom}.csv`,
    typeMime: TYPE_MIME_CSV,
    packId: ctx.packId,
  };
}

const suffixeDeLot = (lot: number | null) =>
  lot === null ? "" : `-lot-${String(lot).padStart(3, "0")}`;

/**
 * Un tableau en classeur Excel d'une feuille, nommée du lot. L'archive est datée de la fin de
 * la période, en UTC : le même lot redonne les mêmes octets, donc la même empreinte.
 */
function enClasseur(
  nom: string,
  entete: readonly string[],
  lignes: Cellule[][],
  au: string,
  lot: number | null,
): Pick<Construit, "contenu" | "nomDeFichier" | "typeMime"> {
  return {
    contenu: classeurXlsx(
      { nom: lot === null ? dateFec(au) : `lot-${String(lot).padStart(3, "0")}`, entete, lignes },
      new Date(`${au}T12:00:00Z`),
    ),
    nomDeFichier: `${nom}.xlsx`,
    typeMime: TYPE_MIME_XLSX,
  };
}

/** Un lot sorti en classeur se reconnaît à son fichier : il se refait en classeur. */
const estUnClasseur = (nomDeFichier: string | null) => nomDeFichier?.endsWith(".xlsx") === true;

/**
 * Le fichier d'un lot, dans le format qu'il a : l'un des deux fichiers, ou celui du logiciel ;
 * en texte, ou en classeur Excel (`classeur`) — les mêmes rangées.
 */
async function fichierDuLot(
  db: Requete,
  format: FormatDeLot,
  definition: DefinitionDImport | null,
  lignesDeMalica: LigneExport[],
  ctx: ContexteDExport,
  du: string,
  au: string,
  lot: number,
  traductions: Traductions | null,
  classeur: boolean,
): Promise<Construit> {
  if (format !== "format_d_import")
    return fichierDesEcritures(format, lignesDeMalica, ctx, du, au, lot, classeur);
  if (!definition) throw new RefusExport("refus.introuvable.format_d_import");
  const lignes = traductions
    ? await traduire(db, lignesDeMalica, traductions, lot)
    : lignesDeMalica;
  const { rows } = await db.query<{ code: string; niveau: ChampDImport["niveau"] }>(
    `select code, niveau from champs_d_import_v`,
  );
  const niveaux = new Map(rows.map((r) => [r.code, r.niveau]));
  const nom = `ecritures-${definition.logiciel}-${ctx.nomDuPerimetre}-${dateFec(au)}${suffixeDeLot(lot)}`;
  if (classeur) {
    const tableau = tableauSelonLeFormat(lignes, definition, ctx.decimales, niveaux);
    return {
      ...enClasseur(nom, tableau.entete, tableau.lignes, au, lot),
      lignes: lignes.length,
      packId: ctx.packId,
    };
  }
  const texte = definition.separateur === "," || definition.separateur === ";";
  return {
    contenu: formaterSelonLeFormat(lignes, definition, ctx.decimales, niveaux),
    lignes: lignes.length,
    nomDeFichier: `${nom}.${texte ? "csv" : "txt"}`,
    typeMime: texte ? TYPE_MIME_CSV : "text/plain;charset=utf-8",
    packId: ctx.packId,
  };
}

/**
 * Le contenu tel qu'il voyage jusqu'au navigateur : le texte tel quel, les octets d'un
 * classeur en base 64 (`base64`).
 */
function pourLeTransport(contenu: string | Uint8Array): { contenu: string; base64?: true } {
  return typeof contenu === "string"
    ? { contenu }
    : { contenu: Buffer.from(contenu).toString("base64"), base64: true };
}

/**
 * Les traductions qu'un lot fige : le logiciel du dossier, la version de son plan importé, et
 * pour chaque journal et compte de Malica son code dans le logiciel.
 */
export interface Traductions {
  logiciel: string;
  referentiel: string;
  journal: Record<string, string>;
  compte: Record<string, string>;
}

/** Ce que la base répond avant un lot : rien, un logiciel sans plan, ou les traductions. */
type TraductionsLues =
  | null
  | { logiciel: string; referentiel: null }
  | (Traductions & { manquants: Array<{ nature: string; code: string }> });

/** Un objet JSON écrit dans un ordre fixe : deux lectures de la même chose se comparent. */
function canonique(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonique).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonique((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

/**
 * Les lignes d'un lot dans les codes du logiciel : journal et compte traduits, avec les
 * libellés du plan importé, et chaque écriture numérotée dans le lot.
 */
async function traduire(
  db: Requete,
  lignes: LigneExport[],
  t: Traductions,
  lot: number,
): Promise<LigneExport[]> {
  const { rows } = await db.query<{ nature: string; code: string; libelle: string }>(
    `select nature, code, libelle from elements_des_referentiels_v where referentiel_id = $1`,
    [t.referentiel],
  );
  const libelle = new Map(rows.map((r) => [`${r.nature}:${r.code}`, r.libelle]));
  const rang = new Map<string, number>();
  return lignes.map((l) => {
    const journal = t.journal[l.journal];
    const compte = t.compte[l.compte];
    if (!journal || !compte) throw new RefusExport("refus.lot.code_non_traduit");
    if (!rang.has(l.ecritureId)) rang.set(l.ecritureId, rang.size + 1);
    return {
      ...l,
      journal,
      journalLibelle: libelle.get(`journal:${journal}`) ?? "",
      compte,
      compteLibelle: libelle.get(`compte:${compte}`) ?? "",
      cle: `${String(lot).padStart(3, "0")}-${String(rang.get(l.ecritureId)).padStart(4, "0")}`,
    };
  });
}

/** Les traductions d'un lot au format du logiciel, ou rien quand le dossier n'a pas de logiciel. */
async function traductionsDuLot(
  db: Requete,
  cabinetTenantId: string,
  clientTenantId: string,
  au: string,
  ecritures: readonly string[],
  definition: DefinitionDImport,
): Promise<Traductions | null> {
  const { rows } = await db.query<{ t: TraductionsLues }>(
    `select public.traductions_du_lot_lire($1, $2, $3, $4::uuid[]) as t`,
    [cabinetTenantId, clientTenantId, au, ecritures],
  );
  const t = rows[0]?.t ?? null;
  if (!t) return null;
  if (t.logiciel !== definition.logiciel) throw new RefusExport("refus.lot.format_du_logiciel");
  if (!t.referentiel) throw new RefusExport("refus.lot.plan_absent");
  if (t.manquants.length > 0) throw new RefusExport("refus.lot.code_non_traduit");
  const { manquants: _, ...traductions } = t;
  return traductions;
}

/** La définition qu'une ligne de la base porte (`to_jsonb` d'un format), en camelCase. */
function definitionDe(r: Record<string, unknown> | null): DefinitionDImport | null {
  if (!r) return null;
  return {
    libelle: r["libelle"] as string,
    logiciel: r["logiciel"] as DefinitionDImport["logiciel"],
    separateur: r["separateur"] as DefinitionDImport["separateur"],
    decimale: r["decimale"] as DefinitionDImport["decimale"],
    formatDate: r["format_date"] as DefinitionDImport["formatDate"],
    entete: Boolean(r["entete"]),
    ecritureUneFois: Boolean(r["ecriture_une_fois"]),
    colonnes: r["colonnes"] as DefinitionDImport["colonnes"],
    colonnesDesContacts:
      (r["colonnes_des_contacts"] as DefinitionDImport["colonnesDesContacts"] | undefined) ?? null,
  };
}

/** Un format du cabinet, et l'instant de sa dernière modification tel que la porte le fige. */
async function formatDuCabinet(db: Requete, cabinetTenantId: string, id: string) {
  const { rows } = await db.query<Record<string, unknown> & { modifie: string }>(
    `select libelle, logiciel, separateur, decimale, format_date, entete, ecriture_une_fois,
            colonnes, colonnes_des_contacts, to_jsonb(modifie_le) #>> '{}' as modifie
       from formats_d_import_v where id = $1 and tenant_id = $2`,
    [id, cabinetTenantId],
  );
  const r = rows[0];
  if (!r) throw new RefusExport("refus.introuvable.format_d_import");
  return { definition: definitionDe(r)!, modifieLe: r.modifie };
}

/** Les lignes des seules écritures d'un lot, dans l'ordre du fichier de la période. */
async function lignesDuLot(
  db: Requete,
  cabinetTenantId: string,
  clientTenantId: string,
  du: string,
  au: string,
  ecritures: readonly string[],
): Promise<LigneExport[]> {
  const voulues = new Set(ecritures);
  const lignes = (await lignesDe(db, cabinetTenantId, clientTenantId, du, au)).filter((l) =>
    voulues.has(l.ecritureId),
  );
  if (new Set(lignes.map((l) => l.ecritureId)).size !== voulues.size)
    throw Object.assign(new Error("refus.introuvable.ecriture"), { code: "42501" });
  return lignes;
}

/**
 * Le fichier des contacts d'un lot, en tableau : les colonnes que l'équipe a décrites dans le
 * format d'import, sinon celles que le logiciel attend (lues en base), puis un tiers par ligne,
 * par nom. Le compte d'un tiers est celui de sa première ligne, dans les codes que portent les
 * lignes reçues. `null` quand ni le format ni le logiciel ne décrivent de contacts.
 */
export async function contactsDesLignes(
  db: Requete,
  logiciel: string | null,
  definition: DefinitionDImport | null,
  lignes: readonly LigneExport[],
): Promise<{ entete: string[]; lignes: string[][] } | null> {
  if (!logiciel) return null;
  type Colonne = { entete: string; champ: string; valeur: string | null };
  const colonnes: Colonne[] = definition?.colonnesDesContacts?.length
    ? definition.colonnesDesContacts.map((c) => ({ ...c, valeur: null }))
    : (
        await db.query<Colonne>(
          `select entete, champ, valeur from colonnes_des_contacts_v where logiciel = $1
            order by rang`,
          [logiciel],
        )
      ).rows;
  if (colonnes.length === 0) return null;
  const tiers = new Map<string, { nom: string; matricule: string; compte: string }>();
  for (const l of lignes) {
    if (!l.tiersNum) continue;
    const connu = tiers.get(l.tiersNum);
    if (connu) {
      // Une autre pièce du même tiers peut dire le nom que la première taisait.
      connu.nom ||= l.tiersLib ?? "";
      continue;
    }
    tiers.set(l.tiersNum, {
      nom: l.tiersLib ?? "",
      matricule: l.tiersNum,
      compte: l.compte,
    });
  }
  const valeur = (t: { nom: string; matricule: string; compte: string }, c: Colonne) => {
    switch (c.champ) {
      case "fixe":
        return c.valeur ?? "";
      case "nom":
      case "tiers_lib":
        return t.nom;
      case "matricule":
      case "tiers_num":
        return t.matricule;
      case "compte":
        return t.compte;
      default:
        return "";
    }
  };
  return {
    entete:
      definition?.colonnesDesContacts?.length && !definition.entete
        ? []
        : colonnes.map((c) => c.entete),
    lignes: [...tiers.values()]
      .sort((a, b) => a.nom.localeCompare(b.nom) || a.matricule.localeCompare(b.matricule))
      .map((t) => colonnes.map((c) => valeur(t, c))),
  };
}

/** Les lignes que l'aperçu montre avant le lot ; le reste se compte. */
const LIGNES_D_APERCU = 8;

const FORMATS_DE_LOT = [
  "fec",
  "csv_ecritures",
  "format_d_import",
] as const satisfies readonly FormatDeLot[];
function estFormatDeLot(v: string): v is FormatDeLot {
  return (FORMATS_DE_LOT as readonly string[]).includes(v);
}

export const exports = {
  /**
   * Les exercices exportables : ceux qui portent des écritures, plus celui
   * en cours. Les bornes viennent de la clôture inscrite sur la fiche du
   * dossier ; à défaut, l'année civile — et le drapeau le dit.
   */
  async exercices(db: Requete, cabinetTenantId: string, clientTenantId: string | null) {
    const { rows } = await db.query<{
      r: Array<{
        exercice: number;
        du: string;
        au: string;
        clos: boolean;
        clotureConnue: boolean;
        ecritures: number | string;
      }>;
    }>(`select public.export_exercices_lire($1, $2) as r`, [cabinetTenantId, clientTenantId]);
    return (rows[0]?.r ?? []).map((e) => ({
      exercice: Number(e.exercice),
      du: e.du,
      au: e.au,
      clos: Boolean(e.clos),
      clotureConnue: Boolean(e.clotureConnue),
      ecritures: Number(e.ecritures),
    }));
  },

  /** La taille réelle du fichier qui serait produit — calculée sur le contenu, rien d'estimé. */
  async estimer(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string | null,
    du: string,
    au: string,
    format: string,
  ): Promise<{ lignes: number; taille: number }> {
    const c = await construire(db, cabinetTenantId, clientTenantId, du, au, format);
    return { lignes: c.lignes, taille: tailleEnOctets(c.contenu) };
  },

  /**
   * Produit le fichier, le journalise (table append-only et journal d'audit)
   * et rend son contenu : le navigateur en fait un téléchargement.
   */
  async generer(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string | null,
    du: string,
    au: string,
    format: string,
  ) {
    const c = await construire(db, cabinetTenantId, clientTenantId, du, au, format);
    const taille = tailleEnOctets(c.contenu);
    const sha = empreinte(c.contenu);
    const { rows } = await db.query<{ id: string }>(
      `select public.export_journaliser($1, $2, $3, $4, $5, $6, $7, $8, $9) as id`,
      [cabinetTenantId, clientTenantId, format, du, au, c.lignes, taille, sha, c.packId],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error("export.non_journalise");
    return {
      id,
      ...pourLeTransport(c.contenu),
      nomDeFichier: c.nomDeFichier,
      typeMime: c.typeMime,
      taille,
      lignes: c.lignes,
      empreinte: sha,
    };
  },

  /**
   * Les derniers exports du cabinet, avec le dossier et l'auteur — ceux des
   * exercices comme ceux du journal du jour : un seul relevé de ce qui est
   * sorti du cabinet.
   */
  async historique(db: Requete, cabinetTenantId: string) {
    const { rows } = await db.query(
      `select x.id, x.client_tenant_id, o.name as client_nom, x.format, x.du, x.au, x.lignes,
              x.taille_octets, x.empreinte, x.created_at, x.numero, m.email as auteur
         from exports_v x
         left join organizations_v o on o.id = x.client_tenant_id
         left join cabinet_members_v m on m.user_id = x.created_by and m.tenant_id = x.tenant_id
        where x.tenant_id = $1
        order by x.created_at desc
        limit 20`,
      [cabinetTenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      clientTenantId: (r["client_tenant_id"] as string | null) ?? null,
      clientNom: (r["client_nom"] as string | null) ?? null,
      format: r["format"] as ExportRecent["format"],
      du: r["du"] as string,
      au: r["au"] as string,
      lignes: Number(r["lignes"]),
      taille: Number(r["taille_octets"]),
      empreinte: r["empreinte"] as string,
      numero: r["numero"] == null ? null : Number(r["numero"]),
      auteur: (r["auteur"] as string | null) ?? null,
      createdAt: r["created_at"] as string,
    }));
  },

  async ecrituresALexporter(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string,
    du: string,
    au: string,
  ): Promise<EcritureALExporter[]> {
    if (du > au) throw new RefusExport("refus.export.periode_a_l_envers");
    const ctx = await contexteDExport(db, cabinetTenantId, clientTenantId);
    const lignes = await lignesDe(db, cabinetTenantId, clientTenantId, du, au);
    const { rows: lots } = await db.query<{
      ecriture_id: string;
      numero: number;
      accepte: boolean | null;
      motif: string | null;
    }>(
      `select ecriture_id, numero, accepte, motif from ecritures_exportees_v
        where tenant_id = $1 and ecriture_id = any($2::uuid[])`,
      [cabinetTenantId, [...new Set(lignes.map((l) => l.ecritureId))]],
    );
    const lotDe = new Map(lots.map((l) => [l.ecriture_id, l]));
    const parEcriture = new Map<string, LigneExport[]>();
    for (const l of lignes)
      parEcriture.set(l.ecritureId, [...(parEcriture.get(l.ecritureId) ?? []), l]);
    return [...parEcriture.values()].map((ls) => {
      const e = ls[0]!;
      const lot = lotDe.get(e.ecritureId);
      return {
        id: e.ecritureId,
        journal: e.journal,
        numero: e.numero,
        date: e.dateEcriture,
        libelle: libelleDEcriture(e),
        pieceRef: e.pieceRef,
        montant: sommeDecimale(
          ls.map((l) => dec(l.debit, ctx.decimales)),
          ctx.decimales,
        ),
        devise: e.devise,
        lot: lot ? Number(lot.numero) : null,
        acceptee: lot?.accepte ?? null,
        motif: lot?.motif ?? null,
      };
    });
  },

  async constats(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string,
    du: string,
    au: string,
  ): Promise<ConstatsDExport> {
    if (du > au) throw new RefusExport("refus.export.periode_a_l_envers");
    const { rows } = await db.query<{ r: ConstatsDExport }>(
      `select public.export_constats_lire($1, $2, $3, $4) as r`,
      [cabinetTenantId, clientTenantId, du, au],
    );
    return rows[0]!.r;
  },

  async genererLot(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string,
    du: string,
    au: string,
    format: string,
    ecritures: string[],
    formatDImportId: string | null = null,
    classeur = false,
  ) {
    if (!estFormatDeLot(format)) throw new RefusExport("refus.export.format_absent");
    if ((format === "format_d_import") !== (formatDImportId !== null))
      throw new RefusExport("refus.export.format_absent");
    if (du > au) throw new RefusExport("refus.export.periode_a_l_envers");
    const ctx = await contexteDExport(db, cabinetTenantId, clientTenantId);
    const lignes = await lignesDuLot(db, cabinetTenantId, clientTenantId, du, au, ecritures);
    const format_ = formatDImportId
      ? await formatDuCabinet(db, cabinetTenantId, formatDImportId)
      : null;
    // Le numéro se lit d'abord pour nommer le fichier ; la porte le reprend sous verrou et
    // refuse tout écart (deux lots simultanés : le second se relance).
    const { rows: suivant } = await db.query<{ n: number }>(
      `select coalesce(max(numero), 0) + 1 as n from lots_d_ecritures_v where tenant_id = $1`,
      [cabinetTenantId],
    );
    const attendu = Number(suivant[0]!.n);
    const traductions = format_
      ? await traductionsDuLot(
          db,
          cabinetTenantId,
          clientTenantId,
          au,
          ecritures,
          format_.definition,
        )
      : null;
    const c = await fichierDuLot(
      db,
      format,
      format_?.definition ?? null,
      lignes,
      ctx,
      du,
      au,
      attendu,
      traductions,
      classeur === true,
    );
    const taille = tailleEnOctets(c.contenu);
    const sha = empreinte(c.contenu);
    const { rows } = await db.query<{
      r: {
        lot: string;
        export: string;
        numero: number;
        definition: Record<string, unknown> | null;
        traductions: Traductions | null;
      };
    }>(
      `select public.lot_ecritures_generer($1, $2, $3, $4, $5::uuid[], $6, $7, $8, $9, $10, $11,
                                           $12, $13) as r`,
      [
        cabinetTenantId,
        clientTenantId,
        format,
        formatDImportId,
        ecritures,
        du,
        au,
        c.lignes,
        taille,
        sha,
        c.packId,
        c.nomDeFichier,
        c.typeMime,
      ],
    );
    const r = rows[0]!.r;
    if (r.numero !== attendu) throw new RefusExport("refus.lot.numero_pris");
    // Le fichier est fait de la définition lue plus haut ; la porte fige celle qu'elle lit sous
    // verrou. Un format modifié entre les deux laisserait un lot qui ne se retélécharge pas
    // identique : on refuse, la transaction s'annule.
    if (format_ && r.definition?.["modifie_le"] !== format_.modifieLe)
      throw new RefusExport("refus.lot.format_modifie");
    // Même garde pour les codes : un choix fait entre la lecture et la porte se refuse.
    if (canonique(r.traductions ?? null) !== canonique(traductions))
      throw new RefusExport("refus.lot.traductions_modifiees");
    return {
      id: r.export,
      ...pourLeTransport(c.contenu),
      nomDeFichier: c.nomDeFichier,
      typeMime: c.typeMime,
      taille,
      lignes: c.lignes,
      empreinte: sha,
      numero: r.numero,
      lot: r.lot,
    };
  },

  /**
   * Ce que le lot sortirait, sans rien inscrire : ses premières lignes dans les codes du
   * logiciel, ses contacts, et les contrôles qu'on lit avant d'exporter (débit = crédit, codes
   * traduits, numéros uniques). Un code non traduit ne refuse pas l'aperçu : il s'y compte, et
   * c'est le lot qui le refusera.
   */
  async apercuDuLot(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string,
    du: string,
    au: string,
    format: string,
    ecritures: string[],
    formatDImportId: string | null = null,
  ): Promise<ApercuDeLot> {
    if (!estFormatDeLot(format)) throw new RefusExport("refus.export.format_absent");
    if ((format === "format_d_import") !== (formatDImportId !== null))
      throw new RefusExport("refus.export.format_absent");
    if (du > au) throw new RefusExport("refus.export.periode_a_l_envers");
    const ctx = await contexteDExport(db, cabinetTenantId, clientTenantId);
    const lignes = await lignesDuLot(db, cabinetTenantId, clientTenantId, du, au, ecritures);
    const format_ = formatDImportId
      ? await formatDuCabinet(db, cabinetTenantId, formatDImportId)
      : null;
    const { rows: suivant } = await db.query<{ n: number }>(
      `select coalesce(max(numero), 0) + 1 as n from lots_d_ecritures_v where tenant_id = $1`,
      [cabinetTenantId],
    );
    const numero = Number(suivant[0]!.n);
    const lues = format_
      ? ((
          await db.query<{ t: TraductionsLues }>(
            `select public.traductions_du_lot_lire($1, $2, $3, $4::uuid[]) as t`,
            [cabinetTenantId, clientTenantId, au, ecritures],
          )
        ).rows[0]?.t ?? null)
      : null;
    const logiciel = format_?.definition.logiciel ?? null;
    const autreLogiciel = lues !== null && logiciel !== null && lues.logiciel !== logiciel;
    const planAbsent = lues !== null && lues.referentiel === null;
    const manquants = lues && lues.referentiel !== null ? lues.manquants.length : 0;
    // Les lignes dans les codes du logiciel quand tout se traduit ; sinon celles de Malica.
    const traduites =
      lues && lues.referentiel !== null && manquants === 0 && !autreLogiciel
        ? await traduire(db, lignes, lues, numero)
        : lignes;
    const debit = sommeDecimale(
      lignes.map((l) => dec(l.debit, ctx.decimales)),
      ctx.decimales,
    );
    const credit = sommeDecimale(
      lignes.map((l) => dec(l.credit, ctx.decimales)),
      ctx.decimales,
    );
    const cles = traduites.map((l) => l.cle ?? l.numero);
    const parEcriture = new Map<string, string>();
    for (const [i, l] of traduites.entries()) parEcriture.set(l.ecritureId, cles[i]!);
    const contacts = await contactsDesLignes(db, logiciel, format_?.definition ?? null, traduites);
    return {
      numero,
      logiciel,
      ecritures: parEcriture.size,
      lignes: traduites.length,
      apercu: traduites.slice(0, LIGNES_D_APERCU).map((l, i) => ({
        journal: l.journal,
        date: l.dateEcriture,
        reference: cles[i]!,
        partenaire: l.tiersLib ?? "",
        compte: l.compte,
        libelle: l.ligneLibelle || l.ecritureLibelle,
        debit: Number(l.debit) === 0 ? "" : dec(l.debit, ctx.decimales),
        credit: Number(l.credit) === 0 ? "" : dec(l.credit, ctx.decimales),
      })),
      contacts: contacts
        ? {
            entete: contacts.entete,
            apercu: contacts.lignes.slice(0, LIGNES_D_APERCU),
            total: contacts.lignes.length,
          }
        : null,
      controles: {
        equilibre: debit === credit,
        debit,
        credit,
        codesManquants: manquants,
        planAbsent,
        autreLogiciel,
        // Un numéro par écriture, aucun deux fois : ce que le logiciel exige à l'import.
        uniques: new Set(parEcriture.values()).size === parEcriture.size,
      },
      nonRevues: new Set(lignes.filter((l) => !l.valideLe).map((l) => l.ecritureId)).size,
    };
  },

  async lots(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string,
  ): Promise<LotDEcritures[]> {
    const { rows } = await db.query<Record<string, unknown>>(
      `select id, numero, format, du::text as du, au::text as au, nombre, ecritures, lignes,
              empreinte,
              nom_de_fichier, par_nom, cree_le, statut, acceptees, rejetees,
              definition ->> 'libelle' as format_d_import, logiciel, version_du_plan,
              logiciel is not null
                and (jsonb_typeof(definition -> 'colonnes_des_contacts') = 'array'
                     or exists (select 1 from colonnes_des_contacts_v c
                                 where c.logiciel = l.logiciel)) as contacts
         from lots_d_ecritures_v l
        where tenant_id = $1 and client_tenant_id = $2
        order by numero desc`,
      [cabinetTenantId, clientTenantId],
    );
    return rows.map((r) => ({
      id: r["id"] as string,
      numero: Number(r["numero"]),
      format: r["format"] as FormatDeLot,
      formatDImport: (r["format_d_import"] as string | null) ?? null,
      du: r["du"] as string,
      au: r["au"] as string,
      ecritures: Number(r["nombre"]),
      ids: r["ecritures"] as string[],
      lignes: Number(r["lignes"]),
      empreinte: r["empreinte"] as string,
      nomDeFichier: (r["nom_de_fichier"] as string | null) ?? null,
      parNom: (r["par_nom"] as string | null) ?? null,
      creeLe: new Date(r["cree_le"] as string).toISOString(),
      statut: r["statut"] as LotDEcritures["statut"],
      acceptees: r["acceptees"] == null ? null : Number(r["acceptees"]),
      rejetees: r["rejetees"] == null ? null : Number(r["rejetees"]),
      logiciel: (r["logiciel"] as string | null) ?? null,
      versionDuPlan: r["version_du_plan"] == null ? null : Number(r["version_du_plan"]),
      contacts: r["contacts"] === true,
    }));
  },

  async retelechargerLot(db: Requete, cabinetTenantId: string, lotId: string) {
    const { rows } = await db.query<{
      client_tenant_id: string;
      numero: number;
      format: string;
      du: string;
      au: string;
      ecritures: string[];
      empreinte: string;
      export_id: string;
      definition: Record<string, unknown> | null;
      traductions: Traductions | null;
      nom_de_fichier: string | null;
      numeros_definitifs: boolean;
    }>(
      `select client_tenant_id, numero, format, du::text as du, au::text as au, ecritures,
              empreinte, export_id, definition, traductions, nom_de_fichier, numeros_definitifs
         from lots_d_ecritures_v where id = $1 and tenant_id = $2`,
      [lotId, cabinetTenantId],
    );
    const lot = rows[0];
    if (!lot || !estFormatDeLot(lot.format)) throw new RefusExport("refus.introuvable.lot");
    const ctx = await contexteDExport(db, cabinetTenantId, lot.client_tenant_id);
    const lignes = await lignesDuLot(
      db,
      cabinetTenantId,
      lot.client_tenant_id,
      lot.du,
      lot.au,
      lot.ecritures,
    );
    const c = await fichierDuLot(
      db,
      lot.format,
      definitionDe(lot.definition),
      lignes,
      ctx,
      lot.du,
      lot.au,
      Number(lot.numero),
      lot.traductions,
      estUnClasseur(lot.nom_de_fichier),
    );
    const sha = empreinte(c.contenu);
    return {
      id: lot.export_id,
      ...pourLeTransport(c.contenu),
      nomDeFichier: c.nomDeFichier,
      typeMime: c.typeMime,
      taille: tailleEnOctets(c.contenu),
      lignes: c.lignes,
      empreinte: sha,
      identique: sha === lot.empreinte,
      // Un lot dans les codes d'un logiciel numérote ses écritures lui-même (« 042-0001 »).
      ancienneNumerotation: !lot.numeros_definitifs && lot.traductions === null,
    };
  },

  async formatsDImport(db: Requete, cabinetTenantId: string): Promise<FormatDImport[]> {
    const { rows } = await db.query<Record<string, unknown>>(
      `select id, libelle, logiciel, separateur, decimale, format_date, entete,
              ecriture_une_fois, colonnes, colonnes_des_contacts
         from formats_d_import_v where tenant_id = $1 order by libelle, id`,
      [cabinetTenantId],
    );
    return rows.map((r) => ({ id: r["id"] as string, ...definitionDe(r)! }));
  },

  async champsDImport(db: Requete, locale: string): Promise<ChampDImport[]> {
    const { rows } = await db.query<ChampDImport>(
      `select c.code, c.niveau, c.pour_les_contacts as contacts,
              coalesce(l.value, f.value, c.code) as libelle
         from champs_d_import_v c
         left join ref_labels_v l on l.ns = 'champ_d_import' and l.key = c.code and l.locale = $1
         left join ref_labels_v f on f.ns = 'champ_d_import' and f.key = c.code and f.locale = 'fr'
        order by c.rang`,
      [locale],
    );
    return rows;
  },

  async enregistrerFormatDImport(
    db: Requete,
    cabinetTenantId: string,
    format: Omit<FormatDImport, "id"> & { id: string | null },
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `select public.format_d_import_enregistrer($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb,
                                                 $11::jsonb) as id`,
      [
        cabinetTenantId,
        format.id,
        format.libelle,
        format.logiciel,
        format.separateur,
        format.decimale,
        format.formatDate,
        format.entete,
        format.ecritureUneFois,
        JSON.stringify(format.colonnes.map((c) => ({ entete: c.entete, champ: c.champ }))),
        format.colonnesDesContacts && format.colonnesDesContacts.length > 0
          ? JSON.stringify(
              format.colonnesDesContacts.map((c) => ({ entete: c.entete, champ: c.champ })),
            )
          : null,
      ],
    );
    return rows[0]!.id;
  },

  async archiverFormatDImport(db: Requete, id: string): Promise<void> {
    await db.query(`select public.format_d_import_archiver($1)`, [id]);
  },

  async confirmerImport(db: Requete, lotId: string, rejetees: string[], motif: string | null) {
    const { rows } = await db.query<{ r: { deja: boolean } }>(
      `select public.lot_import_confirmer($1, $2::uuid[], $3) as r`,
      [lotId, rejetees, motif],
    );
    return { deja: rows[0]!.r.deja };
  },

  /**
   * Les contacts d'un lot traduit pour un logiciel : un par tiers de ses lignes, dans les
   * colonnes que ce logiciel importe (`ref.colonnes_des_contacts`) et le séparateur du lot.
   */
  async contactsDuLot(db: Requete, cabinetTenantId: string, lotId: string) {
    const { rows } = await db.query<{
      client_tenant_id: string;
      numero: number;
      du: string;
      au: string;
      ecritures: string[];
      logiciel: string | null;
      definition: Record<string, unknown> | null;
      nom_de_fichier: string | null;
      traductions: Traductions | null;
    }>(
      `select client_tenant_id, numero, du::text as du, au::text as au, ecritures, logiciel,
              definition, nom_de_fichier, traductions
         from lots_d_ecritures_v where id = $1 and tenant_id = $2`,
      [lotId, cabinetTenantId],
    );
    const lot = rows[0];
    const definition = definitionDe(lot?.definition ?? null);
    if (!lot || !definition) throw new RefusExport("refus.introuvable.lot");
    const ctx = await contexteDExport(db, cabinetTenantId, lot.client_tenant_id);
    const lignes = await lignesDuLot(
      db,
      cabinetTenantId,
      lot.client_tenant_id,
      lot.du,
      lot.au,
      lot.ecritures,
    );
    // Le compte d'un contact se lit dans les codes que le lot a figés.
    const traduites = lot.traductions
      ? await traduire(db, lignes, lot.traductions, Number(lot.numero))
      : lignes;
    const tableau = await contactsDesLignes(db, lot.logiciel, definition, traduites);
    if (!tableau) throw new RefusExport("refus.lot.contacts_absents");
    const nom = `contacts-${lot.logiciel}-${ctx.nomDuPerimetre}${suffixeDeLot(Number(lot.numero))}`;
    // Les contacts suivent le fichier des écritures : un lot en classeur les remet en classeur.
    const c = estUnClasseur(lot.nom_de_fichier)
      ? enClasseur(
          nom,
          tableau.entete,
          tableau.lignes.map((r) => r.map((texte) => ({ texte }))),
          lot.au,
          Number(lot.numero),
        )
      : (() => {
          const sep = SEPARATEURS[definition.separateur];
          const texte = definition.separateur === "," || definition.separateur === ";";
          return {
            contenu:
              [...(tableau.entete.length > 0 ? [tableau.entete] : []), ...tableau.lignes]
                .map((ligne) => ligne.map((v) => champDImport(v, sep)).join(sep))
                .join(FIN_DE_LIGNE) + FIN_DE_LIGNE,
            nomDeFichier: `${nom}.${texte ? "csv" : "txt"}`,
            typeMime: texte ? TYPE_MIME_CSV : "text/plain;charset=utf-8",
          };
        })();
    return {
      id: lotId,
      ...pourLeTransport(c.contenu),
      nomDeFichier: c.nomDeFichier,
      typeMime: c.typeMime,
      taille: tailleEnOctets(c.contenu),
      lignes: tableau.lignes.length,
      empreinte: empreinte(c.contenu),
    };
  },

  /** Le logiciel de chaque dossier suivi, au jour dit (`null` : pas encore choisi). */
  async logicielsDesDossiers(
    db: Requete,
    cabinetTenantId: string,
    jour: string,
  ): Promise<LogicielDuDossier[]> {
    const { rows } = await db.query<{ r: LogicielDuDossier[] }>(
      `select public.logiciels_des_dossiers_lire($1, $2) as r`,
      [cabinetTenantId, jour],
    );
    return rows[0]?.r ?? [];
  },

  async logicielsComptables(db: Requete, locale: string): Promise<LogicielComptable[]> {
    const { rows } = await db.query<LogicielComptable>(
      `select c.code, c.contacts, coalesce(l.value, f.value, c.code) as libelle
         from logiciels_comptables_v c
         left join ref_labels_v l on l.ns = 'logiciel_comptable' and l.key = c.code and l.locale = $1
         left join ref_labels_v f on f.ns = 'logiciel_comptable' and f.key = c.code and f.locale = 'fr'
        order by c.rang`,
      [locale],
    );
    return rows;
  },

  async naturesDeJournal(
    db: Requete,
    locale: string,
  ): Promise<Array<{ code: string; libelle: string }>> {
    const { rows } = await db.query<{ code: string; libelle: string }>(
      `select f.key as code, coalesce(l.value, f.value) as libelle
         from ref_labels_v f
         left join ref_labels_v l on l.ns = f.ns and l.key = f.key and l.locale = $1
        where f.ns = 'nature_de_journal' and f.locale = 'fr'
        order by f.key`,
      [locale],
    );
    return rows;
  },

  async planDuLogiciel(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string | null,
    jour: string,
  ): Promise<PlanDuLogiciel> {
    const { rows } = await db.query<{ p: PlanDuLogiciel }>(
      `select public.plan_du_logiciel_lire($1, $2, $3) as p`,
      [cabinetTenantId, clientTenantId, jour],
    );
    const p = rows[0]!.p;
    return {
      ...p,
      choix: p.choix.map((c) => ({ ...c, creeLe: new Date(c.creeLe).toISOString() })),
      referentiel: p.referentiel
        ? { ...p.referentiel, creeLe: new Date(p.referentiel.creeLe).toISOString() }
        : null,
    };
  },

  async choisirLeLogiciel(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string | null,
    logiciel: string | null,
    effetLe: string,
  ): Promise<void> {
    await db.query(`select public.logiciel_choisir($1, $2, $3, $4)`, [
      cabinetTenantId,
      clientTenantId,
      logiciel,
      effetLe,
    ]);
  },

  async importerLePlan(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string | null,
    nature: "compte" | "journal" | null,
    nomDeFichier: string,
    contenuBase64: string,
  ): Promise<PlanImporte> {
    const octets = new Uint8Array(Buffer.from(contenuBase64, "base64"));
    const elements = lirePlan(nomDeFichier, octets);
    const { rows } = await db.query<{ r: PlanImporte }>(
      `select public.referentiel_importer($1, $2, $3, $4::jsonb, $5, $6) as r`,
      [
        cabinetTenantId,
        clientTenantId,
        nature ?? natureDuPlan(elements),
        JSON.stringify(elements),
        nomDeFichier.slice(0, 200),
        empreinte(octets),
      ],
    );
    const r = rows[0]!.r;
    return { ...r, creeLe: new Date(r.creeLe).toISOString() };
  },

  async codesDuLogiciel(
    db: Requete,
    referentielId: string,
    nature: "compte" | "journal",
  ): Promise<CodeDuLogiciel[]> {
    const { rows } = await db.query<CodeDuLogiciel>(
      `select code, libelle from elements_des_referentiels_v
        where referentiel_id = $1 and nature = $2 order by code`,
      [referentielId, nature],
    );
    return rows;
  },

  async choisirUnCode(
    db: Requete,
    referentielId: string,
    nature: "compte" | "journal",
    codeMalica: string,
    codeLogiciel: string,
  ): Promise<void> {
    await db.query(`select public.correspondance_choisir($1, $2, $3, $4)`, [
      referentielId,
      nature,
      codeMalica,
      codeLogiciel,
    ]);
  },
};
