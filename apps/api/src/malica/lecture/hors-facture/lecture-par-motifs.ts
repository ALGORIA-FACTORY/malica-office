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
  /**
   * Par champ : le gabarit qui le COMPOSE à partir d'autres groupes du même motif — champs de
   * la grille ou simples parties (`{identifiant_unique}{cle_controle}/{code_tva}/…`, ou
   * `{adresse_debut} {adresse_fin}` d'une adresse coupée par son libellé). Le champ composé cite
   * les jetons de toutes ses parties ; il n'existe que si chacune a été lue. `{}` : aucune.
   */
  readonly composition: Readonly<Record<string, string>>;
}

interface ValeurDesMotifs {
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

/**
 * Les pointillés d'un formulaire, de part et d'autre d'une valeur : la carte de la DGI imprime
 * chaque valeur sur une ligne de points (« ……ALGORIA FACTORY…… »). Ils ne sont pas la valeur.
 * Le lecteur rend aussi ceux qui courent ENTRE deux mots (« ..Tunis...1002. ») : une séparation.
 */
const SANS_POINTILLES = (s: string): string =>
  s
    .replace(/^[.…_·\s]{2,}/u, "")
    .replace(/[.…_·\s]{2,}$/u, "")
    .replace(/(?<=[\p{L}\d,])[ \t]*(?:[.…_·]{2,}|…)[ \t]*(?=[\p{L}\d])/gu, " ")
    .replace(/(?<=\d)\.$/u, "");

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

export function normaliser(
  champ: ChampDeGrille,
  brut: string,
  regles: ReglesDeLecture,
  decimales: number,
  traductions: Readonly<Record<string, string>> | undefined,
): string | { refus: string } {
  const net = SANS_POINTILLES(SANS_FIN(brut));
  const traduit = traductions?.[comparable(net)];
  const texte = traduit ?? net;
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

/**
 * Deux jetons qui se suivent sont-ils sur la même ligne imprimée ? Leurs boîtes se recouvrent
 * en hauteur sur au moins la moitié de la plus petite. Une autre page, ou un jeton plus bas,
 * ouvre une ligne.
 */
function memeLigne(a: JetonDuSudoku, b: JetonDuSudoku): boolean {
  if (a.page !== b.page) return false;
  const commun = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const plusPetite = Math.min(a.y1 - a.y0, b.y1 - b.y0);
  return plusPetite <= 0 || commun >= plusPetite / 2;
}

const ARABE = /\p{Script=Arabic}/u;

/**
 * Une suite de jetons d'une même ligne écrite de la DROITE vers la GAUCHE, morceau par morceau,
 * alors que son libellé est imprimé à gauche : le libellé repasse devant. Rien d'autre ne bouge.
 *
 * - « valeur, puis TITULAIRE : » : la couche de texte d'un PDF ;
 * - « valeur, puis العنوان, puis Adresse / » : un relevé d'OCR range une ligne bilingue du bord
 *   droit, parce qu'elle porte de l'arabe. L'adresse se lisait alors sur la ligne SUIVANTE (carte
 *   d'identification fiscale fictive du banc, 25 décembre 2026).
 *
 * Un morceau est fait de mots latins de gauche à droite, ou de mots arabes de droite à gauche ;
 * chaque morceau doit être entièrement à gauche du précédent, et le dernier — le libellé — finir
 * par un deux-points ou une barre. Une ligne où les mots se mêlent (une attestation dont les
 * cases recouvrent le texte), ou où la valeur est imprimée avant son libellé (la carte de la DGI),
 * garde l'ordre de ses jetons.
 */
function libelleAvantSaValeur(suite: JetonDuSudoku[]): JetonDuSudoku[] {
  const morceaux: JetonDuSudoku[][] = [];
  for (const j of suite) {
    const morceau = morceaux[morceaux.length - 1];
    const avant = morceau?.[morceau.length - 1];
    const arabe = ARABE.test(j.texte);
    const jeu = (j.y1 - j.y0) * 0.1;
    const suit =
      avant !== undefined &&
      ARABE.test(avant.texte) === arabe &&
      (arabe ? j.x1 <= avant.x0 + jeu : avant.x1 <= j.x0 + jeu);
    if (suit) morceau!.push(j);
    else morceaux.push([j]);
  }
  const libelle = morceaux[morceaux.length - 1];
  const aGauche = morceaux.every(
    (m, n) =>
      n === 0 || Math.max(...m.map((j) => j.x1)) <= Math.min(...morceaux[n - 1]!.map((j) => j.x0)),
  );
  return morceaux.length > 1 && aGauche && /[:/]\s*$/u.test(libelle![libelle!.length - 1]!.texte)
    ? morceaux.reverse().flat()
    : suite;
}

/**
 * Les jetons dans l'ordre des jetons, ligne par ligne. La couche de texte d'un PDF écrit parfois
 * une ligne dans le désordre (24 décembre 2026, un relevé réel : le nom du titulaire écrit AVANT
 * son libellé « TITULAIRE : » ; la phrase du titulaire lisait alors la ligne suivante, le RIB) :
 * voir `libelleAvantSaValeur`. L'ordre des LIGNES reste celui des jetons : une carte de la DGI
 * écrit la valeur d'un libellé sur plusieurs lignes à la suite, que l'ordre de la page mêlerait à
 * la colonne voisine.
 */
function ordreDeLecture(jetons: readonly JetonDuSudoku[]): JetonDuSudoku[] {
  const suites: JetonDuSudoku[][] = [];
  for (const j of [...jetons].sort((a, b) => a.page - b.page || a.ordinal - b.ordinal)) {
    const suite = suites[suites.length - 1];
    if (suite && memeLigne(suite[suite.length - 1]!, j)) suite.push(j);
    else suites.push([j]);
  }
  return suites.flatMap(libelleAvantSaValeur);
}

/**
 * Les jetons dans l'ordre de la page, et l'intervalle de caractères de chacun dans le texte.
 *
 * Un blanc entre deux jetons d'une même ligne, un SAUT DE LIGNE entre deux lignes (11 décembre
 * 2026, la vraie carte de la DGI : la valeur est imprimée sur sa propre ligne, au-dessus de son
 * libellé — « Programmation informatique (02/12/2025) », puis « Activité principal ». Sans la
 * ligne, une phrase ne sait pas où la valeur commence). `\s` et les classes niées couvrent le
 * saut comme le blanc, et le motif s'applique avec `s` : `.` le couvre aussi. Un motif ne
 * distingue la ligne qu'en l'écrivant (`\n`) : `^` et `$` restent le début et la fin du texte.
 */
function texteDuPlan(jetons: readonly JetonDuSudoku[]) {
  const ordre = ordreDeLecture(jetons);
  let texte = "";
  const spans: { start: number; end: number; ref: RefDeJeton }[] = [];
  let precedent: JetonDuSudoku | null = null;
  for (const j of ordre) {
    if (texte !== "") texte += precedent && memeLigne(precedent, j) ? " " : "\n";
    precedent = j;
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
    // Chaque groupe lu, brut et cité : un champ de la grille, ou une partie d'une composition.
    const bruts: Record<string, { brut: string; refs: RefDeJeton[] }> = {};
    for (const [nom, brut] of Object.entries(m.groups ?? {})) {
      const [gs, ge] = indices?.[nom] ?? [-1, -1];
      if (brut === undefined || gs < 0) continue;
      const refs = spans.filter((s) => s.start < ge && s.end > gs).map((s) => s.ref);
      if (refs.length > 0) bruts[nom] = { brut, refs };
    }
    // Les champs que le motif COMPOSE de ses parties, quand toutes sont lues : la valeur
    // composée se normalise comme un groupe, et cite les jetons de chaque partie.
    for (const [nom, gabarit] of Object.entries(motif.composition)) {
      const parties = [...gabarit.matchAll(/\{([^{}]+)\}/gu)].map((p) => p[1]!);
      if (parties.length === 0 || parties.some((p) => !bruts[p])) continue;
      bruts[nom] = {
        brut: gabarit.replace(/\{([^{}]+)\}/gu, (_, p: string) =>
          SANS_POINTILLES(SANS_FIN(bruts[p]!.brut)),
        ),
        refs: parties.flatMap((p) => bruts[p]!.refs),
      };
    }
    for (const [nom, { brut, refs }] of Object.entries(bruts)) {
      const champ = champsDeLaGrille.get(nom);
      if (!champ) continue;
      const valeur = normaliser(champ, brut, contexte.regles, decimales, motif.traductions[nom]);
      if (typeof valeur !== "string") {
        refuses.push({ champ: nom, brut: SANS_FIN(brut), raison: valeur.refus });
        continue;
      }
      lus[nom] = { valeur, refs };
    }
    return lus;
  };

  for (const motif of [...(contexte.motifsDeLecture ?? [])].sort((a, b) => a.ordre - b.ordre)) {
    let re: RegExp;
    try {
      re = new RegExp(motif.motif, motif.repete ? "iudgs" : "iuds");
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
