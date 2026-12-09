/**
 * Le relevé sans modèle — un PDF natif porte déjà son texte et sa géométrie.
 *
 * R2 poussé à son terme : quand la pièce est un PDF émis par un logiciel, le
 * plan de tokens ne se devine pas, il se lit. Chaque mot vient de la couche de
 * texte du document, avec sa position exacte. Aucun modèle n'intervient, donc
 * aucune hallucination n'est possible et la lecture ne coûte rien.
 *
 * Un PDF scanné n'est qu'une image dans une enveloppe : il ne porte aucune
 * couche de texte, `readPdfTextLayer` rend alors un plan vide et l'appelant
 * bascule sur l'œil.
 *
 * Module serveur, sans canvas : seul le texte est extrait, jamais un pixel.
 * C'est ce qui le rend exécutable sur Cloudflare Workers.
 */

import { texteSansUnicode } from "@malica/socle/texte-sans-unicode";

import type { PageToken } from "./token-plan.ts";
import { decouperEnMots } from "./mots.ts";

/** En deçà, la « couche de texte » n'est qu'un tampon ou un filigrane. */
const MIN_TOKENS_POUR_UNE_COUCHE = 12;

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
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const contenu = await page.getTextContent();
      let ordinal = 0;

      for (const brut of contenu.items) {
        const item = brut as TextItemLike;
        if (typeof item.str !== "string" || item.transform === undefined) continue;

        // `viewport.transform` remet l'origine en haut à gauche : le plan de
        // tokens partage alors la convention des lectures par image.
        const t = pdfjs.Util.transform(viewport.transform, item.transform);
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
          p,
          ordinal,
        );
        tokens.push(...mots);
        ordinal += mots.length;
      }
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
