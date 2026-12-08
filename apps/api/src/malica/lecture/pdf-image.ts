/**
 * Le scan déguisé — sortir l'image d'un PDF qui n'a pas de texte.
 *
 * Un PDF scanné n'est qu'une image dans une enveloppe. L'œil sait lire une
 * image, pas un PDF : il faut donc l'en extraire. Rastériser la page
 * demanderait un canvas, absent de Cloudflare Workers — mais on n'a pas besoin
 * de dessiner : pdf.js décode déjà l'image, quel que soit son filtre (JPEG,
 * CCITT du fax, JPX). Il ne reste qu'à la réemballer en PNG.
 *
 * Une page qu'il faut DESSINER — un PDF imprimé dont le texte est perdu —
 * passe par le fil de rendu de la miniature (`pagesDessineesDuPdf`, en bas).
 *
 * L'encodeur ci-dessous est volontairement minimal : aucune compression
 * d'image, aucun rééchantillonnage, aucune perte. Les pixels sortis de pdf.js
 * sont ceux qui partent chez le modèle. `CompressionStream` fait le deflate,
 * et il existe aussi bien sur Workers que sous Node.
 */

import { pagesDuPdf } from "../../miniature.ts";

/** Table CRC-32 du PNG, calculée une fois. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const vue = new DataView(out.buffer);
  vue.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  vue.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const flux = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"));
  const morceaux: Uint8Array[] = [];
  const lecteur = flux.getReader();
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    if (value) morceaux.push(value);
  }
  const taille = morceaux.reduce((n, m) => n + m.length, 0);
  const out = new Uint8Array(taille);
  let o = 0;
  for (const m of morceaux) {
    out.set(m, o);
    o += m.length;
  }
  return out;
}

/** Encode des pixels RGB bruts en PNG sans perte. */
async function encoderPng(rgb: Uint8Array, largeur: number, hauteur: number): Promise<Uint8Array> {
  // Chaque ligne PNG est précédée de son octet de filtre — 0, aucun filtre :
  // le deflate suffit et rend l'encodage trivialement vérifiable.
  const brut = new Uint8Array(hauteur * (1 + largeur * 3));
  for (let y = 0; y < hauteur; y += 1) {
    const src = y * largeur * 3;
    const dst = y * (1 + largeur * 3);
    brut[dst] = 0;
    brut.set(rgb.subarray(src, src + largeur * 3), dst + 1);
  }

  const ihdr = new Uint8Array(13);
  const vue = new DataView(ihdr.buffer);
  vue.setUint32(0, largeur);
  vue.setUint32(4, hauteur);
  ihdr[8] = 8; // 8 bits par canal
  ihdr[9] = 2; // couleur vraie, sans alpha
  const idat = await deflate(brut);

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parties = [
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parties.reduce((n, p) => n + p.length, 0);
  const png = new Uint8Array(total);
  let o = 0;
  for (const p of parties) {
    png.set(p, o);
    o += p.length;
  }
  return png;
}

/**
 * pdf.js rend ses bitmaps sous trois formes. On les ramène toutes au RGB, la
 * seule que l'encodeur ci-dessus connaisse — l'alpha d'un scan ne porte aucune
 * information, et le blanc derrière est celui du papier.
 */
function versRgb(
  data: Uint8Array | Uint8ClampedArray,
  largeur: number,
  hauteur: number,
  kind: number,
): Uint8Array {
  const px = largeur * hauteur;
  const rgb = new Uint8Array(px * 3);

  if (kind === 3) {
    // RGBA_32BPP — on aplatit sur blanc.
    for (let i = 0; i < px; i += 1) {
      const a = data[i * 4 + 3]! / 255;
      for (let c = 0; c < 3; c += 1) {
        rgb[i * 3 + c] = Math.round(data[i * 4 + c]! * a + 255 * (1 - a));
      }
    }
    return rgb;
  }

  if (kind === 2) {
    rgb.set(data.subarray(0, px * 3));
    return rgb;
  }

  // GRAYSCALE_1BPP — un bit par pixel, lignes alignées sur l'octet.
  // C'est la forme des scans noir et blanc issus du fax (CCITT).
  const parLigne = (largeur + 7) >> 3;
  for (let y = 0; y < hauteur; y += 1) {
    for (let x = 0; x < largeur; x += 1) {
      const octet = data[y * parLigne + (x >> 3)] ?? 0;
      // Dans cette forme, un bit à 0 vaut noir.
      const v = (octet >> (7 - (x & 7))) & 1 ? 255 : 0;
      const o = (y * largeur + x) * 3;
      rgb[o] = v;
      rgb[o + 1] = v;
      rgb[o + 2] = v;
    }
  }
  return rgb;
}

/** Ce que pdf.js tient des objets d'une page (`page.objs`), réduit à ce qu'on en lit. */
interface ObjetsDeLaPage {
  get(nom: string): unknown;
  get(nom: string, rappel: (obj: unknown) => void): void;
}

/** Le délai laissé à pdf.js pour décoder une image encore en route. Plafond technique (R4). */
const ATTENTE_D_UNE_IMAGE_MS = 10_000;

/**
 * L'image d'une page, quand pdf.js l'a décodée.
 *
 * ================================================================= POURQUOI
 *
 * Relevé le 8 décembre 2026 : depuis pdf.js 6, une image compressée en Flate (le PNG d'un
 * scanner, CCITT) n'est pas encore résolue quand la liste d'opérations revient ; seul le JPEG
 * l'est. `objs.get(nom)` levait, l'image était ignorée, et un scan parfaitement net sortait
 * « ni texte ni image nette » (`lecture.illisible`). On attend donc l'image par la forme à
 * rappel — bornée : une image jamais décodée est ignorée, comme avant.
 */
async function imageDeLaPage(objs: ObjetsDeLaPage, nom: string): Promise<unknown> {
  try {
    return objs.get(nom);
  } catch {
    // pas encore résolue : on l'attend
  }
  let minuterie: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new Promise<unknown>((resoudre) => objs.get(nom, resoudre)),
      new Promise<null>((resoudre) => {
        minuterie = setTimeout(() => resoudre(null), ATTENTE_D_UNE_IMAGE_MS);
      }),
    ]);
  } finally {
    clearTimeout(minuterie);
  }
}

export interface PageImage {
  dataUrl: string;
  page: number;
  largeur: number;
  hauteur: number;
}

/**
 * Rend la plus grande image de chaque page — sur un scan, c'est la page.
 *
 * On ne compose pas les images entre elles : un scan n'en porte qu'une, et
 * inventer une composition sans canvas produirait une pièce qui n'est pas la
 * pièce. Si une page en porte plusieurs, on prend celle qui couvre le plus de
 * pixels et le relevé le dira par ce qu'il ne trouve pas.
 */
export async function extrairePagesScannees(
  bytes: Uint8Array,
  maxPages: number,
): Promise<PageImage[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const tache = pdfjs.getDocument({
    // Une COPIE : `getDocument` transfère le tableau et le DÉTACHE. Voir le
    // commentaire détaillé dans `pdf-text.server.ts` — c'est le même défaut,
    // et il faut le corriger des deux côtés, sans quoi l'ordre des appels
    // décide de qui casse.
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    // Faux : on veut les octets bruts du bitmap, pas un ImageBitmap
    // qu'aucun encodeur ne pourrait relire hors navigateur.
    isOffscreenCanvasSupported: false,
    verbosity: 0,
  });
  const doc = await tache.promise;
  const sortie: PageImage[] = [];

  try {
    const pages = Math.min(doc.numPages, maxPages);
    for (let p = 1; p <= pages; p += 1) {
      const page = await doc.getPage(p);
      const ops = await page.getOperatorList();

      let meilleur: { data: Uint8Array; largeur: number; hauteur: number; kind: number } | null =
        null;
      for (let i = 0; i < ops.fnArray.length; i += 1) {
        if (ops.fnArray[i] !== pdfjs.OPS.paintImageXObject) continue;
        const nom = (ops.argsArray[i] as unknown[])[0];
        if (typeof nom !== "string") continue;
        const obj = await imageDeLaPage(page.objs, nom);
        if (obj === null) continue; // image jamais résolue : on l'ignore plutôt que d'échouer
        const img = obj as {
          data?: Uint8Array | Uint8ClampedArray;
          width?: number;
          height?: number;
          kind?: number;
        };
        if (!img?.data || !img.width || !img.height) continue;
        if (meilleur && img.width * img.height <= meilleur.largeur * meilleur.hauteur) continue;
        meilleur = {
          data: img.data as Uint8Array,
          largeur: img.width,
          hauteur: img.height,
          kind: img.kind ?? 2,
        };
      }

      if (!meilleur) continue;
      const rgb = versRgb(meilleur.data, meilleur.largeur, meilleur.hauteur, meilleur.kind);
      const png = await encoderPng(rgb, meilleur.largeur, meilleur.hauteur);
      let bin = "";
      const CHUNK = 0x8000;
      for (let i = 0; i < png.length; i += CHUNK) {
        bin += String.fromCharCode(...png.subarray(i, i + CHUNK));
      }
      const b64 =
        typeof btoa === "function" ? btoa(bin) : Buffer.from(bin, "binary").toString("base64");
      sortie.push({
        dataUrl: `data:image/png;base64,${b64}`,
        page: p,
        largeur: meilleur.largeur,
        hauteur: meilleur.hauteur,
      });
    }
  } finally {
    await tache.destroy();
  }

  return sortie;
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
 * Les premières pages d'un PDF DESSINÉES, pour les relire en image.
 *
 * ================================================================= POURQUOI
 *
 * `extrairePagesScannees` ne sait sortir que l'image qu'un scan PORTE. Un
 * PDF imprimé par un logiciel n'en porte aucune : ses mots sont du texte. Le
 * jour où ce texte est perdu — des glyphes sans correspondance Unicode
 * (`texteSansUnicode`), relevé le 31 octobre 2026 sur les PDF arabes imprimés
 * par Chromium —, la page n'a plus qu'une lecture juste : la regarder. Elle
 * se dessine alors dans le fil borné de la miniature (`pagesDuPdf`), et
 * l'image va au lecteur d'image comme une photo.
 *
 * Rien, par nature (chiffré, cassé, sans page, bornes dépassées) : `[]`.
 */
export async function pagesDessineesDuPdf(
  bytes: Uint8Array,
  maxPages: number,
): Promise<Array<Pick<PageImage, "dataUrl" | "page">>> {
  /*
   * Un fil de rendu qui MEURT (pdf.js qui casse sur ce fichier) levait un message nu,
   * « rendu du PDF interrompu (code 1) » : la lecture finissait en erreur sans code, et
   * l'écran ne disait rien de la cause. C'est le fichier qui ne se dessine pas : un code.
   */
  const jpegs = await pagesDuPdf(bytes, {
    boite: BOITE_DE_LECTURE,
    qualite: QUALITE_DE_LECTURE,
    pages: maxPages,
  }).catch((e: unknown) => {
    throw new Error(`lecture.pdf_illisible : ${e instanceof Error ? e.message : String(e)}`);
  });
  return (jpegs ?? []).map((jpeg, i) => ({
    dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    page: i + 1,
  }));
}
