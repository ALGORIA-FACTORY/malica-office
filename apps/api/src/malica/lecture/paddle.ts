/**
 * Le second lecteur : PaddleOCR, appelé en rattrapage.
 *
 * ================================================================== POURQUOI
 *
 * 13 octobre 2026. Sur une facture réelle, « 4 135,183 » imprimé en blanc sur
 * bande noire est reconnu « + 135,183 » : le 4 devient un +. Le total recollé
 * ne se lit plus, et aucune écriture ne se propose.
 *
 * Mesuré le même jour sur les treize pièces du staging : PaddleOCR trouve 20
 * montants que la chaîne actuelle rate, et en rate 4 qu'elle trouve — dont
 * deux vraies pertes sur une facture de câblerie. Cinq contre un.
 *
 * ========================================================== D'OÙ LE RÔLE
 *
 * Renfort, jamais remplacement, et pour trois raisons dans cet ordre :
 *
 *   — un PDF qui porte son texte se lit EXACTEMENT ; remplacer cet exact par
 *     de la reconnaissance d'image serait un recul, quel que soit le lecteur ;
 *   — il perd des montants sur certaines pièces : basculer entièrement
 *     échangerait un défaut connu contre un défaut inconnu ;
 *   — appelé seulement là où la première lecture a échoué, son coût en temps
 *     ne pèse que sur les pièces qui, autrement, ne donnent rien.
 *
 * ================================================= CE QU'IL FAIT, ET RIEN DE PLUS
 *
 * Il rend du texte et des positions. Décider lequel de ces nombres est le
 * total reste le travail de la désignation, et R2 ne bouge pas d'un pouce : le
 * modèle qui désigne ne voit toujours pas la pièce, il reçoit un plan de
 * jetons et rend des `page`/`ordinal`.
 *
 * ====================================================== QUAND IL N'EST PAS LÀ
 *
 * `OCR_URL` absente, le second lecteur n'existe pas et la chaîne se comporte
 * exactement comme avant. C'est délibéré : le jour où le service tombe, une
 * lecture partielle reste une lecture partielle — jamais une panne.
 */
import type { MarqueDeLaPage, PageToken } from "@malica/socle/ports/malica";

import { PanneFournisseur } from "../../fabrique/travaux-execution.ts";

import { decouperEnMots, motsDuTexte } from "./mots.ts";
import type { LectureDeCellule, LigneRelue } from "./relecture.ts";
import type { PageLue } from "./vision.ts";

/** Ce que le service rend. Le contrat tient en trois champs. */
interface LignePaddle {
  texte: string;
  /** [x0, y0, x1, y1], NORMALISÉS de 0 à 1 dans la page. */
  boite: [number, number, number, number];
  confiance: number | null;
  /** La probabilité de chaque caractère du texte, quand le service la donne. */
  caracteres?: number[];
  /** Après chaque caractère, la probabilité d'une lettre non émise (`manque`). */
  manques?: number[];
}

export interface ReleveDuSecondLecteur {
  tokens: PageToken[];
  /** Les marques de la page (les cachets), vues sans modèle. */
  marques: MarqueDeLaPage[];
  modele: string;
  millisecondes: number;
  /** La borne que le service a appliquée (plafonnée) ; absente d'un service d'avant le 11 déc. 2026. */
  cote?: number;
  /** Les quarts de tour qui ont remis la page droite (1 à 3) ; absent d'une page lue telle quelle. */
  quart?: number;
}

/**
 * Les statuts que le service rend quand la PIÈCE est en cause (`infra/ocr/service.py`) : une image
 * qu'il ne sait pas ouvrir, tronquée ou de trop de pixels (415), un corps trop volumineux (413).
 */
const IMAGE_INDECODABLE: ReadonlySet<number> = new Set([413, 415]);

/** Le délai au-delà duquel on renonce : un rattrapage qui s'éternise n'en est plus un. */
const DELAI_MS = 120_000;

/** Le second lecteur est-il branché ? Son absence n'est pas une panne. */
export function secondLecteurDisponible(): boolean {
  return Boolean(process.env["OCR_URL"]) && Date.now() >= enPanneJusqua;
}

/*
 * ===================================================== LE COUPE-CIRCUIT
 *
 * Audit du 24 octobre 2026 : PaddleOCR tombé (mémoire épuisée, conteneur
 * arrêté) rendait TOUTES les photos illisibles — chaque lecture levait sa
 * panne, la file la rejouait trois fois, puis abandonnait au bout de quinze
 * minutes. Le modèle de vision était là, et personne ne lui passait la main.
 *
 * Désormais une panne de PaddleOCR fait basculer la pièce sur le modèle de
 * vision (voir `releverDesPages`), et ouvre ce coupe-circuit : pendant
 * `COUPE_CIRCUIT_MS`, PaddleOCR n'est plus essayé du tout. Sans lui, chaque
 * pièce suivante attendrait d'abord le délai de PaddleOCR avant de basculer —
 * deux minutes par page, pour rien. Passé ce délai, il est réessayé : un
 * service redémarré reprend sa place sans que personne n'ait à intervenir.
 *
 * C'est un réglage technique d'exploitation, pas une règle métier (R4).
 */
const COUPE_CIRCUIT_MS = 60_000;
let enPanneJusqua = 0;

/** Écarter PaddleOCR un moment : il vient de tomber. */
export function ouvrirLeCoupeCircuit(maintenant: number = Date.now()): void {
  enPanneJusqua = maintenant + COUPE_CIRCUIT_MS;
}

/** Pour les épreuves : le service est réputé revenu. */
export function refermerLeCoupeCircuit(): void {
  enPanneJusqua = 0;
}

/**
 * Relever une page avec PaddleOCR.
 *
 * ================================== ABSENT ET TOMBÉ NE SONT PAS LA MÊME CHOSE
 *
 * `OCR_URL` absente : le second lecteur n'existe pas, on rend `null`, et la
 * chaîne se comporte exactement comme avant. Service présent et MUET (aucune
 * ligne reconnue) : `null` aussi — la pièce est illisible pour lui, pas en
 * panne.
 *
 * Service CONFIGURÉ mais injoignable, en erreur, ou trop lent : c'est une
 * PANNE DE FOURNISSEUR, et depuis le 14 octobre ce lecteur est passé DEVANT.
 * Rendre `null` y avait deux conséquences, mesurables toutes les deux :
 *
 *   — la lecture repartait sur le modèle de vision, donc une panne de notre
 *     propre machine se payait en appels distants, sans que rien ne le dise ;
 *   — au rattrapage, la chaîne rappelait le modèle de vision une SECONDE
 *     fois, alors que son commentaire promet « on ne relit pas deux fois avec
 *     le même ».
 *
 * La classe est celle que la file durable sait rejouer. Elle ne change rien
 * quand le service est absent : c'est le cas nominal du jour où il n'est pas
 * déployé, et il reste nominal.
 */
/**
 * Le service dit `{"occupe": true}` quand il lit déjà une pièce et que l'attente
 * dépasse `OCR_ATTENTE_MAX_S` (`infra/ocr/service.py`). Il est VIVANT : le
 * coupe-circuit reste fermé, et la pièce ne change PAS de lecteur — une rafale
 * de captures enverrait sinon des pages entières chez le fournisseur du modèle
 * de vision, sans que personne ne l'ait décidé (25 décembre 2026). C'est une
 * panne passagère comme une autre : la file durable la rejoue.
 */
export class SecondLecteurOccupe extends PanneFournisseur {
  constructor() {
    super(`${LECTEUR_INDISPONIBLE} : second lecteur occupé`);
  }
}

/*
 * ====================================== UNE PANNE DU SECOND LECTEUR PORTE SON CODE
 *
 * Pilote du 8 décembre 2026 : une panne de PaddleOCR sans autre lecteur remontait avec un
 * motif nu (« second lecteur injoignable : … »). La file la rejouait, puis l'épuisait, et
 * l'écran — qui ne lit que les codes `lecture.*` — disait « la lecture n'a pas abouti » en
 * proposant de reprendre la photo. Chaque panne dit désormais laquelle elle est : un délai
 * dépassé (`trop_longue`), ou un service qui ne répond pas (`lecteur_indisponible`). La classe
 * reste `PanneFournisseur` : la file la rejoue comme avant.
 */
const LECTEUR_INDISPONIBLE = "lecture.lecteur_indisponible";
const TROP_LONGUE = "lecture.trop_longue";

/** Un délai dépassé (un minuteur `AbortSignal.timeout`) n'est pas un service tombé. */
export function delaiDepasse(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
}

/** La panne d'un appel au service, avec son code et le détail pour le journal. */
function panneDuService(detail: string, e?: unknown): PanneFournisseur {
  const code = e !== undefined && delaiDepasse(e) ? TROP_LONGUE : LECTEUR_INDISPONIBLE;
  const cause = e === undefined ? "" : ` : ${e instanceof Error ? e.message : String(e)}`;
  return new PanneFournisseur(`${code} : ${detail}${cause}`);
}

/**
 * Le moteur que le second lecteur annonce (`/sante` du service : « onnx » ou
 * « paddle »), pour la sonde de santé de l'API : on doit pouvoir dire lequel
 * tourne sans entrer dans le conteneur (staging, 1er novembre 2026). Rien de
 * plus ne sort — ni modèle, ni empreinte. `absent` sans `OCR_URL` ; `hs` s'il
 * ne répond pas en deux secondes : la santé de l'API n'en dépend pas.
 */
export async function moteurDuSecondLecteur(): Promise<string> {
  if (!process.env["OCR_URL"]) return "absent";
  const corps = await santeDuSecondLecteur();
  if (!corps) return "hs";
  return typeof corps.moteur === "string" && /^[a-z]{1,20}$/.test(corps.moteur)
    ? corps.moteur
    : "inconnu";
}

/**
 * Les lectures que le second lecteur mène en même temps (`lecteurs` sur
 * `/sante`, `OCR_LECTEURS` du service) : les pages d'une pièce se lisent
 * autant à la fois. Un, s'il ne le dit pas.
 */
export async function lecteursDuSecondLecteur(): Promise<number> {
  const n = (await santeDuSecondLecteur())?.lecteurs;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : 1;
}

/** `/sante` du service, en deux secondes au plus ; `null` s'il ne répond pas. */
async function santeDuSecondLecteur(): Promise<{ moteur?: unknown; lecteurs?: unknown } | null> {
  const base = process.env["OCR_URL"];
  if (!base) return null;
  try {
    const r = await fetch(`${base.replace(/\/+$/, "")}/sante`, {
      signal: AbortSignal.timeout(2_000),
    });
    return r.ok ? ((await r.json()) as { moteur?: unknown; lecteurs?: unknown }) : null;
  } catch {
    return null;
  }
}

/**
 * ============================================ DEUX TEMPS, UNE SEULE LECTURE
 *
 * Le service rend chaque page en deux temps, une ligne JSON chacun : le TABLEAU
 * d'abord (ses rangées et les boîtes courtes, lus en premier), puis la page
 * entière — la lecture complète, celle qui est rendue. `surLeTableau` reçoit les
 * jetons du premier temps dès qu'ils arrivent : de quoi prouver les totaux et
 * les articles pendant que le reste de la page se lit. Rien n'est sauté : le
 * second temps reste la seule lecture qui compte.
 */
export async function lireAvecPaddle(
  image: Uint8Array,
  page: number,
  /** La borne de lecture, en pixels sur le grand côté (`?cote=N`). */
  cote: number,
  signal?: AbortSignal,
  surLeTableau?: (tokens: PageToken[]) => void,
  /** La feuille cadrée avant la borne (`?cadrer=1`, `ref.grilles.cadrer_la_feuille`). */
  cadrer = false,
): Promise<ReleveDuSecondLecteur | null> {
  const base = process.env["OCR_URL"];
  if (!base) return null;

  const minuteur = AbortSignal.timeout(DELAI_MS);
  const arret = signal ? AbortSignal.any([signal, minuteur]) : minuteur;

  // Service éteint, réseau coupé, délai dépassé, flux interrompu — et `OCR_URL`
  // est bien posée : quelqu'un a déployé ce lecteur et il ne répond pas.
  const injoignable = (e: unknown) => panneDuService("second lecteur injoignable", e);
  let reponse: Response;
  try {
    const cadre = cadrer ? "&cadrer=1" : "";
    reponse = await fetch(`${base.replace(/\/+$/, "")}/lire?cote=${String(cote)}${cadre}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      // Les octets bruts : `fetch` accepte un tableau typé tel quel.
      body: image,
      signal: arret,
    });
  } catch (e) {
    throw injoignable(e);
  }
  // Une image que le service ne sait pas ouvrir (abîmée, format inconnu) : c'est la PIÈCE, pas le
  // service. Un code, et surtout pas une panne : le coupe-circuit écarterait PaddleOCR de
  // toutes les pièces pendant une minute (audit OCR du 8 décembre 2026, E-03).
  if (IMAGE_INDECODABLE.has(reponse.status)) throw new Error("lecture.format_illisible");
  if (!reponse.ok || !reponse.body) {
    throw panneDuService(`second lecteur : ${String(reponse.status)}`);
  }

  let complete: TempsDeLecture | null = null;
  try {
    for await (const temps of tempsDeLecture(reponse.body)) {
      if (temps.occupe) throw new SecondLecteurOccupe();
      if (temps.vague === 1)
        surLeTableau?.(jetonsDesLignes(temps.lignes ?? [], page, temps.vers_la_photo));
      else complete = temps;
    }
  } catch (e) {
    throw e instanceof PanneFournisseur ? e : injoignable(e);
  }
  if (!complete) throw panneDuService("second lecteur : lecture interrompue");

  const lignes = complete.lignes ?? [];
  if (lignes.length === 0) return null;
  return {
    tokens: jetonsDesLignes(lignes, page, complete.vers_la_photo),
    marques: (complete.marques ?? []).map((m) => ({
      page,
      type: m.type,
      x0: m.boite[0],
      y0: m.boite[1],
      x1: m.boite[2],
      y1: m.boite[3],
    })),
    modele: complete.modele ?? "paddleocr",
    millisecondes: complete.millisecondes ?? 0,
    ...(entierPositif(complete.cote) ? { cote: complete.cote } : {}),
    ...(entierPositif(complete.quart) ? { quart: complete.quart } : {}),
  };
}

/** Un entier positif, tel qu'une borne doit l'être. */
function entierPositif(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0;
}

/** Les bornes d'une relecture : celle de la lecture de la page, et celle de la relecture. */
export interface BornesDeRelecture {
  /** La borne à laquelle `/lire` a lu la page (`PageLue.cote`) : la géométrie se refait à l'identique. */
  readonly coteLue: number;
  /** La borne de la relecture (`lecture.cote_de_relecture`). */
  readonly cote: number;
  /**
   * Une boîte relue, ou sa rangée, porte de l'arabe : le service la relit aussi avec son
   * modèle arabe, s'il en a un, et le dit (`LecturesDeCellules.arabe`).
   */
  readonly arabe?: boolean;
  /** La page a été lue la feuille cadrée (`/lire?cadrer=1`) : la relecture refait ce cadre. */
  readonly cadrer?: boolean;
  /** Les quarts de tour qui ont remis la page droite (`PageLue.quart`) : la relecture les refait. */
  readonly quart?: number;
  /**
   * Chercher les lignes DANS chaque boîte avant de les reconnaître (19 décembre 2026) : deux
   * lignes que `/lire` avait fondues en une (le matricule par-dessus son intitulé) se séparent ;
   * chaque lecture porte alors ses `lignes`.
   */
  readonly detecter?: boolean;
  /** Effacer les filets continus du tableau dans chaque boîte avant de la relire. */
  readonly effacerTraits?: boolean;
  /**
   * Ne lire que l'encre noire, le formulaire de couleur effacé (26 décembre 2026) : une valeur
   * imprimée par-dessus son intitulé s'en détache. Le rang du réglage de séparation du service :
   * chacun rend son image, donc sa lecture. Chaque lecture dit si elle s'est faite ainsi.
   */
  readonly encreNoire?: 1 | 2 | 3;
}

/**
 * La géométrie de la page que `/lire` a lue, telle que la relecture doit la refaire : sa borne,
 * son cadre, ses quarts de tour. Une seule fonction la porte, pour tout appel à `/relire`.
 */
export function geometrieDeLaPage(
  page: PageLue,
): Pick<BornesDeRelecture, "coteLue" | "cadrer" | "quart"> {
  return {
    coteLue: page.cote,
    ...(page.cadrer ? { cadrer: true } : {}),
    ...(page.quart ? { quart: page.quart } : {}),
  };
}

/**
 * Les cellules relues, et si le service les a relues en arabe : faux quand il n'a pas de modèle
 * arabe (`OCR_MODELE_RECONNAISSANCE_ARABE` vide) ou que l'arabe ne lui a pas été demandé.
 */
export type LecturesDeCellules = LectureDeCellule[] & { readonly arabe?: boolean };

/**
 * Relire des cellules, chacune SEULE dans sa boîte (`POST /relire`) : la relecture guidée
 * par la contradiction (`relecture.ts`). `null` quand le service n'est pas branché.
 *
 * Les boîtes sont celles de la page que `/lire` a lue à `bornes.coteLue` ; le service refait
 * cette géométrie, puis relit chaque boîte à `bornes.cote` (11 décembre 2026). Un service
 * d'avant ignore ces clés et relit comme avant : on peut déployer l'un avant l'autre.
 */
export async function relireDesCellules(
  image: Uint8Array,
  boites: readonly (readonly [number, number, number, number])[],
  bornes: BornesDeRelecture,
): Promise<LecturesDeCellules | null> {
  const base = process.env["OCR_URL"];
  if (!base || boites.length === 0) return null;
  const reponse = await fetch(`${base.replace(/\/+$/, "")}/relire`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image: Buffer.from(image).toString("base64"),
      boites,
      cote_lue: bornes.coteLue,
      cote: bornes.cote,
      ...(bornes.arabe ? { arabe: true } : {}),
      ...(bornes.cadrer ? { cadrer: true } : {}),
      ...(bornes.quart ? { quart: bornes.quart } : {}),
      ...(bornes.detecter ? { detecter: true } : {}),
      ...(bornes.effacerTraits ? { effacer_traits: true } : {}),
      ...(bornes.encreNoire ? { encre_noire: bornes.encreNoire } : {}),
    }),
    signal: AbortSignal.timeout(DELAI_MS),
  });
  if (!reponse.ok) throw panneDuService(`second lecteur : ${String(reponse.status)}`);
  const corps = (await reponse.json()) as {
    occupe?: boolean;
    lectures?: unknown[];
    arabe?: unknown;
  };
  if (corps.occupe) throw new SecondLecteurOccupe();
  if (!corps.lectures) return null;
  // `arabe` ne s'énumère pas : les lectures restent la liste qu'un service d'avant rendait.
  return Object.defineProperty(corps.lectures.map(lectureDeCellule), "arabe", {
    value: corps.arabe === true,
    enumerable: false,
  }) as LecturesDeCellules;
}

/**
 * Une lecture de cellule telle que le service la rend : le texte et la confiance, et les
 * probabilités de ses caractères quand il en donne une par caractère (`caracteres`,
 * `manques`). Une liste qui ne compte pas un nombre par caractère est ignorée.
 */
function lectureDeCellule(brute: unknown): LectureDeCellule {
  const l = (brute ?? {}) as {
    texte?: unknown;
    confiance?: unknown;
    caracteres?: unknown;
    manques?: unknown;
    lettres?: unknown;
    lignes?: unknown;
    encre_noire?: unknown;
  };
  const texte = typeof l.texte === "string" ? l.texte : "";
  const confiance = typeof l.confiance === "number" ? l.confiance : 0;
  const parCaractere = (v: unknown): v is number[] =>
    Array.isArray(v) &&
    v.length === texte.length &&
    v.every((n) => typeof n === "number" && Number.isFinite(n));
  const lignes = Array.isArray(l.lignes) ? l.lignes.flatMap(ligneRelue) : null;
  return {
    texte,
    confiance,
    ...(parCaractere(l.caracteres) && parCaractere(l.manques)
      ? { caracteres: l.caracteres, manques: l.manques }
      : {}),
    ...(parCaractere(l.lettres) ? { lettres: l.lettres } : {}),
    ...(lignes ? { lignes } : {}),
    ...(l.encre_noire === true ? { encreNoire: true as const } : {}),
  };
}

/** Une ligne détectée dans une boîte relue ; mal formée, elle est écartée (rien n'est deviné). */
function ligneRelue(brute: unknown): LigneRelue[] {
  const l = (brute ?? {}) as { boite?: unknown };
  const b = l.boite;
  if (
    !Array.isArray(b) ||
    b.length !== 4 ||
    !b.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1)
  )
    return [];
  const { texte, confiance, caracteres, lettres } = lectureDeCellule(brute);
  return [
    {
      texte,
      confiance,
      ...(caracteres ? { caracteres } : {}),
      ...(lettres ? { lettres } : {}),
      boite: [b[0], b[1], b[2], b[3]] as const,
    },
  ];
}

/** Un temps de la lecture, tel que le service le rend (une ligne JSON). */
interface TempsDeLecture {
  occupe?: boolean;
  vague?: 1 | 2;
  lignes?: LignePaddle[];
  /** Le second temps seulement : les cachets de la page. */
  marques?: { type: "cachet"; boite: [number, number, number, number] }[];
  /**
   * Quand l'OCR a lu la page redressée ou remise d'aplomb (une photo de travers) :
   * l'homographie 3×3, ligne par ligne, qui porte un point de la page lue vers l'image reçue
   * (`PageToken.versLaPhoto`). Absente quand l'image a été lue telle quelle.
   */
  vers_la_photo?: number[];
  modele?: string;
  millisecondes?: number;
  /** La borne appliquée (`?cote=N`, plafonnée par le service) ; absente d'un service d'avant. */
  cote?: number;
  /** Les quarts de tour qui ont remis l'image droite avant de la lire ; absents sans eux. */
  quart?: number;
}

/** Les temps d'une réponse en lignes JSON, à mesure qu'ils arrivent. */
async function* tempsDeLecture(corps: ReadableStream<Uint8Array>): AsyncGenerator<TempsDeLecture> {
  let reste = "";
  for await (const morceau of corps.pipeThrough(new TextDecoderStream())) {
    reste += morceau;
    let fin: number;
    while ((fin = reste.indexOf("\n")) >= 0) {
      const ligne = reste.slice(0, fin).trim();
      reste = reste.slice(fin + 1);
      if (ligne) yield JSON.parse(ligne) as TempsDeLecture;
    }
  }
  if (reste.trim()) yield JSON.parse(reste) as TempsDeLecture;
}

/**
 * Pour chaque mot de la ligne (dans l'ordre de `decouperEnMots` : `motsDuTexte` du texte
 * rogné), la probabilité de son caractère le moins sûr ; rien quand le service ne
 * donne pas une probabilité par caractère.
 */
function plusFaibles(l: Pick<LignePaddle, "texte" | "caracteres">): number[] | undefined {
  return parMot(l.texte, l.caracteres, (v) => Math.min(...v));
}

/**
 * Pour chaque mot de la ligne, le plus fort manque entre deux de ses caractères (pas après
 * le dernier : là commence le blanc qui sépare les mots) ; rien sans le service.
 */
function plusForts(l: Pick<LignePaddle, "texte" | "manques">): number[] | undefined {
  return parMot(l.texte, l.manques, (v) => (v.length > 1 ? Math.max(...v.slice(0, -1)) : 0));
}

/** Une valeur par mot, tirée des valeurs de ses caractères. */
function parMot(
  texte: string,
  valeurs: readonly number[] | undefined,
  tirer: (v: number[]) => number,
): number[] | undefined {
  if (!valeurs || valeurs.length !== texte.length) return undefined;
  const avant = texte.length - texte.trimStart().length;
  return motsDuTexte(texte.trim()).map((m) => {
    const debut = avant + m.debut;
    return tirer(valeurs.slice(debut, debut + m.mot.length));
  });
}

/** Les jetons des lignes lues : les mots de chaque ligne, situés dans la page. */
function jetonsDesLignes(
  lignes: readonly LignePaddle[],
  page: number,
  versLaPhoto?: readonly number[],
): PageToken[] {
  // la transformation vers l'image reçue : neuf nombres finis, ou rien
  const vue =
    versLaPhoto?.length === 9 && versLaPhoto.every((n) => Number.isFinite(n))
      ? { versLaPhoto }
      : {};
  const tokens: PageToken[] = [];
  for (const l of lignes) {
    const [x0, y0, x1, y1] = l.boite ?? [0, 0, 1, 1];
    if (![x0, y0, x1, y1].every((n) => typeof n === "number" && Number.isFinite(n))) continue;
    const mots = decouperEnMots(l.texte, { x0, y0, x1, y1 }, page, tokens.length);
    const faibles = plusFaibles(l);
    const manques = plusForts(l);
    // La confiance de la LIGNE vaut pour chacun de ses mots. Aucun producteur
    // ne la remplissait jusqu'ici — `confiance.ts` lisait donc toujours 1, et
    // la confiance par champ se réduisait à celle de la désignation.
    // Chaque mot garde aussi son caractère le moins sûr (`faible`).
    mots.forEach((m, k) => {
      const faible = faibles?.[k];
      const manque = manques?.[k];
      tokens.push({
        ...m,
        ...vue,
        ...(l.confiance === null ? {} : { confidence: l.confiance }),
        ...(faible === undefined ? {} : { faible }),
        ...(manque === undefined ? {} : { manque }),
      });
    });
  }
  return tokens;
}
