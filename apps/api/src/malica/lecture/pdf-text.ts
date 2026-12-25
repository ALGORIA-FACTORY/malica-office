/**
 * Le relevé sans modèle — un PDF natif porte déjà son texte et sa géométrie.
 *
 * R2 poussé à son terme : quand la pièce est un PDF émis par un logiciel, le
 * plan de tokens ne se devine pas, il se lit. Chaque mot vient de la couche de
 * texte du document, avec sa position exacte. Aucun modèle n'intervient.
 *
 * Exact, à une condition : que ce texte soit celui que l'œil voit. Un copieur
 * pose sous l'image d'un scan le texte INVISIBLE de sa propre OCR, erreurs
 * comprises. Le tri, page par page, est fait par `pdf-fil.ts` ; ce module ne
 * fait que relever les mots.
 *
 * Module serveur, sans canvas : seul le texte est extrait, jamais un pixel.
 */

import type { PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import { texteSansUnicode } from "@malica/socle/texte-sans-unicode";

import type { PageToken } from "./token-plan.ts";
import { decouperEnMots } from "./mots.ts";

/** En deçà, la « couche de texte » n'est qu'un tampon ou un filigrane. */
export const MIN_TOKENS_POUR_UNE_COUCHE = 12;

/** Les noms que pdf.js donne à un FICHIER qu'il ne peut pas ouvrir (cassé, chiffré). */
export const PDF_QUI_NE_S_OUVRE_PAS: ReadonlySet<string> = new Set([
  "InvalidPDFException",
  "PasswordException",
  "MissingPDFException",
  "FormatError",
]);

export interface PdfTextLayer {
  tokens: PageToken[];
  pages: number;
  /** Faux pour un PDF scanné : la lecture doit passer par l'œil. */
  exploitable: boolean;
  /**
   * Les pages dont la couche de texte a PERDU des mots : des glyphes sans
   * correspondance Unicode (`texteSansUnicode`). Leur texte ne se croit pas —
   * un titre « إشعار دائن » s'y relève en lettres détachées (31 octobre 2026) —
   * et la pièce se relit en image (`relever`, `vision.ts`).
   */
  pagesSansUnicode: number[];
}

/**
 * Ce qu'une page de la couche de texte peut avoir perdu et se croire encore, par mot et non par
 * page (audit OCR du 8 décembre 2026, E-16) : une déclaration française dont seul l'en-tête
 * « الجمهورية التونسية » est perdu garde son texte exact. Réglages du pack (`ref.socle_params`).
 */
export interface PertesAdmises {
  /** La part au plus des mots d'une page qui peuvent être perdus (0,35 : 35 %). */
  readonly part: number;
  /**
   * La hauteur au plus d'un mot perdu, en hauteurs médianes de la page : un mot perdu plus grand
   * que le texte courant peut être le titre, et un titre perdu ne dit pas si la pièce est une
   * facture ou un avoir — la page se relit alors en image.
   */
  readonly hauteur: number;
}

interface TextItemLike {
  str?: string;
  width?: number;
  height?: number;
  transform?: number[];
}

/**
 * Les mots d'un fragment de la couche texte, en coordonnées de PAGE.
 *
 * Le découpage lui-même vit dans `mots.ts`, avec celui des deux autres
 * lecteurs : il était écrit deux fois, sous le même nom et avec le même
 * commentaire, et un troisième lecteur arrivait. Ici on ne fait plus que
 * normaliser — pdf.js compte en points de page, le plan de jetons en
 * fractions de page.
 */
function motsDuFragment(
  item: TextItemLike,
  x: number,
  yHaut: number,
  yBas: number,
  largeur: number,
  pageLargeur: number,
  pageHauteur: number,
  page: number,
  premierOrdinal: number,
): PageToken[] {
  return decouperEnMots(
    item.str ?? "",
    {
      x0: x / pageLargeur,
      y0: yHaut / pageHauteur,
      x1: (x + largeur) / pageLargeur,
      y1: yBas / pageHauteur,
    },
    page,
    premierOrdinal,
  );
}

/** Les mots d'une page de la couche de texte, dans l'ordre du document. */
export async function motsDeLaPage(
  page: PDFPageProxy,
  numero: number,
  composer: (m1: number[], m2: number[]) => number[],
): Promise<PageToken[]> {
  const viewport = page.getViewport({ scale: 1 });
  const contenu = await page.getTextContent();
  const tokens: PageToken[] = [];

  for (const brut of contenu.items) {
    const item = brut as TextItemLike;
    if (typeof item.str !== "string" || item.transform === undefined) continue;

    // `viewport.transform` remet l'origine en haut à gauche : le plan de
    // tokens partage alors la convention des lectures par image.
    const t = composer(viewport.transform, item.transform);
    const hauteur = Math.hypot(t[2] ?? 0, t[3] ?? 0) || (item.height ?? 0);
    const yBas = t[5] ?? 0;

    const mots = motsDuFragment(
      item,
      t[4] ?? 0,
      yBas - hauteur,
      yBas,
      item.width ?? 0,
      viewport.width,
      viewport.height,
      numero,
      tokens.length,
    );
    for (const mot of mots) tokens.push(mot);
  }
  return tokens;
}

/**
 * Le texte d'une page a-t-il perdu plus de mots que le pack n'admet ? Voir `laCoucheSeCroit`
 * (`vision.ts`). Sans réglage, un seul mot perdu suffit.
 */
export function laPageSeCroit(mots: readonly PageToken[], admis?: PertesAdmises): boolean {
  const perdus = mots.filter((t) => texteSansUnicode(t.text));
  if (perdus.length === 0) return true;
  if (!admis) return false;
  const hauteurs = mots.map((t) => t.y1 - t.y0).sort((a, b) => a - b);
  const mediane = hauteurs[Math.floor(hauteurs.length / 2)] ?? 0;
  return (
    perdus.length <= admis.part * mots.length &&
    perdus.every((t) => t.y1 - t.y0 <= admis.hauteur * mediane)
  );
}

/**
 * La couche de texte entière, TELLE QUELLE, sans juger si l'œil la voit : l'outil des bancs et
 * des épreuves, sur des fichiers connus. Une pièce reçue passe par `lireLePdf` (`pdf-pages.ts`),
 * qui la lit dans un fil borné et trie ses pages.
 */
export async function readPdfTextLayer(bytes: Uint8Array): Promise<PdfTextLayer> {
  // Le build `legacy` est le seul qui n'exige ni DOM ni `DOMMatrix` : c'est
  // celui qui tourne hors navigateur, en test comme sur Cloudflare Workers.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

  const tache = pdfjs.getDocument({
    /*
     * ============================ « Cannot transfer object of unsupported type. »
     *
     * Une COPIE, jamais les octets de l'appelant.
     *
     * `getDocument({ data })` TRANSFÈRE le tableau au moteur de pdf.js, ce qui
     * le DÉTACHE : après cet appel, le tableau de l'appelant a une longueur de
     * zéro. Il ne le sait pas.
     *
     * La lecture d'une pièce appelle pdf.js deux fois sur les mêmes octets —
     * la couche de texte, puis les images incrustées. Le second appel tentait
     * donc de transférer un tampon déjà détaché, et Node répond, mot pour mot :
     *
     *   DataCloneError: Cannot transfer object of unsupported type.
     *
     * Ce message est remonté jusqu'à l'écran du client, en anglais. Seize
     * pièces capturées, une seule lue.
     *
     * La copie appartient à cet appel : chacun protège l'appelant plutôt que
     * de compter sur sa prudence. Un mégaoctet copié vaut mieux qu'un tableau
     * vidé sans le dire.
     */
    data: new Uint8Array(bytes),
    // Une pièce comptable est une donnée, jamais un programme : aucune police
    // téléchargée, aucune ressource distante. (pdf.js v6 a supprimé l'évaluation
    // dynamique, il n'y a donc plus d'option à désactiver de ce côté.)
    disableFontFace: true,
    useSystemFonts: false,
    // On ne dessine rien : pas de canvas hors écran, absent de Workers.
    isOffscreenCanvasSupported: false,
    // Sans police embarquée, pdf.js réclame `standardFontDataUrl` — inutile
    // ici : on ne dessine rien, on ne lit que des positions et du texte.
    verbosity: 0,
  });
  const doc = await tache.promise;

  const tokens: PageToken[] = [];
  const pages = doc.numPages;
  try {
    for (let p = 1; p <= doc.numPages; p += 1) {
      tokens.push(...(await motsDeLaPage(await doc.getPage(p), p, pdfjs.Util.transform)));
    }
  } finally {
    // C'est la tâche de chargement qui détient le document et son worker.
    await tache.destroy();
  }

  return {
    tokens,
    pages,
    exploitable: tokens.length >= MIN_TOKENS_POUR_UNE_COUCHE,
    pagesSansUnicode: [
      ...new Set(tokens.filter((t) => texteSansUnicode(t.text)).map((t) => t.page)),
    ].sort((a, b) => a - b),
  };
}
