/**
 * Rejuger un relevé qu'une personne a corrigé — déterministe.
 *
 * Le solveur du lecteur (P01 fermeture, P02 totaux, P03 solde progressif) a jugé CE QU'IL A LU.
 * Quand une personne corrige un solde ou ajoute une ligne, ses statuts ne valent plus : ce module
 * refait les mêmes sommes sur les valeurs corrigées, en entiers (unités mineures).
 *
 *   - tout se ferme (solde de départ + crédits − débits = solde final, totaux imprimés = sommes des
 *     lignes, un seul montant par ligne, soldes de ligne imprimés retrouvés) : les soldes et les
 *     montants deviennent « prouve », et le relevé peut partir au rapprochement ;
 *   - sinon, ce qui est en cause est « signale », le reste « conforme » ;
 *   - une date d'opération hors de la période du relevé (P07, bornes corrigées comprises) reste
 *     « signale », que les sommes ferment ou non : elle n'est pas un écart de ligne. Sans période
 *     lue, le solveur n'a pas pu juger la date (P07) : son signal venait de l'écart de la ligne. Une
 *     date illisible garde le statut du solveur. Rien n'est corrigé ni
 *     deviné ici : l'écran montre l'écart, la personne tranche.
 *
 * Les codes des champs viennent de la preuve « un seul sens » de la grille (P12,
 * `ref.grille_preuves`) : aucun n'est écrit ici (R4). Sans correction, on ne l'appelle pas : la
 * lecture du moteur reste telle quelle.
 *
 * Module pur : aucune base, aucun réseau.
 */
import type { ChampLuDuReleve, StructureDuReleve } from "./releve-a-importer.ts";

const ENTIER = /^-?\d+$/u;
const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/u;

const entier = (v: string | null | undefined): bigint | null =>
  v !== null && v !== undefined && ENTIER.test(v.trim()) ? BigInt(v.trim()) : null;
const absolu = (v: bigint) => (v < 0n ? -v : v);

/** Le montant signé d'un solde : son sens dit (« C », « credit », « D »…), ou zéro qui n'en a pas. */
function soldeSigne(valeur: string | null | undefined, sens: string | null | undefined) {
  const v = entier(valeur);
  if (v === null) return null;
  if (v === 0n) return 0n;
  if (sens && /^\s*d/iu.test(sens)) return -absolu(v);
  if (sens && /^\s*c/iu.test(sens)) return absolu(v);
  return null;
}

export function rejugerLeReleve<
  T extends ChampLuDuReleve & {
    readonly corrige: boolean;
  },
>(champs: readonly T[], s: StructureDuReleve): T[] {
  const cDebit = s.lignes["debit"];
  const cCredit = s.lignes["credit"];
  const cInitial = s.soldes["initial"];
  const cFinal = s.soldes["final"];
  if (!cDebit || !cCredit || !cInitial || !cFinal) return [...champs];
  const cSolde = s.lignes["solde"];
  const cTotalDebits = s.totaux?.["debits"];
  const cTotalCredits = s.totaux?.["credits"];
  // Le montant et son sens, que le lecteur tire du débit ou du crédit : redits, ils ne valent plus.
  const derives = new Set([s.lignes["montant"], s.lignes["sens"]].filter((c) => c !== undefined));

  const tete = (c: string | undefined) =>
    c === undefined ? undefined : champs.find((x) => x.rang === null && x.champ === c);
  const parRang = new Map<number, Map<string, T>>();
  for (const x of champs) {
    if (x.rang === null) continue;
    const m = parRang.get(x.rang) ?? new Map<string, T>();
    m.set(x.champ, x);
    parRang.set(x.rang, m);
  }
  const rangs = [...parRang.keys()].sort((a, b) => a - b);
  const cDate = s.lignes["date_operation"];
  const jour = (c: string | undefined) => {
    const v = tete(c)?.valeur?.trim();
    return v && DATE_ISO.test(v) ? v : null;
  };
  const debut = jour(s.periode?.["debut"]);
  const fin = jour(s.periode?.["fin"]);
  /** Une date d'opération dans la période (vrai sans période lue) ; `null` : la date ne se lit pas. */
  const dansLaPeriode = (v: string | null): boolean | null => {
    if (debut === null || fin === null) return true;
    const d = v?.trim();
    if (!d || !DATE_ISO.test(d)) return null;
    return d >= debut && d <= fin;
  };

  const depart = soldeSigne(tete(cInitial)?.valeur, tete(s.soldes["sens_initial"])?.valeur);
  const final = soldeSigne(tete(cFinal)?.valeur, tete(s.soldes["sens_final"])?.valeur);

  const enCause = new Set<string>();
  const cle = (champ: string, rang: number | null) => `${champ}|${rang ?? ""}`;
  let courant = depart;
  let credits = 0n;
  let debits = 0n;
  for (const rang of rangs) {
    const ligne = parRang.get(rang)!;
    const debit = entier(ligne.get(cDebit)?.valeur);
    const credit = entier(ligne.get(cCredit)?.valeur);
    if ((debit === null) === (credit === null)) {
      // Ni débit ni crédit, ou les deux : la ligne entière est en cause.
      for (const c of ligne.keys()) enCause.add(cle(c, rang));
      continue;
    }
    credits += absolu(credit ?? 0n);
    debits += absolu(debit ?? 0n);
    if (courant !== null) courant += absolu(credit ?? 0n) - absolu(debit ?? 0n);
    const imprime = cSolde === undefined ? undefined : ligne.get(cSolde);
    const lu = entier(imprime?.valeur);
    // Le signe d'un solde de ligne n'est pas inscrit : il se compare en valeur absolue. Une ligne
    // qu'une personne a relue n'est plus tenue par un solde de ligne que le lecteur aurait mal lu.
    const relue = [...ligne.values()].some((x) => x.corrige);
    if (courant !== null && lu !== null && absolu(lu) !== absolu(courant) && !relue)
      enCause.add(cle(cSolde!, rang));
  }
  const totalImprime = (c: string | undefined, somme: bigint) => {
    const v = entier(tete(c)?.valeur);
    if (c !== undefined && v !== null && absolu(v) !== somme) enCause.add(cle(c, null));
  };
  totalImprime(cTotalCredits, credits);
  totalImprime(cTotalDebits, debits);
  if (depart !== null && final !== null && courant !== final) enCause.add(cle(cFinal, null));

  const ferme = enCause.size === 0 && rangs.length > 0 && depart !== null && final !== null;
  const deSomme = new Set(
    [cDebit, cCredit, cInitial, cFinal, cSolde, cTotalCredits, cTotalDebits].filter(
      (c) => c !== undefined,
    ),
  );
  return champs.map((x) => {
    if (x.valeur === null) return x;
    if (enCause.has(cle(x.champ, x.rang))) return { ...x, statut: "signale" };
    if (x.rang !== null && x.champ === cDate) {
      const dedans = dansLaPeriode(x.valeur);
      if (dedans === false) return { ...x, statut: "signale" };
      if (dedans === null) return x;
      return x.statut === "signale" ? { ...x, statut: "conforme" } : x;
    }
    if (deSomme.has(x.champ)) return { ...x, statut: ferme ? "prouve" : "conforme" };
    /*
     * Une autre case d'une ligne que le solveur avait signalée l'était pour l'écart de sa ligne
     * (P03), plus pour ce qu'elle dit : rejugée hors de cause, elle redevient « conforme ».
     */
    if (x.rang !== null && x.statut === "signale" && !derives.has(x.champ))
      return { ...x, statut: "conforme" };
    if (x.rang !== null && derives.has(x.champ)) {
      const ligne = parRang.get(x.rang)!;
      if (ligne.get(cDebit)?.corrige || ligne.get(cCredit)?.corrige)
        return { ...x, valeur: null, statut: "absent" };
    }
    return x;
  });
}
