/**
 * LA RELECTURE GUIDÉE PAR LA CONTRADICTION — relire les seules cellules que l'arithmétique
 * de la pièce désigne.
 *
 * ================================================================== POURQUOI
 *
 * Banc sans IA du 4 novembre 2026 : sur les photos et les scans, environ 1 000 cellules de
 * lignes restaient muettes alors que les totaux de la pièce étaient prouvés. L'OCR avait
 * mal lu une ou deux cellules dans la ligne (« 73.950 » lu « 71.950 », « 1 » lu « T ») :
 * le tableau ne fermait plus, et TOUTES ses lignes se taisaient. Lue SEULE, dans sa boîte,
 * la même cellule se lit juste (algoria-028 : 0,94 et 0,99).
 *
 * ================================================================== CE QUI SE FAIT
 *
 * Quand le centre est prouvé (le total HT a sa valeur et son jeton) et que les lignes ne
 * le sont pas, les cellules des rangées d'articles — au-dessus du total HT, deux montants à
 * décimales au moins — sont relues une à une par le second lecteur (`POST /relire`). Une relecture ne
 * remplace la lecture d'un jeton que si elle est plus sûre que lui. Puis le moteur rejoue :
 * la preuve reste l'arithmétique, rien n'est affirmé par la relecture elle-même.
 */
import type { SortieDuSudoku } from "@malica/sudoku";

import type { PageToken } from "./token-plan.ts";

/**
 * Une cellule relue seule : son texte et la confiance du lecteur ; et, quand le service les
 * donne, la probabilité de chaque caractère et, après chacun, celle d'une lettre non émise
 * (`caracteres`, `manques`, une valeur par caractère du texte).
 */
export interface LectureDeCellule {
  readonly texte: string;
  readonly confiance: number;
  readonly caracteres?: readonly number[];
  readonly manques?: readonly number[];
  /**
   * La probabilité de chaque lettre, sans casse ni accent (26 décembre 2026) : « P » à 0,61 et
   * « p » à 0,37 font la même lettre à 0,98. Pour une case qui n'imprime que des capitales.
   */
  readonly lettres?: readonly number[];
  /**
   * Les lignes que la relecture a DÉTECTÉES dans la boîte (`/relire` avec `detecter`, 19
   * décembre 2026), de haut en bas, chacune avec sa boîte normalisée dans la page de `/lire`.
   * Absentes sans détection, ou d'un service d'avant.
   */
  readonly lignes?: readonly LigneRelue[];
  /**
   * La boîte a été lue dans son encre NOIRE seule, le formulaire de couleur effacé (`/relire`
   * avec `encre_noire`, 26 décembre 2026). Absent : rien ne s'y séparait (une photocopie), ou
   * le service est d'avant.
   */
  readonly encreNoire?: true;
}

/** Une ligne détectée dans une boîte relue : sa lecture et sa boîte dans la page de `/lire`. */
export interface LigneRelue {
  readonly texte: string;
  readonly confiance: number;
  readonly caracteres?: readonly number[];
  readonly lettres?: readonly number[];
  readonly boite: readonly [number, number, number, number];
}

/** Une cellule n'est pas plus longue (un montant, une quantité, un taux, une remise). */
const SIGNES_D_UNE_CELLULE = 12;
/** Une rangée d'articles porte au moins tant de montants à décimales (un prix, un montant). */
const MONTANTS_D_UNE_RANGEE = 2;

/** Un montant à décimales, tel qu'une cellule l'imprime : « 3 020,000 », « 451.25 ». */
const MONTANT_A_DECIMALES = /\d[.,]\d{2,3}\D?$/u;

type Bande = Pick<PageToken, "page" | "y0" | "y1">;

const recouvrent = (a: Bande, b: Bande) =>
  a.page === b.page &&
  Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0);

/** Les indices des jetons à relire, ou aucun quand rien ne contredit la lecture. */
export function cellulesContredites(
  tokens: readonly PageToken[],
  sortie: SortieDuSudoku,
  champTotal: string,
): number[] {
  if (sortie.issue !== "prouvee" || sortie.lignes?.statut === "prouve") return [];
  const ref = sortie.champs[champTotal]?.refs?.[0];
  const total = ref
    ? tokens.find((t) => t.page === ref.page && t.ordinal === ref.ordinal)
    : undefined;
  if (!total) return [];
  const chiffre = (t: PageToken) => /\d/u.test(t.text);
  const decimal = (t: PageToken) => MONTANT_A_DECIMALES.test(t.text.trim());
  const dessus = tokens
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.page === total.page && t.y1 <= total.y0 + 0.5 * (total.y1 - total.y0));
  // Les rangées d'articles : au moins deux montants à décimales (un prix, un montant) — pas
  // l'en-tête de la pièce, dont le téléphone ou le RIB portent des chiffres sans décimales.
  const rangees = dessus.filter(
    ({ t }) =>
      dessus.filter(({ t: u }) => decimal(u) && recouvrent(t, u)).length >= MONTANTS_D_UNE_RANGEE,
  );
  return rangees
    .filter(({ t }) => t.text.trim().length <= SIGNES_D_UNE_CELLULE)
    .filter(({ t }) => chiffre(t) || t.text.trim().length <= 2)
    .filter(({ t }) => !recouvrent(t, total))
    .map(({ i }) => i);
}

/*
 * ================================================== LE MOINS SÛR CONTRE LE MOINS SÛR
 *
 * 11 décembre 2026 (lot 1, audit de la chaîne de lecture). La relecture remplaçait un jeton
 * quand la confiance MOYENNE de la cellule relue passait celle de la LIGNE du jeton : une
 * relecture à 0,97 de moyenne dont un chiffre est lu à 0,40 l'emportait sur un jeton dont le
 * caractère le moins sûr est à 0,80. Un montant se lit chiffre par chiffre : c'est le plus
 * faible qui dit s'il est sûr. On compare donc le moins sûr au moins sûr — le caractère le
 * moins sûr de la relecture (`caracteres`) contre celui du jeton (`faible`) — et, sans eux,
 * comme avant. La preuve, elle, reste l'arithmétique (`relectureRetenue`).
 */

/** La sûreté d'une relecture : son caractère le moins sûr, sinon sa confiance. */
function sureteDeLaRelecture(l: LectureDeCellule): number {
  return l.caracteres?.length ? Math.min(...l.caracteres) : l.confiance;
}

/** La sûreté d'un jeton : son caractère le moins sûr, sinon la confiance de sa ligne. */
function sureteDuJeton(t: PageToken): number {
  return t.faible ?? t.confidence ?? 0;
}

/** Le plan, chaque jeton relu remplacé quand sa relecture est plus sûre que lui. */
export function avecLesRelectures(
  tokens: readonly PageToken[],
  indices: readonly number[],
  lectures: readonly LectureDeCellule[],
): PageToken[] {
  const out = [...tokens];
  indices.forEach((i, k) => {
    const l = lectures[k];
    const t = out[i]!;
    if (!l || !l.texte.trim() || l.texte.trim() === t.text.trim()) return;
    if (sureteDeLaRelecture(l) <= sureteDuJeton(t)) return;
    // Le jeton relu porte les doutes de SA relecture, pas ceux de la lecture qu'il remplace.
    const { faible: _f, manque: _m, ...sansDoute } = t;
    out[i] = {
      ...sansDoute,
      text: l.texte.trim(),
      confidence: l.confiance,
      ...(l.caracteres?.length ? { faible: Math.min(...l.caracteres) } : {}),
      // le manque entre deux caractères, pas après le dernier : là commence le blanc (`paddle.ts`)
      ...(l.manques?.length
        ? { manque: l.manques.length > 1 ? Math.max(...l.manques.slice(0, -1)) : 0 }
        : {}),
    };
  });
  return out;
}

/*
 * ============================================================ LA RELECTURE ZOOMÉE
 *
 * 6 décembre 2026, jeu des factures tunisiennes : des numéros et des dates nets à l'image
 * (« 2026-0118 ») restaient « à vérifier », un de leurs caractères lu à 0,73 par l'OCR de la
 * page. Relu SEUL, dans sa boîte agrandie, le même jeton se lit sans le bruit de la page. Si
 * la seconde lecture rend EXACTEMENT le même texte avec assurance, ce sont deux lectures
 * indépendantes qui s'accordent : le jeton est marqué `relu`, et le moteur ne le tient plus
 * pour incertain. Une seconde lecture différente ou peu sûre ne change rien : la valeur reste
 * signalée. Rien n'est jamais remplacé par la relecture elle-même.
 */

/** Les genres des champs dont la valeur se relit seule : un identifiant, une date. */
const GENRES_RELUS: ReadonlySet<string> = new Set(["identifiant", "date"]);

/**
 * Les indices des jetons d'en-tête à relire : ceux que cite un champ d'identifiant ou de
 * date de la grille resté SIGNALÉ. Un jeton écrit en arabe ne se relit que si `arabe` : le
 * second lecteur ne relit l'arabe qu'avec son modèle arabe, et ne confirme un tel jeton que
 * s'il répond l'avoir relu en arabe (`confirmablesEnArabe`).
 */
export function jetonsDEnTeteARelire(
  tokens: readonly PageToken[],
  sortie: SortieDuSudoku,
  genres: ReadonlyMap<string, string>,
  arabe = false,
): number[] {
  const indices = new Set<number>();
  for (const [code, champ] of Object.entries(sortie.champs)) {
    if (champ?.statut !== "signale" || !GENRES_RELUS.has(genres.get(code) ?? "")) continue;
    for (const r of champ.refs ?? []) {
      const i = tokens.findIndex((t) => t.page === r.page && t.ordinal === r.ordinal);
      if (i < 0 || tokens[i]!.relu) continue;
      const texte = tokens[i]!.text;
      if (!/[\p{N}]/u.test(texte) || (!arabe && /\p{Script=Arabic}/u.test(texte))) continue;
      indices.add(i);
    }
  }
  return [...indices].sort((a, b) => a - b);
}

/**
 * Les jetons relus : marqués `relu` quand la seconde lecture rend le même texte (espaces
 * ôtés) avec une confiance au moins égale à `seuil` (la confiance du texte du pack).
 */
export function avecLesConfirmations(
  tokens: readonly PageToken[],
  indices: readonly number[],
  lectures: readonly LectureDeCellule[],
  seuil: number,
): PageToken[] {
  const out = [...tokens];
  // le deux-points d'une étiquette que l'OCR colle au jeton n'est pas un caractère de la valeur
  const net = (s: string) => s.replace(/[\s:]+/gu, "");
  indices.forEach((i, k) => {
    const l = lectures[k];
    const t = out[i]!;
    if (!l || l.confiance < seuil || net(l.texte) !== net(t.text) || !net(t.text)) return;
    out[i] = { ...t, relu: true };
  });
  return out;
}

/**
 * Les indices relus que la seconde lecture peut confirmer : tous si le service a relu en arabe
 * (`arabe` : sa réponse), sinon ceux dont le texte n'a pas d'arabe — le modèle latin, devant un
 * mot arabe, rend du bruit.
 */
export function confirmablesEnArabe(
  tokens: readonly PageToken[],
  indices: readonly number[],
  arabe: boolean,
): number[] {
  return arabe ? [...indices] : indices.filter((i) => !/\p{Script=Arabic}/u.test(tokens[i]!.text));
}

/*
 * ============================================================ LA LECTURE PAR L'IA
 *
 * 9 décembre 2026, décision du dirigeant : quand le moteur n'a pas su lire une zone — ici, une
 * cellule que l'arithmétique contredit et que le second lecteur n'a pas su relire —, un modèle de
 * vision la lit, découpée seule (`zones-par-ia.ts`). Son texte remplace celui du jeton, marqué
 * `luPar` et de confiance nulle : douteux pour le moteur, il n'est jamais cru tel quel. Le moteur
 * rejoue ; la lecture n'est retenue que si la pièce s'en trouve mieux prouvée
 * (`relectureRetenue`), et un champ qui le cite reste « à vérifier » tant que le calcul ne le
 * ferme pas, ou que la personne ne l'a pas confirmé.
 */

/** Les montants du pied : chacun seul montant à décimales de sa rangée. */
export function montantsDuPied(tokens: readonly PageToken[]): number[] {
  const montant = (t: PageToken) => MONTANT_A_DECIMALES.test(t.text.trim());
  return tokens
    .map((t, i) => ({ t, i }))
    .filter(
      ({ t }) => montant(t) && tokens.filter((u) => montant(u) && recouvrent(t, u)).length === 1,
    )
    .map(({ i }) => i);
}

/** Les genres des champs dont l'IA lit le jeton resté signalé. */
const GENRES_LUS_PAR_L_IA: ReadonlySet<string> = new Set(["montant", "identifiant", "date"]);

/**
 * Les indices des jetons que l'IA lit : ceux que cite un champ de montant, d'identifiant ou de
 * date resté SIGNALÉ, porteurs d'un chiffre, ni confirmés par le second lecteur, ni déjà lus
 * par elle. Une lettre arabe n'en exclut pas un jeton : le modèle lit l'arabe, à la différence
 * du second lecteur.
 */
export function jetonsALireParLIa(
  tokens: readonly PageToken[],
  sortie: SortieDuSudoku,
  genres: ReadonlyMap<string, string>,
): number[] {
  const indices = new Set<number>();
  const aLire = (i: number) => !tokens[i]!.relu && !tokens[i]!.luPar;
  // Une pièce non prouvée : un total est mal lu, et le moteur ne sait pas lequel — un montant
  // qu'il n'a pas reconnu, il ne le cite pas. Les montants du pied se lisent tous : une rangée
  // qui n'en porte qu'un (« Total HT … 3 020,000 »), là où une rangée d'article en porte
  // plusieurs. Le calcul dira lequel était faux.
  if (sortie.issue !== "prouvee")
    for (const i of montantsDuPied(tokens)) if (aLire(i)) indices.add(i);
  for (const [code, champ] of Object.entries(sortie.champs)) {
    if (champ?.statut !== "signale" || !GENRES_LUS_PAR_L_IA.has(genres.get(code) ?? "")) continue;
    for (const r of champ.refs ?? []) {
      const i = tokens.findIndex((t) => t.page === r.page && t.ordinal === r.ordinal);
      if (i < 0 || !aLire(i) || !/[\p{N}]/u.test(tokens[i]!.text)) continue;
      indices.add(i);
    }
  }
  return [...indices].sort((a, b) => a - b);
}

/** Le plan, chaque jeton que le modèle a lu autrement remplacé par sa lecture, marquée. */
export function avecLesLecturesDeLIa(
  tokens: readonly PageToken[],
  indices: readonly number[],
  lectures: readonly { readonly texte: string | null }[],
  modele: string,
): PageToken[] {
  const out = [...tokens];
  indices.forEach((i, k) => {
    const texte = lectures[k]?.texte?.trim();
    const t = out[i]!;
    if (!texte || texte === t.text.trim()) return;
    out[i] = { ...t, text: texte, confidence: 0, luPar: modele };
  });
  return out;
}

/*
 * ============================================================ LES CASES DÉDUITES
 *
 * 12 décembre 2026 (lot 2.3 du réveil du sudoku). Une cellule que le calcul du tableau a
 * DÉDUITE (lecture du milieu) n'a pas de jeton : l'OCR de la page ne l'a pas lue, mais le moteur
 * dit où elle devrait être imprimée (`case`). Relue seule dans cette boîte, elle est retenue
 * seulement si son texte, lu comme un montant, vaut EXACTEMENT la valeur déduite, et que sa
 * sûreté (son caractère le moins sûr) atteint le seuil du pack : deux voies indépendantes — le
 * calcul et l'œil — s'accordent. Une lecture qui diffère n'ajoute rien, la cellule reste
 * déduite : la relecture ne crée jamais de valeur. Le moteur rejoue, et le plan n'est gardé
 * que si la pièce s'en trouve mieux prouvée (`relectureRetenue`).
 */

/** Une case déduite à relire : la boîte où la cellule devrait être, et sa valeur déduite. */
export interface CaseDeduite {
  readonly page: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly valeur: string;
}

/** Les cases des cellules déduites des lignes, sur la page de la première, au plus `max`. */
export function casesDeduitesARelire(sortie: SortieDuSudoku, max: number): CaseDeduite[] {
  const cases: CaseDeduite[] = [];
  for (const l of sortie.lignes?.instances ?? [])
    for (const c of [l.quantite, l.prix, l.remise, l.montant])
      if (c?.statut === "deduit" && c.case) cases.push({ ...c.case, valeur: c.valeur });
  const page = cases[0]?.page;
  return cases.filter((c) => c.page === page).slice(0, Math.max(0, max));
}

/**
 * Le plan, avec un jeton `relu` dans chaque case dont la relecture vaut exactement la valeur
 * déduite (`valeurs` : les valeurs que le texte lit, sans substitution) et atteint `seuil`.
 * Le jeton prend l'ordinal qui suit le dernier de sa page : il ne remplace rien.
 */
export function avecLesCasesRelues(
  tokens: readonly PageToken[],
  cases: readonly CaseDeduite[],
  lectures: readonly LectureDeCellule[],
  seuil: number,
  valeurs: (texte: string) => readonly number[],
): PageToken[] {
  const out = [...tokens];
  cases.forEach((c, k) => {
    const l = lectures[k];
    const texte = l?.texte.trim() ?? "";
    if (!l || !texte || sureteDeLaRelecture(l) < seuil) return;
    const lues = new Set(valeurs(texte));
    if (lues.size !== 1 || !lues.has(Number(c.valeur))) return;
    const surLaPage = out.filter((t) => t.page === c.page);
    const homographie = surLaPage.find((t) => t.versLaPhoto)?.versLaPhoto;
    out.push({
      page: c.page,
      ordinal: Math.max(-1, ...surLaPage.map((t) => t.ordinal)) + 1,
      text: texte,
      x0: c.x0,
      y0: c.y0,
      x1: c.x1,
      y1: c.y1,
      confidence: l.confiance,
      ...(l.caracteres?.length ? { faible: Math.min(...l.caracteres) } : {}),
      relu: true,
      ...(homographie ? { versLaPhoto: homographie } : {}),
    });
  });
  return out;
}

/** La boîte (un jeton, une case), ou un jeton de sa rangée, porte-t-elle de l'écriture arabe ? */
export function arabeSurLaRangee(
  tokens: readonly PageToken[],
  boite: Bande & { readonly text?: string },
): boolean {
  const arabe = (texte: string | undefined) => /\p{Script=Arabic}/u.test(texte ?? "");
  return arabe(boite.text) || tokens.some((u) => recouvrent(boite, u) && arabe(u.text));
}

/*
 * ============================================================ LES DUELS
 *
 * Une pièce `ambigue` : deux solutions ferment, et un champ y prend deux valeurs, chacune portée
 * par un jeton (`sortie.duels`). Relus seuls, à la borne de relecture, ces jetons se tranchent
 * par CONFIRMATION, jamais par remplacement : relu à l'identique avec assurance, le jeton est
 * `relu` (deux lectures indépendantes s'accordent) ; relu autrement, il devient douteux. Aucun
 * texte nouveau n'entre dans le plan. Le moteur rejoue, et le plan n'est gardé que si la pièce
 * est prouvée et que sa solution cite un jeton confirmé.
 */

/** Les indices des jetons en duel, sur la page du premier, au plus `max`. */
export function jetonsEnDuel(
  tokens: readonly PageToken[],
  sortie: SortieDuSudoku,
  max: number,
): number[] {
  const indices: number[] = [];
  for (const d of sortie.duels ?? [])
    for (const r of d.refs) {
      const i = tokens.findIndex((t) => t.page === r.page && t.ordinal === r.ordinal);
      if (i >= 0 && !indices.includes(i)) indices.push(i);
    }
  const page = indices.length > 0 ? tokens[indices[0]!]!.page : undefined;
  return indices.filter((i) => tokens[i]!.page === page).slice(0, Math.max(0, max));
}

/**
 * Les jetons en duel relus : `relu` quand la relecture rend le même texte avec assurance
 * (`avecLesConfirmations`), `douteux` quand elle en rend un autre. Rien n'est remplacé.
 */
export function avecLesDuelsRelus(
  tokens: readonly PageToken[],
  indices: readonly number[],
  lectures: readonly LectureDeCellule[],
  seuil: number,
): PageToken[] {
  const out = avecLesConfirmations(tokens, indices, lectures, seuil);
  const net = (s: string) => s.replace(/[\s:]+/gu, "");
  indices.forEach((i, k) => {
    const l = lectures[k];
    const t = out[i]!;
    if (t.relu || !l || !net(l.texte) || net(l.texte) === net(t.text)) return;
    out[i] = { ...t, douteux: true };
  });
  return out;
}
