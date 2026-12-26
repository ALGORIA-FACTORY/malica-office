/**
 * Les cases du matricule de la carte de la DGI, relues une à une, en grand (19 décembre 2026).
 *
 * ================================================================== POURQUOI
 *
 * La carte d'identification fiscale imprime son matricule en tableau de quatre cases, de
 * gauche à droite « N° établissement secondaire | Code catégorie | Code TVA | Matricule
 * fiscal » (`000 | M | A | 0909090S`). La clé s'imprime petite, à cheval sur le filet ou sur
 * son intitulé : lue avec la page, elle se fond dans l'intitulé, et la carte dit « Pas trouvé
 * sur la carte ». Agrandir la page n'y change rien (la boîte reste fondue) : il faut situer
 * chaque case, la découper et la relire SEULE, filets effacés, lignes cherchées dedans.
 *
 * ================================================== L'ENCRE NOIRE D'ABORD (26 décembre 2026)
 *
 * Le numéro s'imprime par-dessus son intitulé : c'est justement l'intitulé de SA case qui se lit
 * mal (« Mofiscal »), et une relecture qui part de lui ne part pas. Mais le formulaire est
 * imprimé en couleur et les valeurs en noir : le service rend l'encre noire seule (`/relire`,
 * `encre_noire`), et la rangée des valeurs s'y lit sans intitulé ni filet. La clé s'y reconnaît
 * à sa forme et à sa lettre ; les groupes sont sur sa ligne, chacun à son rang imprimé
 * (`ref.grille_cases.rang`) ou dans la colonne d'un intitulé lu. Chaque valeur est ensuite relue
 * SEULE, deux fois, sur deux autres séparations. Sans aucun intitulé lisible, la rangée se cherche dans la page entière. Une
 * photocopie (rien ne se sépare) garde la relecture par les intitulés, ci-dessous.
 *
 * ================================================== PAR LES INTITULÉS (19 décembre 2026)
 *
 * Décision du dirigeant (19 décembre 2026, PR C1), sans condition sur ce que la page a déjà lu :
 *
 *   1. chaque case se situe par son EN-TÊTE imprimé, français ou arabe (`ref.grille_cases`) ;
 *   2. chaque colonne s'attache par son intervalle horizontal [x0, x1], les en-têtes triés de
 *      gauche à droite ;
 *   3. chaque case se relit DEUX fois à la borne de relecture (`lecture.cote_de_relecture`) :
 *      la fenêtre entière, lignes détectées dedans et filets effacés ; puis la sous-bande qui
 *      commence sous la ligne de base de l'en-tête, filets effacés ;
 *   4. la clé se normalise par position (`cleDeLaCase`, Socle) ; elle n'est retenue que si les
 *      DEUX lectures rendent le même candidat unique, qui tient la règle de la lettre, avec des
 *      caractères au-dessus du seuil du pack (`lecture.confiance_du_caractere`) ;
 *   5. chaque groupe (code TVA, catégorie, établissement) a la forme que le format lui donne ;
 *      lu sur la page, il n'est gardé que si aucune relecture ne le contredit ; non lu, il
 *      n'est retenu que si les deux relectures concordent.
 *
 * Le matricule complet n'est rendu que si la clé et tous les groupes le sont. Sinon, rien
 * n'est composé : ce qui a été relu se rend à part (`CasesRelues`), et l'écran le dit tel quel.
 *
 * Ce module ne parle ni au réseau ni à la base pour lire : la relecture lui est donnée
 * (`relire`, le port du second lecteur), et ses épreuves la simulent.
 */
import {
  cleDeLaCase,
  lettreDeControle,
  normaliserMatricule,
  type FormatDuMatricule,
} from "@malica/socle/matricule";
import { comparable } from "@malica/socle/mot-comparable";
import type { PageToken } from "@malica/socle/ports/malica";

import type { Requete } from "../../db.ts";

import { geometrieDeLaPage, type BornesDeRelecture, type LecturesDeCellules } from "./paddle.ts";
import type { LectureDeCellule, LigneRelue } from "./relecture.ts";
import type { PageLue } from "./vision.ts";

/** Une case imprimée : le champ, sa place dans l'identifiant composé, ses en-têtes FR et AR. */
export interface CaseImprimee {
  readonly champ: string;
  /** 0 : le noyau et sa lettre ; n >= 1 : le n-ième groupe du format. */
  readonly groupe: number;
  /** Sa place dans le tableau imprimé, de gauche à droite, à partir de 1. */
  readonly rang: number;
  readonly entetes: readonly string[];
}

/** Les cases du matricule d'une grille, et la fenêtre relue autour de leurs en-têtes. */
export interface CasesDuMatricule {
  readonly cases: readonly CaseImprimee[];
  /**
   * En hauteurs d'en-tête : au-dessus, au-dessous, et la ligne de base au-dessus du bas de la
   * boîte de l'en-tête ; en largeur d'en-tête : de chaque côté.
   */
  readonly fenetre: {
    readonly dessus: number;
    readonly dessous: number;
    readonly cotes: number;
    readonly ligneDeBase: number;
  };
}

const FENETRE = {
  dessus: "lecture.case_fenetre_dessus",
  dessous: "lecture.case_fenetre_dessous",
  cotes: "lecture.case_fenetre_cotes",
  ligneDeBase: "lecture.case_ligne_de_base",
} as const;

/**
 * Les cases du matricule de la grille, au jour dit ; `null` quand la grille n'en porte pas. Une
 * grille qui en porte sans les réglages de la fenêtre lève : rien n'est supposé (R4).
 */
export async function lireLesCasesDuMatricule(
  db: Requete,
  packId: string,
  grilleCode: string,
  jour: string,
  identifiant: string,
): Promise<CasesDuMatricule | null> {
  const { rows: cases } = await db.query<{
    champ_code: string;
    groupe: number;
    rang: number;
    entetes_fr: string[];
    entetes_ar: string[];
  }>(
    `select c.champ_code, c.groupe, c.rang, c.entetes_fr, c.entetes_ar
       from ref.grille_cases c
       join ref_grilles_v g on g.id = c.grille_id
      where g.pack_version_id = $1 and g.code = $2 and c.identifiant = $4
        and g.valid_from <= $3::date and (g.valid_to is null or g.valid_to >= $3::date)
      order by c.groupe`,
    [packId, grilleCode, jour, identifiant],
  );
  if (cases.length === 0) return null;
  const { rows: params } = await db.query<{ code: string; value_num: string | null }>(
    `select distinct on (code) code, value_num from ref.socle_params
      where pack_version_id = $1 and code = any($2::text[])
        and valid_from <= $3::date and (valid_to is null or valid_to >= $3::date)
      order by code, valid_from desc`,
    [packId, Object.values(FENETRE), jour],
  );
  const param = (code: string): number => {
    const v = params.find((p) => p.code === code)?.value_num;
    if (v === null || v === undefined) throw new Error(`carte : réglage absent du pack : ${code}`);
    return Number(v);
  };
  return {
    cases: cases.map((c) => ({
      champ: c.champ_code,
      groupe: c.groupe,
      rang: c.rang,
      entetes: [...c.entetes_fr, ...c.entetes_ar],
    })),
    fenetre: {
      dessus: param(FENETRE.dessus),
      dessous: param(FENETRE.dessous),
      cotes: param(FENETRE.cotes),
      ligneDeBase: param(FENETRE.ligneDeBase),
    },
  };
}

/** Une boîte normalisée `[x0, y0, x1, y1]`. */
type Boite = readonly [number, number, number, number];

/** Un en-tête situé sur la page, et la case qu'il désigne. */
interface EnteteSitue {
  readonly case: CaseImprimee;
  readonly boite: Boite;
}

/** Un mot, comparé sans casse, sans accent et sans ponctuation (« N° » et « n » se valent). */
const motComparable = (s: string) => comparable(s).replace(/[^\p{L}\p{N}]/gu, "");

/** Deux jetons sur la même ligne imprimée : leurs hauteurs se recouvrent de moitié au moins. */
function memeLigne(a: PageToken, b: PageToken): boolean {
  return memeRangee([a.x0, a.y0, a.x1, a.y1], [b.x0, b.y0, b.x1, b.y1]);
}

/**
 * Les en-têtes des cases sur la page. Un en-tête se lit mot pour mot sur des jetons qui se
 * suivent sur une même ligne ; son dernier mot peut être collé à la valeur (« Fiscal0909090S »).
 * Deux occurrences d'une même case qui ne se recouvrent pas en largeur : la case est ambiguë, elle
 * n'est pas situee. Le français et l'arabe d'une même case, l'un au-dessus de l'autre, se
 * réunissent.
 */
export function situerLesEntetes(
  tokens: readonly PageToken[],
  cases: readonly CaseImprimee[],
): EnteteSitue[] {
  const plan = [...tokens].sort((a, b) => a.ordinal - b.ordinal);
  const mots = plan.flatMap((t) =>
    t.text
      .split(/\s+/u)
      .map(motComparable)
      .filter((m) => m.length > 0)
      .map((m) => ({ m, t })),
  );
  const situes: EnteteSitue[] = [];
  for (const c of cases) {
    const trouvees: Boite[] = [];
    for (const entete of c.entetes) {
      const cible = entete
        .split(/\s+/u)
        .map(motComparable)
        .filter((m) => m.length > 0);
      if (cible.length === 0) continue;
      for (let i = 0; i + cible.length <= mots.length; i++) {
        const suite = mots.slice(i, i + cible.length);
        const egal = suite.every((x, k) =>
          k === cible.length - 1 ? x.m.startsWith(cible[k]!) : x.m === cible[k],
        );
        if (!egal) continue;
        if (!suite.every((x, k) => k === 0 || memeLigne(suite[k - 1]!.t, x.t))) continue;
        const ts = suite.map((x) => x.t);
        trouvees.push([
          Math.min(...ts.map((t) => t.x0)),
          Math.min(...ts.map((t) => t.y0)),
          Math.max(...ts.map((t) => t.x1)),
          Math.max(...ts.map((t) => t.y1)),
        ]);
      }
    }
    if (trouvees.length === 0) continue;
    const recouvrent = (a: Boite, b: Boite) => Math.min(a[2], b[2]) > Math.max(a[0], b[0]);
    if (!trouvees.every((b) => trouvees.every((a) => recouvrent(a, b)))) continue;
    situes.push({
      case: c,
      boite: [
        Math.min(...trouvees.map((b) => b[0])),
        Math.min(...trouvees.map((b) => b[1])),
        Math.max(...trouvees.map((b) => b[2])),
        Math.max(...trouvees.map((b) => b[3])),
      ],
    });
  }
  return situes;
}

/**
 * La colonne de chaque case située, et ses boîtes à relire : la fenêtre entière (première
 * lecture), la sous-bande sous la ligne de base de l'en-tête et, pour une valeur imprimée
 * au-dessus de son intitulé, la bande au-dessus de l'en-tête (seconde lecture).
 */
interface CaseARelire {
  readonly case: CaseImprimee;
  readonly colonne: readonly [number, number];
  readonly fenetre: Boite;
  readonly sousBande: Boite;
  readonly bandeHaute: Boite;
}

const borne = (v: number) => Math.min(1, Math.max(0, v));

/** Les colonnes, de gauche à droite, bornées par les milieux entre en-têtes voisins. */
export function casesARelire(
  situes: readonly EnteteSitue[],
  fenetre: CasesDuMatricule["fenetre"],
): CaseARelire[] {
  const tries = [...situes].sort((a, b) => a.boite[0] + a.boite[2] - (b.boite[0] + b.boite[2]));
  return tries.map((s, i) => {
    const [x0, y0, x1, y1] = s.boite;
    const largeur = x1 - x0;
    const hauteur = y1 - y0;
    const avant = tries[i - 1];
    const apres = tries[i + 1];
    const gauche = borne(avant ? (avant.boite[2] + x0) / 2 : x0 - fenetre.cotes * largeur);
    const droite = borne(apres ? (x1 + apres.boite[0]) / 2 : x1 + fenetre.cotes * largeur);
    const haut = borne(y0 - fenetre.dessus * hauteur);
    const bas = borne(y1 + fenetre.dessous * hauteur);
    return {
      case: s.case,
      colonne: [gauche, droite] as const,
      fenetre: [gauche, haut, droite, bas] as const,
      // sous la ligne de base de l'en-tête (ses jambages au-dessous)
      sousBande: [gauche, borne(y1 - fenetre.ligneDeBase * hauteur), droite, bas] as const,
      bandeHaute: [gauche, haut, droite, borne(y0)] as const,
    };
  });
}

/**
 * Une colonne ne vaut que bornée des deux côtés : ses voisines imprimées (`rang`) sont situées.
 * Sinon elle s'étend sur la case d'à côté, et la valeur de l'une passerait pour celle de l'autre
 * (l'intitulé « Code TVA » illisible, son « D » attribué à la catégorie).
 */
function colonneBornee(
  c: CaseImprimee,
  situees: readonly CaseImprimee[],
  cases: readonly CaseImprimee[],
): boolean {
  return cases.every((v) => Math.abs(v.rang - c.rang) !== 1 || situees.includes(v));
}

/** Le texte d'une lecture et la probabilité de chaque caractère, quand elle les donne tous. */
interface TexteRelu {
  readonly texte: string;
  readonly caracteres: readonly number[] | null;
  readonly confiance: number;
  /** La boîte de ce qui a été lu, dans la page de `/lire`, quand la détection la donne. */
  readonly boite: Boite | null;
}

/**
 * Le texte d'une relecture dans sa colonne : les lignes détectées dont le centre tombe dans la
 * colonne, de haut en bas ; sans détection (un service d'avant), le texte de la boîte.
 */
function texteDansLaColonne(
  lecture: LectureDeCellule | undefined,
  colonne: readonly [number, number],
): TexteRelu | null {
  if (!lecture) return null;
  if (!lecture.lignes) {
    return {
      texte: lecture.texte,
      caracteres: lecture.caracteres ?? null,
      confiance: lecture.confiance,
      boite: null,
    };
  }
  const dedans = lecture.lignes.filter((l) => {
    const cx = (l.boite[0] + l.boite[2]) / 2;
    return cx >= colonne[0] && cx <= colonne[1];
  });
  if (dedans.length === 0) return null;
  const texte = dedans.map((l) => l.texte).join(" ");
  const caracteres = dedans.every((l) => l.caracteres)
    ? dedans.flatMap((l, k) => [...(k > 0 ? [1] : []), ...l.caracteres!])
    : null;
  return {
    texte,
    caracteres: caracteres && caracteres.length === texte.length ? caracteres : null,
    confiance: Math.min(...dedans.map((l) => l.confiance)),
    boite: [
      Math.min(...dedans.map((l) => l.boite[0])),
      Math.min(...dedans.map((l) => l.boite[1])),
      Math.max(...dedans.map((l) => l.boite[2])),
      Math.max(...dedans.map((l) => l.boite[3])),
    ],
  };
}

/**
 * La valeur d'un groupe lue dans une case : le texte sans les mots de ses en-têtes, de la forme
 * que le format donne au groupe (une lettre, ou n chiffres, les glyphes confondus réparés). Rien
 * d'autre ne doit rester : un texte de trop n'est pas une valeur.
 */
function valeurDuGroupe(
  texte: string,
  c: CaseImprimee,
  forme: "lettre" | number,
  format: FormatDuMatricule,
): string | null {
  const aOter = new Set(
    c.entetes.flatMap((e) => e.split(/\s+/u).map(motComparable)).filter((m) => m.length > 0),
  );
  // « À » pour « A » : une lettre de case ne porte pas d'accent, le bruit de l'image si.
  const reste = texte
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/\s+/u)
    .filter((m) => !aOter.has(motComparable(m)))
    .join("")
    .replace(/[^0-9A-Za-z|]/g, "")
    .toUpperCase();
  if (forme === "lettre") return /^[A-Z]$/.test(reste) ? reste : null;
  const chiffres = [...reste]
    .map((x) => (/[0-9]/.test(x) ? x : format.confusions.find((g) => g.glyphe === x)?.chiffre))
    .join("");
  return chiffres.length === forme && /^[0-9]+$/.test(chiffres) && [...reste].length === forme
    ? chiffres
    : null;
}

/** Ce que les cases ont rendu, relues une à une. */
export interface CasesRelues {
  /** Le matricule complet, quand la clé et chaque groupe sont retenus ; sinon `null`. */
  readonly complet: string | null;
  /** La clé retenue (deux lectures, un candidat, la règle, le seuil), ou `null`. */
  readonly cle: string | null;
  /** La valeur retenue de chaque groupe du format, dans l'ordre du format ; `null` sinon. */
  readonly groupes: readonly (string | null)[];
  /** Où la clé a été relue, dans la page de `/lire` : sa ligne détectée, sinon sa fenêtre. */
  readonly boite: Boite | null;
  readonly page: number;
}

/** Le port du second lecteur (`relireDesCellules`), donné : les épreuves le simulent. */
export type Relire = (
  image: Uint8Array,
  boites: readonly (readonly [number, number, number, number])[],
  bornes: BornesDeRelecture,
) => Promise<LecturesDeCellules | null>;

/** Ce qu'une relecture des cases reçoit. */
interface DemandeDeRelecture {
  readonly tokens: readonly PageToken[];
  readonly page: PageLue;
  readonly octets: Uint8Array;
  readonly cases: CasesDuMatricule;
  readonly format: FormatDuMatricule;
  readonly coteDeRelecture: number;
  /** La probabilité d'un caractère sous laquelle il ne se croit pas (`lecture.confiance_du_caractere`). */
  readonly seuil: number;
  /** Ce que la page a lu de chaque groupe (1..n), s'il l'a lu. */
  readonly lusSurLaPage: Readonly<Record<number, string | null | undefined>>;
  readonly relire: Relire;
}

/**
 * Relire les cases du matricule : dans l'encre noire d'abord, par les intitulés ensuite. `null`
 * quand rien ne se relit (le second lecteur absent, ni rangée ni intitulé de la clé). Deux
 * lectures qui se contredisent, entre elles ou avec la page, ne composent rien.
 */
export async function relireLesCasesDuMatricule(
  p: DemandeDeRelecture,
): Promise<CasesRelues | null> {
  const surLaPage = p.tokens.filter((t) => t.page === p.page.page);
  const situes = situerLesEntetes(surLaPage, p.cases.cases);
  const encre = await relireDansLEncreNoire(p, situes);
  if (encre?.complet) return encre;
  const intitules = await relireParLesIntitules(p, situes);
  if (!encre || !intitules) return encre ?? intitules;
  // Un seul des deux chemins répond, jamais un mélange. Ce que l'encre noire a lu ne peut qu'en
  // retirer une valeur : une lecture contraire, même non retenue, et elle tombe.
  const choisi: CasesRelues = intitules.complet || !encre.cle ? intitules : encre;
  const contredite = (valeur: string | null, lues: readonly string[]) =>
    valeur !== null && lues.some((v) => v !== valeur);
  const cle =
    contredite(choisi.cle, encre.lues.cle) || (intitules.cle ?? choisi.cle) !== choisi.cle
      ? null
      : choisi.cle;
  const groupes = choisi.groupes.map((g, i) =>
    contredite(g, encre.lues.groupes[i] ?? []) ? null : g,
  );
  const entier = cle !== null && groupes.every((g) => g !== null);
  return { ...choisi, complet: entier ? choisi.complet : null, cle, groupes };
}

/** Les cases relues dans l'encre noire, et TOUT ce qui y a été lu, retenu ou non. */
interface CasesDeLEncre extends CasesRelues {
  readonly lues: {
    readonly cle: readonly string[];
    readonly groupes: readonly (readonly string[])[];
  };
}

/** Les signes d'un texte qui comptent dans une case : des lettres et des chiffres. */
const signes = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, "");

/**
 * La rangée des valeurs, lue dans l'encre noire de la carte (voir l'en-tête du fichier). `null`
 * quand aucune encre ne se sépare, ou qu'aucune clé UNIQUE ne tient sa forme et sa lettre.
 */
async function relireDansLEncreNoire(
  p: DemandeDeRelecture,
  situes: readonly EnteteSitue[],
): Promise<CasesDeLEncre | null> {
  const caseDeLaCle = p.cases.cases.find((c) => c.groupe === 0);
  if (!caseDeLaCle) return null;
  const bornes: BornesDeRelecture = {
    ...geometrieDeLaPage(p.page),
    cote: p.coteDeRelecture,
    effacerTraits: true,
    encreNoire: 1,
  };

  // Où chercher : la bande des intitulés lus, sur toute la largeur ; sans eux, la page.
  const page: Boite = [0, 0, 1, 1];
  const hauteur = Math.max(0, ...situes.map((s) => s.boite[3] - s.boite[1]));
  const bande: Boite = [
    0,
    borne(Math.min(...situes.map((s) => s.boite[1])) - p.cases.fenetre.dessus * hauteur),
    1,
    borne(Math.max(...situes.map((s) => s.boite[3])) + p.cases.fenetre.dessous * hauteur),
  ];
  const lireLesLignes = async (zone: Boite): Promise<readonly LigneRelue[] | null> => {
    const lecture = (await p.relire(p.octets, [zone], { ...bornes, detecter: true }))?.[0];
    return lecture?.encreNoire ? (lecture.lignes ?? null) : null;
  };
  /** Les lignes qui sont une clé entière, et rien d'autre : sa longueur, sa forme, sa lettre. */
  const clesDe = (lignes: readonly LigneRelue[]) =>
    lignes.flatMap((ligne) => {
      if (signes(ligne.texte).length !== p.format.noyau + 1) return [];
      const { cle } = cleDeLaCase(ligne.texte, p.format, ligne.caracteres);
      return cle ? [{ cle, ligne }] : [];
    });
  let lignes = await lireLesLignes(situes.length > 0 ? bande : page);
  if (!lignes) return null;
  let cles = clesDe(lignes);
  // La bande n'a pas la clé (un intitulé lu ailleurs sur la carte) : la page entière.
  if (cles.length === 0 && situes.length > 0) {
    lignes = (await lireLesLignes(page)) ?? [];
    cles = clesDe(lignes);
  }
  if (new Set(cles.map((c) => c.cle)).size !== 1) return null;
  const { ligne: ligneDeLaCle } = cles[0]!;

  // La rangée : ce qui est sur la ligne de la clé, de gauche à droite.
  const centre = (b: Boite) => (b[0] + b[2]) / 2;
  const surLaLigne = lignes
    .filter((l) => signes(l.texte).length > 0 && memeRangee(l.boite, ligneDeLaCle.boite))
    .sort((a, b) => centre(a.boite) - centre(b.boite));
  const parRang = [...p.cases.cases].sort((a, b) => a.rang - b.rang);
  // Rien n'est une case hors du tableau : une tache au bord de la feuille en sort, quand les
  // deux bouts de la rangée se reconnaissent (la première case par sa forme, la clé au bout).
  const premiere = parRang[0]!;
  const formeDeLaPremiere = p.format.groupes[premiere.groupe - 1];
  const debuts = surLaLigne.filter(
    (l) =>
      formeDeLaPremiere !== undefined &&
      valeurDuGroupe(l.texte, premiere, formeDeLaPremiere, p.format) !== null,
  );
  const rangee =
    debuts.length === 1 && parRang.at(-1) === caseDeLaCle
      ? surLaLigne.slice(surLaLigne.indexOf(debuts[0]!), surLaLigne.indexOf(ligneDeLaCle) + 1)
      : surLaLigne;
  // Les colonnes des intitulés lus ; la clé, elle, est située par sa propre ligne.
  const colonnes = casesARelire(
    [
      ...situes.filter((s) => s.case.groupe !== 0),
      { case: caseDeLaCle, boite: ligneDeLaCle.boite },
    ],
    p.cases.fenetre,
  );
  const colonneDe = (c: CaseImprimee) => colonnes.find((x) => x.case === c)?.colonne;
  const situees = colonnes.map((x) => x.case);
  const dansSaColonne = (c: CaseImprimee, l: LigneRelue) => {
    const colonne = colonneDe(c);
    return !colonne || (centre(l.boite) >= colonne[0] && centre(l.boite) <= colonne[1]);
  };
  const auRang =
    rangee.length === parRang.length &&
    rangee.every((l, k) => (l === ligneDeLaCle) === (parRang[k] === caseDeLaCle)) &&
    rangee.every((l, k) => dansSaColonne(parRang[k]!, l));

  /** La ligne de chaque case, ou sa colonne quand la détection n'y a rien vu. */
  const places = p.cases.cases.flatMap((c) => {
    if (c === caseDeLaCle) return [{ case: c, ligne: ligneDeLaCle, boite: ligneDeLaCle.boite }];
    if (auRang) {
      const ligne = rangee[parRang.indexOf(c)]!;
      return [{ case: c, ligne, boite: ligne.boite }];
    }
    const colonne = colonneDe(c);
    if (!colonne || !colonneBornee(c, situees, p.cases.cases)) return [];
    const dedans = rangee.filter((l) => l !== ligneDeLaCle && dansSaColonne(c, l));
    if (dedans.length > 1) return [];
    const ligne = dedans[0] ?? null;
    const [, haut, , bas] = ligneDeLaCle.boite;
    return [{ case: c, ligne, boite: ligne?.boite ?? [colonne[0], haut, colonne[1], bas] }];
  });

  // Chaque valeur, relue seule sur deux images de plus, chacune à sa borne et à son réglage de
  // l'encre : aucune des trois lectures ne recopie l'autre.
  const boites = places.map((x) => x.boite as Boite);
  const [enGrand, aLaPage] = await Promise.all([
    p.relire(p.octets, boites, { ...bornes, encreNoire: 2 }),
    p.relire(p.octets, boites, { ...bornes, cote: bornes.coteLue, encreNoire: 3 }),
  ]);
  const croire = (l: LectureDeCellule | LigneRelue, confiance: number | null) =>
    (confiance ?? l.confiance) >= p.seuil;
  /** Les lectures d'une case qui se croient : deux au moins, et toutes la même. */
  const concordantes = (valeurs: readonly (string | null)[]): string | null => {
    const lues = valeurs.filter((v) => v !== null);
    return lues.length >= 2 && new Set(lues).size === 1 ? lues[0]! : null;
  };
  /**
   * Une boîte où aucune couleur ne se voit (une valeur loin de son intitulé) n'a rien à
   * séparer : elle est déjà en encre noire, sa lecture vaut.
   */
  const lecturesDe = (k: number) =>
    [places[k]!.ligne, enGrand?.[k], aLaPage?.[k]].filter((l) => l !== null && l !== undefined);

  const kCle = places.findIndex((x) => x.case === caseDeLaCle);
  const clesLues = lecturesDe(kCle).map((l) => {
    const lue = cleDeLaCase(l.texte, p.format, l.lettres ?? l.caracteres);
    return lue.cle && croire(l, lue.confiance) ? lue.cle : null;
  });
  const cle = concordantes(clesLues);
  const groupesLus: string[][] = p.format.groupes.map(() => []);
  let contredit = false;
  const groupes = p.format.groupes.map((forme, i): string | null => {
    const surPage = p.lusSurLaPage[i + 1]?.trim().toUpperCase() || null;
    const k = places.findIndex((x) => x.case.groupe === i + 1);
    const lectures = (k < 0 ? [] : lecturesDe(k)).flatMap((l) => {
      const valeur = valeurDuGroupe(l.texte, places[k]!.case, forme, p.format);
      // une lettre se juge sans sa casse ni un accent : la case imprime des capitales
      const sure = forme === "lettre" && l.lettres?.length ? Math.min(...l.lettres) : null;
      return valeur === null ? [] : [{ valeur, crue: croire(l, sure) }];
    });
    groupesLus[i] = lectures.map((l) => l.valeur);
    const crues = lectures.map((l) => (l.crue ? l.valeur : null));
    if (surPage && crues.some((v) => v !== null && v !== surPage)) contredit = true;
    // Aucune lettre de contrôle ne garde un groupe (« E » se lit « F ») : une seule lecture
    // discordante, même peu sûre, et il ne se retient pas.
    const uneSeule = new Set(lectures.map((l) => l.valeur)).size === 1;
    return surPage ?? (uneSeule ? concordantes(crues) : null);
  });
  return {
    complet: contredit ? null : composer(cle, groupes, p.format),
    cle,
    groupes: contredit ? groupes.map(() => null) : groupes,
    boite: ligneDeLaCle.boite,
    page: p.page.page,
    lues: { cle: clesLues.filter((c) => c !== null), groupes: groupesLus },
  };
}

/** Deux boîtes sur la même rangée : leurs hauteurs se recouvrent de moitié au moins. */
function memeRangee(a: Boite, b: Boite): boolean {
  return Math.min(a[3], b[3]) - Math.max(a[1], b[1]) >= 0.5 * Math.min(a[3] - a[1], b[3] - b[1]);
}

/** Le matricule complet : la clé et chaque groupe retenus, sa lettre conforme ; sinon `null`. */
function composer(
  cle: string | null,
  groupes: readonly (string | null)[],
  format: FormatDuMatricule,
): string | null {
  if (!cle || groupes.some((g) => g === null)) return null;
  const lu = normaliserMatricule([cle, ...groupes].join(format.separateur), format);
  return lu.forme === "complete" && lu.complet && lettreDeControle(lu, format) === "conforme"
    ? lu.complet
    : null;
}

/** Par les intitulés : la fenêtre de chaque case, puis sa sous-bande (19 décembre 2026). */
async function relireParLesIntitules(
  p: DemandeDeRelecture,
  situes: readonly EnteteSitue[],
): Promise<CasesRelues | null> {
  if (!situes.some((s) => s.case.groupe === 0)) return null;
  const aRelire = casesARelire(situes, p.cases.fenetre);
  const bornes: BornesDeRelecture = {
    ...geometrieDeLaPage(p.page),
    cote: p.coteDeRelecture,
  };
  const [entieres, bandes] = await Promise.all([
    p.relire(
      p.octets,
      aRelire.map((c) => c.fenetre),
      { ...bornes, detecter: true, effacerTraits: true },
    ),
    p.relire(p.octets, [...aRelire.map((c) => c.sousBande), ...aRelire.map((c) => c.bandeHaute)], {
      ...bornes,
      effacerTraits: true,
    }),
  ]);
  if (!entieres || !bandes) return null;
  /** La seconde lecture d'une case : sous l'en-tête, sinon au-dessus. */
  const secondes = (j: number) =>
    [bandes[j], bandes[aRelire.length + j]].map((l) => texteDansLaColonne(l, aRelire[j]!.colonne));

  const croire = (t: TexteRelu, confiance: number | null) => (confiance ?? t.confiance) >= p.seuil;

  // La clé : deux lectures, un même candidat unique, au-dessus du seuil.
  let cle: string | null = null;
  let boite: Boite | null = null;
  const k = aRelire.findIndex((c) => c.case.groupe === 0);
  const a = texteDansLaColonne(entieres[k], aRelire[k]!.colonne);
  const b = secondes(k)
    .map((t) => (t ? { t, c: cleDeLaCase(t.texte, p.format, t.caracteres) } : null))
    .find((x) => x?.c.cle);
  if (a && b) {
    const ca = cleDeLaCase(a.texte, p.format, a.caracteres);
    if (ca.cle && ca.cle === b.c.cle && croire(a, ca.confiance) && croire(b.t, b.c.confiance)) {
      cle = ca.cle;
      boite = a.boite ?? aRelire[k]!.fenetre;
    }
  }

  // Les groupes : lus sur la page et jamais contredits, ou relus deux fois à l'identique.
  const situees = aRelire.map((c) => c.case);
  let contredit = false;
  const groupes = p.format.groupes.map((forme, i): string | null => {
    const n = i + 1;
    const surPage = p.lusSurLaPage[n]?.trim().toUpperCase() || null;
    const j = aRelire.findIndex((c) => c.case.groupe === n);
    const valeur = (t: TexteRelu | null) =>
      t && croire(t, null) ? valeurDuGroupe(t.texte, aRelire[j]!.case, forme, p.format) : null;
    const lues =
      j < 0 || !colonneBornee(aRelire[j]!.case, situees, p.cases.cases)
        ? []
        : [
            valeur(texteDansLaColonne(entieres[j], aRelire[j]!.colonne)),
            secondes(j)
              .map(valeur)
              .find((v) => v !== null) ?? null,
          ];
    if (surPage) {
      if (lues.some((v) => v !== null && v !== surPage)) contredit = true;
      return surPage;
    }
    const [premiere, seconde] = lues;
    return premiere != null && premiere === seconde ? premiere : null;
  });

  return {
    complet: contredit ? null : composer(cle, groupes, p.format),
    cle,
    groupes: contredit ? groupes.map(() => null) : groupes,
    boite,
    page: p.page.page,
  };
}
