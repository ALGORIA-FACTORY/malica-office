/**
 * Les lignes d'un relevé de compte, et le relevé qui se ferme.
 *
 * Les colonnes ne sont pas écrites ici : l'en-tête du tableau est trouvé par les REPÈRES des champs
 * de la grille (`ref.grille_champs.reperes_fr` : « Débit », « Crédit », « Solde »…), et chaque
 * montant va à la colonne dont l'en-tête est le plus proche de son bord droit. Le sens, lui, ne se
 * croit pas sur la colonne : il se vérifie par l'ARITHMÉTIQUE du solde (solde précédent + crédit −
 * débit = solde de la ligne). Un relevé n'est « prouvé » que s'il se ferme de bout en bout :
 *
 *   ancien solde + crédits − débits = nouveau solde,  et  Σ débits / Σ crédits = totaux imprimés.
 *
 * Ce qui ne se ferme pas est SIGNALÉ avec la ligne en écart — jamais corrigé, jamais deviné (R2 : toute
 * valeur cite son jeton). Aucun verdict comptable : le rapprochement avec les factures est celui du
 * Socle (`banque/rapprochement.ts`) ; ici, on lit et on ferme.
 *
 * Module pur : aucune base, aucun réseau.
 */
import { comparable } from "@malica/socle/mot-comparable";
import type { Grille, JetonDuSudoku, RefDeJeton } from "@malica/sudoku";

interface LigneDeReleve {
  readonly ligne_date_operation: string;
  readonly ligne_date_valeur?: string;
  readonly ligne_libelle: string;
  readonly ligne_libelle_complementaire?: string;
  readonly ligne_debit?: string;
  readonly ligne_credit?: string;
  readonly ligne_solde_apres?: string;
  readonly ligne_sens: "debit" | "credit";
  readonly ligne_numero_cheque?: string;
  /** Le numéro de facture que le relevé imprime derrière son repère (« FACT »). */
  readonly ligne_lien_piece?: string;
  /** Le jeton de chaque valeur, par code de champ (R2). */
  readonly refs: Readonly<Record<string, readonly RefDeJeton[]>>;
  /** Prouvée : le solde de la ligne se déduit du précédent et du mouvement. */
  readonly statut: "prouve" | "signale";
}

export interface FermetureDuReleve {
  readonly statut: "prouve" | "signale" | "absent";
  /** Le nouveau solde imprimé, et celui que les lignes calculent (unités mineures, signées). */
  readonly attendu?: string;
  readonly calcule?: string;
  readonly totalDebits?: string;
  readonly totalCredits?: string;
  /** Les rangs (à partir de 0) des lignes dont le solde ne se déduit pas du précédent. */
  readonly ecarts: readonly number[];
  readonly raison?: string;
}

export interface LecturePuLesLignes {
  readonly ouverture?: { readonly valeur: string; readonly refs: readonly RefDeJeton[] };
  readonly lignes: readonly LigneDeReleve[];
  readonly fermeture: FermetureDuReleve;
}

interface Ligne {
  readonly y: number;
  readonly jetons: JetonDuSudoku[];
}

const mot = (s: string): string => comparable(s).replace(/[^\p{L}\p{N}°]+/gu, "");

/** Les lignes de la page : des jetons dont les centres verticaux sont à une demi-hauteur. */
function lignesDe(jetons: readonly JetonDuSudoku[]): Ligne[] {
  const lignes: { y: number; h: number; jetons: JetonDuSudoku[] }[] = [];
  const tries = [...jetons].sort((a, b) => a.page - b.page || a.y0 - b.y0 || a.x0 - b.x0);
  for (const t of tries) {
    const y = (t.y0 + t.y1) / 2;
    const h = t.y1 - t.y0;
    const l = lignes.find(
      (x) => x.jetons[0]!.page === t.page && Math.abs(x.y - y) <= Math.min(x.h, h) / 2,
    );
    if (l) l.jetons.push(t);
    else lignes.push({ y, h, jetons: [t] });
  }
  return lignes.map((l) => ({ y: l.y, jetons: l.jetons.sort((a, b) => a.x0 - b.x0) }));
}

/** Les repères d'un champ, en suites de mots comparables. */
function reperesDe(grille: Grille, code: string): string[][] {
  const c = grille.champs.find((x) => x.code === code);
  return (c?.reperes_fr ?? [])
    .map((r) =>
      r
        .split(/\s+/u)
        .map(mot)
        .filter((m) => m !== ""),
    )
    .filter((r) => r.length > 0);
}

/** La ligne commence-t-elle par un des repères ? Rend le rang du premier jeton qui suit le repère. */
function debutePar(ligne: readonly JetonDuSudoku[], reperes: readonly string[][]): number {
  let meilleur = -1;
  for (const r of reperes) {
    if (ligne.length >= r.length && r.every((m, i) => mot(ligne[i]!.texte) === m))
      meilleur = Math.max(meilleur, r.length);
  }
  return meilleur;
}

/** Un montant fort du jeton (lecture décimale), en unités mineures ; nul s'il est absent ou ambigu. */
function montantDuJeton(j: JetonDuSudoku): number | null {
  const fortes = j.montants.filter((m) => m.forte);
  const v = new Set(fortes.map((m) => m.v));
  if (v.size !== 1) return null;
  const n = [...v][0]!;
  return /(^|\s)[-−–]\s*\d|\d\s*[-−–]($|\s)/u.test(j.texte) ? -n : n;
}

const unites = (n: number): string => String(n);

/** Une suite de sens (+1 crédit, −1 débit) au plus pour fermer un extrait sans colonne de solde. */
const SENS_A_ESSAYER_AU_PLUS = 12;

interface MontantDeFin {
  readonly v: number;
  readonly jetons: readonly JetonDuSudoku[];
  /** −1 quand la ligne imprime le sens débiteur (« (D) », un signe moins), sinon +1. */
  readonly signe: 1 | -1;
}

/**
 * Le montant qui FINIT la ligne, lu dans le texte des jetons (un montant que l'espace des milliers
 * a coupé en deux jetons se lit entier), à la précision de la devise ; un suffixe « (C) » / « (D) »
 * est admis après lui. Rend les jetons qui le portent (R2).
 */
function montantDeFin(ligne: readonly JetonDuSudoku[], decimales: number): MontantDeFin | null {
  let texte = "";
  const spans: { debut: number; fin: number; j: JetonDuSudoku }[] = [];
  for (const j of ligne) {
    if (texte !== "") texte += " ";
    spans.push({ debut: texte.length, fin: texte.length + j.texte.length, j });
    texte += j.texte;
  }
  const m = new RegExp(
    `(?:^|\\s)([-−–]\\s*)?(\\d{1,3}(?:[ \u00a0\u202f]\\d{3})*[,.]\\d{${decimales}})(?:\\s*\\(\\s*([CD])\\s*\\))?$`,
    "u",
  ).exec(texte);
  if (!m) return null;
  const debut = m.index + m[0].length - m[0].trimStart().length;
  const porteurs = spans.filter((s) => s.fin > debut).map((s) => s.j);
  const v = Number(m[2]!.replace(/\D/gu, ""));
  return { v, jetons: porteurs, signe: m[1] || m[3] === "D" ? -1 : 1 };
}

/** Les jetons de `a` couvrent-ils, en abscisse, une part de la boîte `b` ? */
const chevauche = (a: readonly JetonDuSudoku[], b: JetonDuSudoku): boolean =>
  Math.min(...a.map((j) => j.x0)) < b.x1 && Math.max(...a.map((j) => j.x1)) > b.x0;

/**
 * L'extrait de compte SANS colonne de solde (« Date Libellé Débit Crédit », l'ancien et le nouveau
 * solde sur leur ligne datée) : aucun solde progressif ne dit le sens d'un mouvement. Il se prouve
 * par la fermeture de l'extrait entier : ancien solde + crédits − débits = nouveau solde.
 *
 * - un montant posé sous UNE colonne (sa boîte chevauche l'en-tête « Débit » ou « Crédit », et lui
 *   seul) a le sens de sa colonne ; la fermeture doit alors le confirmer ;
 * - un montant qui n'est sous aucune colonne prend le sens que la fermeture impose, si elle n'en
 *   admet qu'UN pour l'ensemble des mouvements ; deux suites de sens qui ferment, aucune ne ferme,
 *   ou trop de mouvements à essayer : aucune ligne n'est rendue (jamais un sens deviné) ;
 * - un solde sans sens imprimé est lu créditeur, comme le moteur le lit pour les totaux de l'extrait
 *   (`lecture-typee.ts`) ; « (D) » ou un signe moins le rend débiteur. Un autre mot de sens
 *   (les repères du sens des soldes) sur la ligne d'un solde : aucune ligne n'est rendue.
 */
function lireSansColonneDeSolde(
  lignes: readonly Ligne[],
  entete: number,
  grille: Grille,
  decimales: number,
  rDebit: readonly string[],
  rCredit: readonly string[],
): LecturePuLesLignes {
  const vide = (raison: string): LecturePuLesLignes => ({
    lignes: [],
    fermeture: { statut: "absent", ecarts: [], raison },
  });
  const tete = lignes[entete]!.jetons;
  const cDebit = tete.find((j) => rDebit.includes(mot(j.texte)))!;
  const cCredit = tete.find((j) => rCredit.includes(mot(j.texte)))!;
  const rSoldeInitial = reperesDe(grille, "solde_initial");
  const rSoldeFinal = reperesDe(grille, "solde_final");
  const rTotalDebits = reperesDe(grille, "total_debits");
  const rTotalCredits = reperesDe(grille, "total_credits");
  const motsDeSens = new Set(
    [...reperesDe(grille, "solde_initial_sens"), ...reperesDe(grille, "solde_final_sens")].flat(),
  );
  const ref = (j: JetonDuSudoku): RefDeJeton => ({ page: j.page, ordinal: j.ordinal });

  let ouverture: { v: number; refs: RefDeJeton[] } | undefined;
  let fermeture: { v: number; refs: RefDeJeton[] } | undefined;
  let totalDebits: number | undefined;
  let totalCredits: number | undefined;
  const mouvements: {
    date: JetonDuSudoku;
    libelle: JetonDuSudoku[];
    montant: MontantDeFin;
    colonne: 1 | -1 | null;
  }[] = [];

  for (const l of lignes.slice(entete + 1)) {
    const j = l.jetons;
    const estTotalDebits = debutePar(j, rTotalDebits) > 0;
    if (estTotalDebits || debutePar(j, rTotalCredits) > 0) {
      const m = montantDeFin(j, decimales);
      if (m) {
        if (estTotalDebits) totalDebits = m.v;
        else totalCredits = m.v;
      }
      continue;
    }
    // Après le nouveau solde, seuls les totaux imprimés se lisent encore (ils contraignent la
    // fermeture) ; aucune ligne n'y devient un mouvement.
    if (fermeture !== undefined) continue;
    const date = j[0];
    if (!date || date.date === null) continue;
    const m = montantDeFin(j.slice(1), decimales);
    if (!m) {
      // Une ligne datée qui porte un nombre décimal que le montant de fin ne lit pas : l'ensemble
      // des mouvements est incomplet, aucun sens ne peut s'en déduire.
      if (j.slice(1).some((x) => /\d[,.]\d/u.test(x.texte)))
        return vide("montant illisible sur une ligne datée");
      continue;
    }
    const libelle = j.slice(1).filter((x) => !m.jetons.includes(x));
    const solde = (reperes: string[][]) => debutePar(libelle, reperes) > 0;
    if (ouverture === undefined && mouvements.length === 0 && solde(rSoldeInitial)) {
      if (libelle.some((x) => motsDeSens.has(mot(x.texte))))
        return vide("sens de l'ancien solde illisible");
      ouverture = { v: m.v * m.signe, refs: m.jetons.map(ref) };
      continue;
    }
    if (ouverture !== undefined && solde(rSoldeFinal)) {
      if (libelle.some((x) => motsDeSens.has(mot(x.texte))))
        return vide("sens du nouveau solde illisible");
      fermeture = { v: m.v * m.signe, refs: m.jetons.map(ref) };
      continue;
    }
    const sousDebit = chevauche(m.jetons, cDebit);
    const sousCredit = chevauche(m.jetons, cCredit);
    mouvements.push({
      date,
      libelle,
      montant: m,
      colonne: sousDebit === sousCredit ? null : sousDebit ? -1 : 1,
    });
  }

  if (mouvements.length === 0) return vide("aucun mouvement lu");
  if (!ouverture || !fermeture) return vide("ancien ou nouveau solde introuvable");
  if (mouvements.some((x) => x.montant.signe === -1)) return vide("montant signé dans une colonne");
  const libres = mouvements.flatMap((x, i) => (x.colonne === null ? [i] : []));
  if (libres.length > SENS_A_ESSAYER_AU_PLUS) return vide("trop de mouvements sans colonne");

  // Chaque suite de sens des mouvements libres, et celles qui ferment l'extrait.
  const ferment: (1 | -1)[][] = [];
  for (let k = 0; k < 2 ** libres.length; k++) {
    const sens = mouvements.map((x, i) => {
      const libre = libres.indexOf(i);
      return x.colonne ?? (libre >= 0 && (k >> libre) & 1 ? -1 : 1);
    }) as (1 | -1)[];
    const credits = mouvements.reduce((a, x, i) => a + (sens[i] === 1 ? x.montant.v : 0), 0);
    const debits = mouvements.reduce((a, x, i) => a + (sens[i] === -1 ? x.montant.v : 0), 0);
    if (
      ouverture.v + credits - debits === fermeture.v &&
      (totalDebits === undefined || totalDebits === debits) &&
      (totalCredits === undefined || totalCredits === credits)
    )
      ferment.push(sens);
  }
  if (ferment.length !== 1)
    return vide(
      ferment.length === 0
        ? "l'extrait ne se ferme pas"
        : "plusieurs sens des mouvements ferment l'extrait",
    );
  const sens = ferment[0]!;
  const lues: LigneDeReleve[] = mouvements.map((x, i) => {
    const code = sens[i] === 1 ? "ligne_credit" : "ligne_debit";
    return {
      ligne_date_operation: x.date.date!,
      ligne_libelle: x.libelle.map((t) => t.texte).join(" "),
      [code]: unites(x.montant.v),
      ligne_sens: sens[i] === 1 ? "credit" : "debit",
      refs: {
        ligne_date_operation: [ref(x.date)],
        ligne_libelle: x.libelle.map(ref),
        [code]: x.montant.jetons.map(ref),
      },
      statut: "prouve",
    } as LigneDeReleve;
  });
  const credits = lues.reduce((a, l) => a + Number(l.ligne_credit ?? 0), 0);
  const debits = lues.reduce((a, l) => a + Number(l.ligne_debit ?? 0), 0);
  return {
    ouverture: { valeur: unites(ouverture.v), refs: ouverture.refs },
    lignes: lues,
    fermeture: {
      statut: "prouve",
      attendu: unites(fermeture.v),
      calcule: unites(ouverture.v + credits - debits),
      ...(totalDebits !== undefined ? { totalDebits: unites(totalDebits) } : {}),
      ...(totalCredits !== undefined ? { totalCredits: unites(totalCredits) } : {}),
      ecarts: [],
    },
  };
}

export function lireLesLignesDuReleve(
  jetons: readonly JetonDuSudoku[],
  grille: Grille,
  decimales: number,
): LecturePuLesLignes {
  const lignes = lignesDe(jetons);
  // Un titre de colonne est un repère d'UN mot ; « Date » titre la date d'opération, jamais la
  // date de valeur (dont « Date valeur » partage le mot).
  const titres = (code: string) =>
    reperesDe(grille, code).flatMap((r) => (r.length === 1 ? r : []));
  const rDebit = titres("ligne_debit");
  const rCredit = titres("ligne_credit");
  const rSolde = titres("ligne_solde_apres");
  const rOperation = titres("ligne_date_operation");
  const rValeur = titres("ligne_date_valeur").filter((m) => !rOperation.includes(m));
  const rLibelle = titres("ligne_libelle");
  const entete = lignes.findIndex(
    (l) =>
      l.jetons.some((j) => rDebit.includes(mot(j.texte))) &&
      l.jetons.some((j) => rSolde.includes(mot(j.texte))),
  );
  const vide = (raison: string): LecturePuLesLignes => ({
    lignes: [],
    fermeture: { statut: "absent", ecarts: [], raison },
  });
  if (entete < 0) {
    // L'extrait sans colonne de solde : « Date Libellé Débit Crédit ».
    const sansSolde = lignes.findIndex(
      (l) =>
        l.jetons.some((j) => rDebit.includes(mot(j.texte))) &&
        l.jetons.some((j) => rCredit.includes(mot(j.texte))),
    );
    if (sansSolde < 0) return vide("en-tête du tableau introuvable");
    return lireSansColonneDeSolde(lignes, sansSolde, grille, decimales, rDebit, rCredit);
  }
  const tete = lignes[entete]!.jetons;
  const col = (rep: readonly string[]) => tete.find((j) => rep.includes(mot(j.texte)));
  const cDebit = col(rDebit);
  const cCredit = col(rCredit);
  const cSolde = col(rSolde);
  const cLibelle = col(rLibelle);
  const cValeur = col(rValeur);
  if (!cDebit || !cSolde) return vide("colonnes débit et solde introuvables");
  const colonnes = [
    ["debit", cDebit] as const,
    ...(cCredit ? [["credit", cCredit] as const] : []),
    ["solde", cSolde] as const,
  ];
  const bandeX0 = Math.min(...colonnes.map(([, c]) => c.x0));
  const finDeLibelle = bandeX0;
  const debutDeValeur = cValeur ? cValeur.x0 - (cValeur.x1 - cValeur.x0) : Infinity;
  void cLibelle;

  const rTotalDebits = reperesDe(grille, "total_debits");
  const rTotalCredits = reperesDe(grille, "total_credits");
  const rSoldeInitial = reperesDe(grille, "solde_initial");
  const rSoldeFinal = reperesDe(grille, "solde_final");
  const rLien = reperesDe(grille, "ligne_lien_piece");
  const rCheque = reperesDe(grille, "ligne_numero_cheque");

  type Rangee = {
    jetons: JetonDuSudoku[];
    complements: JetonDuSudoku[][];
  };
  const rangees: Rangee[] = [];
  let ouverture: LecturePuLesLignes["ouverture"];
  let signeOuverture = 1;
  let totalDebits: number | undefined;
  let totalCredits: number | undefined;
  let fermeture: { valeur: number; refs: RefDeJeton[] } | undefined;
  let apresTotaux = false;

  const montantsDe = (l: readonly JetonDuSudoku[]) =>
    l.filter((j) => j.x1 >= bandeX0 && j.montants.length > 0);
  const dernierMontant = (l: readonly JetonDuSudoku[]) => {
    const m = [...l].reverse().find((j) => j.montants.length > 0);
    return m ? { v: montantDuJeton(m), ref: { page: m.page, ordinal: m.ordinal } } : null;
  };

  for (const l of lignes.slice(entete + 1)) {
    const j = l.jetons;
    if (debutePar(j, rTotalDebits) > 0 || debutePar(j, rTotalCredits) > 0) {
      apresTotaux = true;
      const m = dernierMontant(j);
      if (m?.v != null) {
        if (debutePar(j, rTotalDebits) > 0) totalDebits = m.v;
        else totalCredits = m.v;
      }
      continue;
    }
    if (apresTotaux) {
      if (!fermeture && debutePar(j, rSoldeFinal) > 0) {
        const m = dernierMontant(j);
        const sens = /\(\s*([CD])\s*\)/u.exec(j.map((x) => x.texte).join(" "))?.[1];
        if (m?.v != null) fermeture = { valeur: m.v * (sens === "D" ? -1 : 1), refs: [m.ref] };
      }
      continue;
    }
    const premier = j[0]!;
    if (premier.date !== null && premier.x0 < debutDeValeur) {
      rangees.push({ jetons: j, complements: [] });
      continue;
    }
    if (rangees.length > 0) rangees[rangees.length - 1]!.complements.push(j);
  }

  const ref = (j: JetonDuSudoku): RefDeJeton => ({ page: j.page, ordinal: j.ordinal });
  const sortie: LigneDeReleve[] = [];
  const soldes: (number | null)[] = [];
  for (const r of rangees) {
    const j = r.jetons;
    const dates = j.filter((x) => x.date !== null && x.x1 < finDeLibelle);
    const d1 = dates[0]!;
    const d2 = dates[1] && dates[1].x0 >= debutDeValeur ? dates[1] : undefined;
    const libelleJetons = j.filter((x) => x.x1 < finDeLibelle && x !== d1 && x !== d2);
    const libelle = libelleJetons.map((x) => x.texte).join(" ");
    const montants = montantsDe(j).filter((x) => !libelleJetons.includes(x));
    const parColonne = new Map<string, JetonDuSudoku[]>();
    for (const m of montants) {
      const proche = colonnes.reduce((a, b) =>
        Math.abs(b[1].x1 - m.x1) < Math.abs(a[1].x1 - m.x1) ? b : a,
      );
      parColonne.set(proche[0], [...(parColonne.get(proche[0]) ?? []), m]);
    }
    const un = (k: string) =>
      parColonne.get(k)?.length === 1 ? parColonne.get(k)![0]! : undefined;
    const solde = un("solde");
    const deb = un("debit");
    const cre = un("credit");
    const vSolde = solde ? montantDuJeton(solde) : null;
    // La ligne d'ouverture : « SOLDE AU … (C) », rien dans les colonnes de mouvement.
    if (
      !deb &&
      !cre &&
      solde &&
      debutePar(libelleJetons, rSoldeInitial) > 0 &&
      ouverture === undefined
    ) {
      const sens = /\(\s*([CD])\s*\)/u.exec(libelle)?.[1];
      signeOuverture = sens === "D" ? -1 : 1;
      if (vSolde !== null)
        ouverture = { valeur: unites(Math.abs(vSolde) * signeOuverture), refs: [ref(solde)] };
      soldes.push(vSolde === null ? null : vSolde * signeOuverture);
      sortie.push(undefined as never);
      continue;
    }
    if ((deb ? 1 : 0) + (cre ? 1 : 0) !== 1 || !solde) {
      soldes.push(null);
      sortie.push(undefined as never);
      continue;
    }
    const mouvement = deb ?? cre!;
    const complement = r.complements.map((c) => c.map((x) => x.texte).join(" "));
    const refs: Record<string, RefDeJeton[]> = {
      ligne_date_operation: [ref(d1)],
      ligne_libelle: libelleJetons.map(ref),
      [deb ? "ligne_debit" : "ligne_credit"]: [ref(mouvement)],
      ligne_solde_apres: [ref(solde)],
      ...(d2 ? { ligne_date_valeur: [ref(d2)] } : {}),
    };
    let lien: string | undefined;
    for (const c of r.complements) {
      const n = debutePar(c, rLien);
      if (n <= 0) continue;
      const reste = c.slice(n).filter((x) => /\p{N}/u.test(x.texte));
      if (reste.length === 0) continue;
      lien = reste.map((x) => x.texte.replace(/[,;]$/u, "")).join(",");
      refs["ligne_lien_piece"] = reste.map(ref);
    }
    let cheque: string | undefined;
    for (let i = 0; i < libelleJetons.length && cheque === undefined; i++) {
      const n = rCheque.find((rc) =>
        rc.every((m, k) => libelleJetons[i + k] && mot(libelleJetons[i + k]!.texte) === m),
      );
      if (!n) continue;
      // Le repère, puis le « N° » qui l'accompagne, puis le numéro.
      let k = i + n.length;
      while (libelleJetons[k] && mot(libelleJetons[k]!.texte) === "n°") k++;
      const suivant = libelleJetons[k];
      if (suivant && /^\d+$/u.test(suivant.texte)) {
        cheque = suivant.texte;
        refs["ligne_numero_cheque"] = [ref(suivant)];
      }
    }
    const vMouv = montantDuJeton(mouvement);
    sortie.push({
      ligne_date_operation: d1.date!,
      ...(d2 ? { ligne_date_valeur: d2.date! } : {}),
      ligne_libelle: libelle,
      ...(complement.length > 0 ? { ligne_libelle_complementaire: complement.join(" ") } : {}),
      ...(deb && vMouv !== null ? { ligne_debit: unites(vMouv) } : {}),
      ...(cre && vMouv !== null ? { ligne_credit: unites(vMouv) } : {}),
      ...(vSolde !== null ? { ligne_solde_apres: unites(Math.abs(vSolde)) } : {}),
      ligne_sens: deb ? "debit" : "credit",
      ...(cheque ? { ligne_numero_cheque: cheque } : {}),
      ...(lien ? { ligne_lien_piece: lien } : {}),
      refs,
      statut: "signale",
    });
    soldes.push(vSolde === null ? null : vSolde * signeOuverture);
  }

  // La fermeture : chaque solde se déduit du précédent, puis le relevé entier se ferme.
  const ecarts: number[] = [];
  const lues = sortie.filter((l): l is LigneDeReleve => l !== undefined);
  let precedent: number | null = ouverture ? Number(ouverture.valeur) : null;
  let somDebits = 0;
  let somCredits = 0;
  const prouvees = new Set<number>();
  lues.forEach((l, i) => {
    const d = l.ligne_debit !== undefined ? Number(l.ligne_debit) : 0;
    const c = l.ligne_credit !== undefined ? Number(l.ligne_credit) : 0;
    somDebits += d;
    somCredits += c;
    const apres =
      l.ligne_solde_apres !== undefined ? Number(l.ligne_solde_apres) * signeOuverture : null;
    if (precedent !== null && apres !== null && precedent + c - d === apres) prouvees.add(i);
    else ecarts.push(i);
    precedent = apres;
  });
  const calcule = ouverture ? Number(ouverture.valeur) + somCredits - somDebits : undefined;
  const attendu = fermeture?.valeur;
  const totauxOk =
    (totalDebits === undefined || totalDebits === somDebits) &&
    (totalCredits === undefined || totalCredits === somCredits);
  const ferme =
    lues.length > 0 &&
    ouverture !== undefined &&
    attendu !== undefined &&
    calcule === attendu &&
    ecarts.length === 0 &&
    totauxOk;
  return {
    ...(ouverture ? { ouverture } : {}),
    lignes: lues.map((l, i) => ({
      ...l,
      statut: prouvees.has(i) ? ("prouve" as const) : ("signale" as const),
    })),
    fermeture: {
      statut:
        lues.length === 0 || !ouverture || attendu === undefined
          ? "absent"
          : ferme
            ? "prouve"
            : "signale",
      ...(attendu !== undefined ? { attendu: unites(attendu) } : {}),
      ...(calcule !== undefined ? { calcule: unites(calcule) } : {}),
      ...(totalDebits !== undefined ? { totalDebits: unites(totalDebits) } : {}),
      ...(totalCredits !== undefined ? { totalCredits: unites(totalCredits) } : {}),
      ecarts,
      ...(ferme
        ? {}
        : {
            raison:
              ecarts.length > 0
                ? "un solde ne se déduit pas du précédent"
                : "le relevé ne se ferme pas",
          }),
    },
  };
}
