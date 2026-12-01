/**
 * La lecture par motifs : ce que le moteur arithmétique ne lit pas, une phrase l'écrit.
 *
 * Un procès-verbal, l'en-tête d'un relevé, une quittance n'ont pas de montants à fermer : ils
 * s'écrivent en phrases. Chaque phrase est un MOTIF de la base (`ref.grille_motifs` : une
 * expression régulière dont les groupes NOMMÉS sont des codes de champs de la grille). Ce module :
 *
 * - n'écrit aucun motif, aucun code de champ, aucun mot : tout vient de la base (R3, R4) ;
 * - applique chaque motif au texte du plan (les jetons dans l'ordre de la page, un blanc entre
 *   deux) et CITE les jetons de chaque groupe (R2) : une valeur sans jeton n'existe pas ;
 * - normalise la valeur selon le TYPE du champ de la grille ; une valeur qui ne se normalise pas
 *   est REFUSÉE avec sa raison (`refuses`), jamais devinée ni arrondie ;
 * - ne rend aucun verdict : une valeur lue derrière sa phrase est « conforme », jamais « prouvée »
 *   (la preuve est l'affaire du moteur et des fermetures de `fermetures.ts`).
 *
 * Module pur : aucune base, aucun réseau.
 */
import { comparable } from "@malica/socle/mot-comparable";
import type { ChampDeGrille, Grille, JetonDuSudoku, RefDeJeton } from "@malica/sudoku";

import type { ReglesDeLecture } from "../regles-de-lecture.ts";
import { normalizeDate } from "../token-plan.ts";

/** Un motif tel que la base le porte, au jour dit. */
export interface MotifDeLecture {
  readonly ordre: number;
  /** Source d'une expression régulière Unicode, insensible à la casse, groupes nommés. */
  readonly motif: string;
  /** Une occurrence par rang (une résolution, un mouvement) ; sinon la première occurrence. */
  readonly repete: boolean;
  /** Par champ : l'écriture comparable d'un mot -> sa valeur (« première » -> « 1 »). */
  readonly traductions: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface ValeurDesMotifs {
  readonly valeur: string;
  readonly refs: readonly RefDeJeton[];
}

export interface ValeurRefusee {
  readonly champ: string;
  readonly brut: string;
  readonly raison: string;
}

export interface LectureParMotifs {
  /** Les champs uniques. */
  readonly champs: Readonly<Record<string, ValeurDesMotifs>>;
  /** Les champs des parcelles répétées, un objet par occurrence, dans l'ordre de la page. */
  readonly rangees: readonly Readonly<Record<string, ValeurDesMotifs>>[];
  readonly refuses: readonly ValeurRefusee[];
}

const SANS_FIN = (s: string): string => s.replace(/[\s\u00a0\u202f]+/gu, " ").trim();

/** Un montant imprimé « 296 533,934 » en unités mineures ; la précision de la devise est exigée. */
function montantEnUnites(brut: string, decimales: number): string | { refus: string } {
  const s = brut.replace(/[\s\u00a0\u202f]/gu, "");
  const m = s.match(/^(\d+)(?:[,.](\d+))?$/u);
  if (!m) return { refus: "montant illisible" };
  const frac = m[2] ?? "";
  if (frac.length !== decimales)
    return { refus: `${frac.length} décimales imprimées, ${decimales} attendues` };
  return `${m[1]}${frac}`.replace(/^0+(?=\d)/u, "");
}

function normaliser(
  champ: ChampDeGrille,
  brut: string,
  regles: ReglesDeLecture,
  decimales: number,
  traductions: Readonly<Record<string, string>> | undefined,
): string | { refus: string } {
  const traduit = traductions?.[comparable(SANS_FIN(brut))];
  const texte = traduit ?? SANS_FIN(brut);
  switch (champ.type) {
    case "date": {
      const d = normalizeDate(texte, regles.dates);
      return d ?? { refus: "date inexistante ou illisible" };
    }
    case "montant":
      return montantEnUnites(texte, decimales);
    case "nombre": {
      const n = texte.replace(/[\s\u00a0\u202f]/gu, "");
      return /^\d+$/u.test(n) ? n.replace(/^0+(?=\d)/u, "") : { refus: "nombre illisible" };
    }
    case "taux": {
      const t = texte.replace(",", ".");
      return /^\d+(\.\d+)?$/u.test(t) ? t : { refus: "taux illisible" };
    }
    case "booleen":
      return "true";
    default: {
      // Un champ « liste » à domaine ne rend qu'un code de son domaine.
      if (champ.valeurs && champ.valeurs.length > 0) {
        const cle = comparable(texte).replace(/\s+/gu, "");
        const trouve = champ.valeurs.find(
          (d) =>
            d.code === texte ||
            d.formes.some((f) => {
              const g = comparable(f).replace(/\s+/gu, "");
              return g === cle || cle.includes(g);
            }),
        );
        return trouve ? trouve.code : { refus: "hors du domaine du champ" };
      }
      return texte;
    }
  }
}

/** Les jetons dans l'ordre de la page, et l'intervalle de caractères de chacun dans le texte. */
function texteDuPlan(jetons: readonly JetonDuSudoku[]) {
  const ordre = [...jetons].sort((a, b) => a.page - b.page || a.ordinal - b.ordinal);
  let texte = "";
  const spans: { start: number; end: number; ref: RefDeJeton }[] = [];
  for (const j of ordre) {
    if (texte !== "") texte += " ";
    const start = texte.length;
    texte += j.texte;
    spans.push({ start, end: texte.length, ref: { page: j.page, ordinal: j.ordinal } });
  }
  return { texte, spans };
}

/** Lire le plan par les motifs de la grille. */
export function lireParLesMotifs(
  jetons: readonly JetonDuSudoku[],
  contexte: {
    readonly grille: Grille;
    readonly regles: ReglesDeLecture;
    readonly motifsDeLecture?: readonly MotifDeLecture[];
  },
  decimales: number,
): LectureParMotifs {
  const { texte, spans } = texteDuPlan(jetons);
  const champsDeLaGrille = new Map(contexte.grille.champs.map((c) => [c.code, c]));
  const champs: Record<string, ValeurDesMotifs> = {};
  const rangees: Record<string, ValeurDesMotifs>[] = [];
  const refuses: ValeurRefusee[] = [];

  const lireLesGroupes = (
    m: RegExpExecArray,
    motif: MotifDeLecture,
  ): Record<string, ValeurDesMotifs> => {
    const lus: Record<string, ValeurDesMotifs> = {};
    const indices = (
      m as RegExpExecArray & { indices?: { groups?: Record<string, [number, number] | undefined> } }
    ).indices?.groups;
    for (const [nom, brut] of Object.entries(m.groups ?? {})) {
      const champ = champsDeLaGrille.get(nom);
      const [gs, ge] = indices?.[nom] ?? [-1, -1];
      if (brut === undefined || !champ || gs < 0) continue;
      const valeur = normaliser(champ, brut, contexte.regles, decimales, motif.traductions[nom]);
      if (typeof valeur !== "string") {
        refuses.push({ champ: nom, brut: SANS_FIN(brut), raison: valeur.refus });
        continue;
      }
      const refs = spans.filter((s) => s.start < ge && s.end > gs).map((s) => s.ref);
      if (refs.length === 0) continue;
      lus[nom] = { valeur, refs };
    }
    return lus;
  };

  for (const motif of [...(contexte.motifsDeLecture ?? [])].sort((a, b) => a.ordre - b.ordre)) {
    let re: RegExp;
    try {
      re = new RegExp(motif.motif, motif.repete ? "iudg" : "iud");
    } catch (e) {
      throw new Error(`motif de lecture n° ${motif.ordre} illisible : ${(e as Error).message}`);
    }
    if (motif.repete) {
      for (const m of texte.matchAll(re)) {
        const lus = lireLesGroupes(m, motif);
        if (Object.keys(lus).length > 0) rangees.push(lus);
      }
      continue;
    }
    const m = re.exec(texte);
    if (!m) continue;
    for (const [nom, v] of Object.entries(lireLesGroupes(m, motif)))
      if (!(nom in champs)) champs[nom] = v;
  }
  return { champs, rangees, refuses };
}
