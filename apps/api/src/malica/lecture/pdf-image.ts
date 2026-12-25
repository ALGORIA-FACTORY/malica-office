/**
 * Les pages d'un PDF qu'il faut DESSINER pour les lire.
 *
 * Un scan porte l'image de sa page : le fil de lecture (`pdf-fil.ts`) la sort telle quelle, à sa
 * définition d'origine. Le reste — un texte perdu, un scan en bandes, une composition de texte et
 * d'images — n'a pas d'image unique : la page se dessine, par le fil de rendu de la miniature.
 */

import { pagesDuPdf } from "../../miniature.ts";

export interface PageImage {
  dataUrl: string;
  page: number;
}

/**
 * La boîte où se rend une page à relire : une page A4 à 200 points par pouce.
 * C'est la définition d'une bonne numérisation de bureau, celle que les deux
 * lecteurs d'image (PaddleOCR, le modèle de vision) lisent sur les photos ;
 * au-delà, on paierait des pixels qu'aucun d'eux ne lit mieux.
 */
const BOITE_DE_LECTURE = { largeur: 1654, hauteur: 2339 } as const;

/** Qualité JPEG (0-100) d'une page à relire : le texte fin doit survivre. */
const QUALITE_DE_LECTURE = 90;

/**
 * Des pages d'un PDF DESSINÉES, pour les relire en image.
 *
 * ================================================================= POURQUOI
 *
 * Le fil de lecture (`pdf-fil.ts`) ne sait sortir que l'image qu'un scan PORTE. Un
 * PDF imprimé par un logiciel n'en porte aucune : ses mots sont du texte. Le
 * jour où ce texte est perdu — des glyphes sans correspondance Unicode
 * (`texteSansUnicode`), relevé le 31 octobre 2026 sur les PDF arabes imprimés
 * par Chromium —, la page n'a plus qu'une lecture juste : la regarder. Elle
 * se dessine alors dans le fil borné de la miniature (`pagesDuPdf`), et
 * l'image va au lecteur d'image comme une photo.
 *
 * De même pour un scan découpé en bandes, un masque à un bit, une page tournée de travers.
 *
 * `numeros` : les pages voulues, dans l'ordre. Une page qui n'a pas pu l'être manque au rendu ;
 * bornes dépassées : `[]`. L'appelant compte celles qui manquent.
 */
export async function pagesDessineesDuPdf(
  bytes: Uint8Array,
  numeros: readonly number[],
  delaiMs: number,
): Promise<PageImage[]> {
  /*
   * Un fil de rendu qui MEURT (pdf.js qui casse sur ce fichier) levait un message nu,
   * « rendu du PDF interrompu (code 1) » : la lecture finissait en erreur sans code, et
   * l'écran ne disait rien de la cause. C'est le fichier qui ne se dessine pas : un code.
   */
  const jpegs = await pagesDuPdf(
    bytes,
    { boite: BOITE_DE_LECTURE, qualite: QUALITE_DE_LECTURE, pages: numeros },
    delaiMs,
  ).catch((e: unknown) => {
    throw new Error(`lecture.pdf_illisible : ${e instanceof Error ? e.message : String(e)}`);
  });
  return (jpegs ?? []).map((jpeg, i) => ({
    dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    page: numeros[i]!,
  }));
}
