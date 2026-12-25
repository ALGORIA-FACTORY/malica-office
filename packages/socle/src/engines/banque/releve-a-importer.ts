/**
 * Les lignes qu'un relevé LU propose à l'import bancaire — désignation déterministe.
 *
 * Arbitrage du dirigeant (19 décembre 2026) : seul un relevé fermé et prouvé se propose à
 * l'import, après confirmation humaine, avec une clé d'idempotence par la porte existante
 * (`banque_lignes_importer`). Un relevé partiel se montre, il ne s'importe pas.
 *
 * Ce module ne juge pas la lecture : le solveur du relevé l'a fait (P01 fermeture, P03 solde
 * progressif…) et a posé ses statuts. Il en tire la conséquence, sans rien deviner :
 *
 *   - IMPORTABLE seulement quand les deux soldes et le montant de chaque ligne sont « prouve »
 *     et qu'aucun champ n'est « signale » (une lecture tronquée ne prouve rien : le solveur la
 *     rend « signale », elle ne s'importe donc pas) ;
 *   - chaque ligne a une date, un libellé et UN seul montant (débit ou crédit) : un débit sort
 *     (montant négatif), un crédit entre — comme l'import CSV et le lettrage le lisent ;
 *   - les codes des champs viennent de la preuve « un seul sens » de la grille (P12,
 *     `ref.grille_preuves`) : aucun code de champ n'est écrit ici (R4).
 *
 * Module pur : aucune base, aucun réseau. Les montants restent des chaînes décimales.
 */
import { depuisUniteMineure } from "../../somme-decimale.ts";

/** Un champ lu de la dernière lecture (`capture.champs_lus`), tel que la base le garde. */
export interface ChampLuDuReleve {
  champ: string;
  rang: number | null;
  /** Les montants sont en unités mineures de la devise (le solveur les écrit ainsi). */
  valeur: string | null;
  statut: string | null;
}

/** Les codes des champs du relevé, tels que la preuve P12 de la grille les nomme. */
export interface StructureDuReleve {
  lignes: Readonly<Record<string, string>>;
  soldes: Readonly<Record<string, string>>;
  en_tete: Readonly<Record<string, string>>;
  totaux?: Readonly<Record<string, string>>;
  /** Les bornes de la période du relevé (`debut`, `fin`) : toute date d'opération y tombe (P07). */
  periode?: Readonly<Record<string, string>>;
}

export interface LigneAImporter {
  rang: number;
  at: string;
  label: string;
  /** Décimal signé à la précision de la devise : négatif pour un débit. */
  montant: string;
  reference: string | null;
}

export type MotifDeRefus =
  "pas_un_releve" | "solde_non_prouve" | "ligne_signalee" | "ligne_incomplete" | "aucune_ligne";

export type ReleveAImporter =
  | { importable: true; rib: string | null; lignes: LigneAImporter[] }
  | { importable: false; motif: MotifDeRefus; rang: number | null; rib: string | null };

const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/u;
const ENTIER = /^-?\d+$/u;

/**
 * Le relevé lu, et s'il se propose à l'import.
 *
 * `corrige` : une personne a corrigé la lecture, et `rejugerLeReleve` a refait les sommes. Seul ce
 * qui entre dans une somme bloque alors l'import ; un RIB que le lecteur doutait d'avoir bien lu ne
 * désigne aucun compte (la personne le choisit) au lieu d'arrêter le relevé.
 */
export function releveAImporter(
  champs: readonly ChampLuDuReleve[],
  s: StructureDuReleve,
  decimales: number,
  corrige = false,
): ReleveAImporter {
  const code = (groupe: Readonly<Record<string, string>>, role: string): string | null =>
    groupe[role] ?? null;
  const tete = (c: string | null) =>
    c === null ? undefined : champs.find((x) => x.rang === null && x.champ === c);
  const ribBrut = tete(code(s.en_tete, "rib"));
  const ribLu = corrige && ribBrut?.statut === "signale" ? null : ribBrut?.valeur?.trim() || null;
  const refus = (motif: MotifDeRefus, rang: number | null = null): ReleveAImporter => ({
    importable: false,
    motif,
    rang,
    rib: ribLu,
  });

  const cDebit = code(s.lignes, "debit");
  const cCredit = code(s.lignes, "credit");
  const cDate = code(s.lignes, "date_operation");
  const cLibelle = code(s.lignes, "libelle");
  const cInitial = code(s.soldes, "initial");
  const cFinal = code(s.soldes, "final");
  if (!cDebit || !cCredit || !cDate || !cLibelle || !cInitial || !cFinal) {
    return refus("pas_un_releve");
  }
  for (const c of [cInitial, cFinal]) {
    if (tete(c)?.statut !== "prouve") return refus("solde_non_prouve");
  }

  const rangs = [...new Set(champs.map((c) => c.rang).filter((r): r is number => r !== null))];
  rangs.sort((a, b) => a - b);
  // Un champ signalé, où qu'il soit, dit que le relevé ne se ferme pas entièrement.
  const deSomme = new Set(
    [cDebit, cCredit, cInitial, cFinal, code(s.lignes, "solde"), ...Object.values(s.totaux ?? {})]
      // Le nombre d'opérations imprimé ne tient aucune somme.
      .filter((c) => c !== null && c !== s.totaux?.["nombre"]),
  );
  // Corrigé, le relevé est rejugé : seuls tiennent les sommes et la date d'opération hors période.
  const signale = champs.find(
    (c) => c.statut === "signale" && (!corrige || deSomme.has(c.champ) || c.champ === cDate),
  );
  if (signale) return refus("ligne_signalee", signale.rang);
  if (rangs.length === 0) return refus("aucune_ligne");

  const lignes: LigneAImporter[] = [];
  for (const rang of rangs) {
    const de = (c: string | null) =>
      c === null ? undefined : champs.find((x) => x.rang === rang && x.champ === c);
    const debit = de(cDebit);
    const credit = de(cCredit);
    const date = de(cDate)?.valeur ?? null;
    const libelle = de(cLibelle)?.valeur?.trim() ?? "";
    const montants = [debit, credit].filter((m) => m?.valeur != null);
    if (montants.length !== 1 || !date || !DATE_ISO.test(date) || libelle.length === 0) {
      return refus("ligne_incomplete", rang);
    }
    const m = montants[0]!;
    if (m.statut !== "prouve") return refus("ligne_signalee", rang);
    const mineure = m.valeur!.trim();
    if (!ENTIER.test(mineure)) return refus("ligne_incomplete", rang);
    const absolu = depuisUniteMineure(Math.abs(Number(mineure)), decimales);
    const reference = de(code(s.lignes, "reference"))?.valeur?.trim() || null;
    lignes.push({
      rang,
      at: date,
      label: libelle,
      montant: m === debit ? `-${absolu}` : absolu,
      reference,
    });
  }
  return { importable: true, rib: ribLu, lignes };
}

/** Le montant signé d'un solde, en unités mineures : son sens dit (« C », « credit », « D »…), ou zéro qui n'en a pas. */
export function soldeSigne(
  valeur: string | null | undefined,
  sens: string | null | undefined,
): bigint | null {
  const v = valeur?.trim();
  if (!v || !ENTIER.test(v)) return null;
  const n = BigInt(v);
  const a = n < 0n ? -n : n;
  if (a === 0n) return 0n;
  if (sens && /^\s*d/iu.test(sens)) return -a;
  if (sens && /^\s*c/iu.test(sens)) return a;
  return null;
}

/** Ce que l'en-tête d'un relevé lu dit de lui, pour le nommer et le récapituler avant l'import. */
export interface EnTeteDuReleve {
  banque: string | null;
  /** Les bornes de la période, en date ISO. */
  debut: string | null;
  fin: string | null;
  /** Les soldes signés, en décimal de la devise ; `null` : non lu ou sans sens. */
  soldeInitial: string | null;
  soldeFinal: string | null;
}

/** Un relevé lu : s'il s'importe, et ce que son en-tête dit de lui. */
export type ReleveLu = ReleveAImporter & { entete: EnTeteDuReleve };

/** L'en-tête d'un relevé lu, par les codes de sa preuve P12 (aucun écrit ici, R4). */
export function enTeteDuReleve(
  champs: readonly ChampLuDuReleve[],
  s: StructureDuReleve,
  decimales: number,
): EnTeteDuReleve {
  const tete = (c: string | undefined) =>
    c === undefined
      ? null
      : champs.find((x) => x.rang === null && x.champ === c)?.valeur?.trim() || null;
  const jour = (c: string | undefined) => {
    const v = tete(c);
    return v && DATE_ISO.test(v) ? v : null;
  };
  const solde = (role: string, sens: string) => {
    const v = soldeSigne(tete(s.soldes[role]), tete(s.soldes[sens]));
    if (v === null) return null;
    const d = depuisUniteMineure(Number(v < 0n ? -v : v), decimales);
    return v < 0n ? `-${d}` : d;
  };
  return {
    banque: tete(s.en_tete["banque"]),
    debut: jour(s.periode?.["debut"]),
    fin: jour(s.periode?.["fin"]),
    soldeInitial: solde("initial", "sens_initial"),
    soldeFinal: solde("final", "sens_final"),
  };
}

/**
 * La clé d'idempotence d'une ligne de relevé lu : le compte (RIB lu, sinon le compte choisi),
 * la date, le montant signé et le rang. Réimporter le même relevé n'ajoute rien ; la base
 * refuse le doublon par (dossier, clé). Le texte est haché par l'appelant (aucune crypto ici).
 */
export function cleDeLaLigneLue(compte: string, l: LigneAImporter): string {
  return ["releve_lu", compte, l.at, l.montant, String(l.rang)].join("|");
}

/**
 * Le RIB lu désigne-t-il ce compte ? Les chiffres du RIB (20 en Tunisie) sont la fin des
 * chiffres de l'IBAN. Sans RIB lu ou sans IBAN, rien ne se décide : la personne choisit.
 */
export function ribDuCompte(rib: string | null, iban: string | null): boolean | null {
  const chiffres = (x: string) => x.replace(/\D/gu, "");
  if (!rib || !iban) return null;
  const r = chiffres(rib);
  if (r.length === 0) return null;
  return chiffres(iban).endsWith(r);
}
