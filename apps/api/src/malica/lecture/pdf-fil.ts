/**
 * Le fil de lecture d'un PDF : ses mots exacts, ou l'image de la page, page par page.
 *
 * ================================================================= POURQUOI UN FIL
 *
 * Mesuré le 25 décembre 2026 : un PDF de 55 Ko (une page, un million de mots) figeait toute l'API
 * 6,7 secondes, pdf.js travaillant dans les microtâches du fil qui l'appelle. `pdf-pages.ts` lance
 * donc ce fichier dans un fil borné (`fil-borne.ts`) et le termine.
 *
 * ================================================================= PAGE PAR PAGE
 *
 * La nature se jugeait sur le document entier : une page 1 en texte suffisait pour que la page 2
 * scannée ne soit jamais lue, et d'un scan en bandes on ne gardait que la plus grande. Chaque page
 * se juge désormais seule (`ilFautLaRegarder`). À regarder, elle sort de deux façons :
 *
 *   — une image UNIQUE la couvre, et rien d'autre n'est visible : ses pixels, à leur définition
 *     d'origine, remis droit selon la matrice de la page (`/Rotate` compris) ;
 *   — tout le reste (bandes, masques à un bit, texte par-dessus l'image, texte perdu) : elle est
 *     à DESSINER, et l'appelant la confie au fil de rendu.
 *
 * Une page qui n'est ni lue ni regardée est COMPTÉE (`pagesNonLues`), jamais sautée en silence.
 */
import { parentPort, workerData } from "node:worker_threads";

import { OPS, Util, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import { ouvrirLeDocument } from "../../pdf-ouvrir.ts";
import {
  laPageSeCroit,
  MIN_TOKENS_POUR_UNE_COUCHE,
  motsDeLaPage,
  PDF_QUI_NE_S_OUVRE_PAS,
  type PertesAdmises,
} from "./pdf-text.ts";
import type { PageToken } from "./token-plan.ts";

export interface DemandeDeLecture {
  octets: Uint8Array;
  plafondPixels: number;
  /** Au-delà, le PDF n'est pas une pièce (`lecture.pdf_mots_max`). */
  motsMax: number;
  /** La part de la page couverte d'images à partir de laquelle elle se regarde. */
  partImagePleine: number;
  /** La même, pour une page de peu de mots, ou quand on relit par les images. */
  partImageCourte: number;
  /** Les pages à regarder au plus (`lecture.pages_max`). */
  pagesMax: number;
  /** Le rattrapage d'un PDF hybride : toute page qui porte une image se regarde. */
  parImages: boolean;
  pertesAdmises?: PertesAdmises;
}

export type MessageDeLecture =
  | { genre: "image"; page: number; png: Uint8Array }
  | { genre: "echec"; nom: string }
  | { genre: "trop_lourd" }
  | {
      genre: "fin";
      /** Les mots des pages dont le texte se croit. */
      jetons: PageToken[];
      /** Les pages à regarder qu'aucune image unique ne rend. */
      aDessiner: number[];
      pagesNonLues: number;
    };

type Matrice = number[];

interface ImagePosee {
  /** Le nom de l'objet ; nul pour un masque, une image en ligne, une mosaïque. */
  nom: string | null;
  /** Le carré unité de l'image, en fractions de page (origine en haut à gauche). */
  matrice: Matrice;
}

/** Ce que la page peint, lu dans sa liste d'opérations. */
interface CeQuiSePeint {
  images: ImagePosee[];
  /** Des signes que l'œil voit, et d'autres peints en mode invisible (3) ou d'écrêtage (7). */
  texteVisible: boolean;
  texteInvisible: boolean;
  traces: boolean;
  /** Une opération a déplacé le repère : la page n'est pas blanche, même sans rien reconnaître. */
  repere: boolean;
}

interface Etat {
  matrice: Matrice;
  invisible: boolean;
}

/** Les modes de rendu du texte (PDF 32000-1, tableau 106) que l'œil ne voit pas. */
const MODES_INVISIBLES: ReadonlySet<unknown> = new Set([3, 7]);

function ceQuiSePeint(
  ops: { fnArray: number[]; argsArray: unknown[] },
  versLaPage: Matrice,
): CeQuiSePeint {
  const vu: CeQuiSePeint = {
    images: [],
    texteVisible: false,
    texteInvisible: false,
    traces: false,
    repere: false,
  };
  let etat: Etat = { matrice: versLaPage, invisible: false };
  const pile: Etat[] = [];
  const composer = (m: unknown): Matrice =>
    m ? Util.transform(etat.matrice, Array.from(m as ArrayLike<number>)) : etat.matrice;
  const poser = (nom: string | null, matrice: Matrice) => vu.images.push({ nom, matrice });

  for (let i = 0; i < ops.fnArray.length; i += 1) {
    const args = (ops.argsArray[i] ?? []) as unknown[];
    switch (ops.fnArray[i]) {
      case OPS.save:
      case OPS.beginGroup:
        pile.push({ ...etat });
        break;
      case OPS.restore:
      case OPS.endGroup:
      case OPS.paintFormXObjectEnd:
      case OPS.endAnnotation:
        etat = pile.pop() ?? etat;
        break;
      case OPS.paintFormXObjectBegin:
        pile.push({ ...etat });
        etat.matrice = composer(args[0]);
        break;
      case OPS.beginAnnotation:
        // Une annotation repart du repère de la page.
        pile.push({ ...etat });
        etat = { matrice: versLaPage, invisible: false };
        etat.matrice = composer(args[2]);
        etat.matrice = composer(args[3]);
        break;
      case OPS.transform:
        etat.matrice = composer(args);
        vu.repere = true;
        break;
      case OPS.setTextRenderingMode:
        etat.invisible = MODES_INVISIBLES.has(args[0]);
        break;
      case OPS.showText: {
        const signes = args[0] as Array<number | { unicode?: string }>;
        const imprime = signes.some((s) => typeof s === "object" && s?.unicode?.trim() !== "");
        if (imprime && etat.invisible) vu.texteInvisible = true;
        else if (imprime) vu.texteVisible = true;
        break;
      }
      case OPS.paintImageXObject:
        poser(typeof args[0] === "string" ? args[0] : null, etat.matrice);
        break;
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
      case OPS.paintSolidColorImageMask:
        poser(null, etat.matrice);
        break;
      case OPS.paintImageXObjectRepeat:
      case OPS.paintImageMaskXObjectRepeat: {
        // Une image répétée : [image, échelles…, positions]. Un masque a aussi ses obliques.
        const masque = ops.fnArray[i] === OPS.paintImageMaskXObjectRepeat;
        const [a, b, c, d] = (masque ? args.slice(1, 5) : [args[1], 0, 0, args[2]]) as Matrice;
        const positions = args[masque ? 5 : 3] as ArrayLike<number>;
        for (let k = 0; k + 1 < positions.length; k += 2)
          poser(null, composer([a!, b!, c!, d!, positions[k]!, positions[k + 1]!]));
        break;
      }
      case OPS.paintInlineImageXObjectGroup:
      case OPS.paintImageMaskXObjectGroup:
        for (const e of (args[1] ?? args[0]) as Array<{ transform: Matrice }>)
          poser(null, composer(e.transform));
        break;
      case OPS.constructPath:
        if (args[0] !== OPS.endPath) vu.traces = true;
        break;
      case OPS.shadingFill:
      case OPS.rawFillPath:
        vu.traces = true;
        break;
      default:
        break;
    }
  }
  return vu;
}

/** Le rectangle qu'une image occupe, en fractions de page. */
function boiteDe([a, b, c, d, e, f]: Matrice): { x0: number; y0: number; x1: number; y1: number } {
  const x = [e!, e! + a!, e! + c!, e! + a! + c!];
  const y = [f!, f! + b!, f! + d!, f! + b! + d!];
  return { x0: Math.min(...x), y0: Math.min(...y), x1: Math.max(...x), y1: Math.max(...y) };
}

/** Le pas de la grille où se mesure la part couverte : au centième de page près, c'est assez. */
const PAS = 100;

/** La part de la page que les images couvrent ensemble : des bandes en font une seule. */
function partCouverte(images: readonly ImagePosee[]): number {
  const cases = new Uint8Array(PAS * PAS);
  const borner = (v: number) => Math.max(0, Math.min(PAS, Math.round(v * PAS)));
  for (const { matrice } of images) {
    const b = boiteDe(matrice);
    const [x0, x1] = [borner(b.x0), borner(b.x1)];
    for (let y = borner(b.y0); y < borner(b.y1); y += 1) cases.fill(1, y * PAS + x0, y * PAS + x1);
  }
  return cases.reduce((n, c) => n + c, 0) / cases.length;
}

/**
 * Le texte de cette page se croit-il, ou faut-il la regarder ?
 *
 * Un texte INVISIBLE n'est pas ce que la pièce imprime : c'est la lecture d'un autre, le plus
 * souvent l'OCR du copieur. Un texte posé sur une image qui couvre la page non plus ne dit pas
 * tout : le contenu est dans l'image. Un logo, lui, ne couvre pas la page.
 */
function ilFautLaRegarder(
  mots: readonly PageToken[],
  vu: CeQuiSePeint,
  couverte: number,
  d: DemandeDeLecture,
): boolean {
  if (vu.texteInvisible || couverte >= d.partImagePleine) return true;
  if (mots.length === 0) return vu.images.length > 0 || vu.traces || vu.texteVisible || vu.repere;
  if (couverte >= d.partImageCourte && (d.parImages || mots.length < MIN_TOKENS_POUR_UNE_COUCHE))
    return true;
  return !laPageSeCroit(mots, d.pertesAdmises);
}

/* ============================================================ L'IMAGE D'UNE PAGE */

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

/** L'écart admis entre le bord d'un scan et celui de sa page, en fraction de page. */
const JEU_DU_BORD = 0.05;
/** En deçà, un côté de la matrice est nul : l'image est droite, ou tournée d'un quart de tour. */
const OBLIQUE = 1e-3;

/** L'image qui EST la page : seule, à sa taille, droite ou tournée de quarts de tour. */
function imageUnique(vu: CeQuiSePeint): (ImagePosee & { nom: string }) | null {
  const [image] = vu.images;
  if (!image || image.nom === null || vu.images.length > 1 || vu.traces || vu.texteVisible)
    return null;
  const { x0, y0, x1, y1 } = boiteDe(image.matrice);
  const auBord = [x0, y0, 1 - x1, 1 - y1].every((ecart) => Math.abs(ecart) <= JEU_DU_BORD);
  const [a, b, c, d] = image.matrice.map((v) => Math.abs(v)) as [number, number, number, number];
  const droite = b <= OBLIQUE && c <= OBLIQUE;
  const quart = a <= OBLIQUE && d <= OBLIQUE;
  return auBord && (droite || quart) ? { ...image, nom: image.nom } : null;
}

/**
 * Les pixels tels que la page les montre : la matrice dit où vont les colonnes et les lignes de
 * l'image. C'est elle qui porte `/Rotate`, et le quart de tour qu'un scanner pose lui-même.
 */
function redresser(
  rgb: Uint8Array,
  largeur: number,
  hauteur: number,
  [a, b, c, d]: Matrice,
): { rgb: Uint8Array; largeur: number; hauteur: number } {
  const quart = Math.abs(a!) <= OBLIQUE;
  // Le sens des colonnes puis des lignes de l'image, sur la page (y vers le bas).
  const colonnes = quart ? b! : a!;
  const lignes = quart ? -c! : -d!;
  if (!quart && colonnes > 0 && lignes > 0) return { rgb, largeur, hauteur };
  const [l, h] = quart ? [hauteur, largeur] : [largeur, hauteur];
  const sortie = new Uint8Array(rgb.length);
  for (let v = 0, s = 0; v < hauteur; v += 1) {
    const ligne = lignes > 0 ? v : hauteur - 1 - v;
    for (let u = 0; u < largeur; u += 1, s += 3) {
      const colonne = colonnes > 0 ? u : largeur - 1 - u;
      const o = (quart ? colonne * l + ligne : ligne * l + colonne) * 3;
      sortie[o] = rgb[s]!;
      sortie[o + 1] = rgb[s + 1]!;
      sortie[o + 2] = rgb[s + 2]!;
    }
  }
  return { rgb: sortie, largeur: l, hauteur: h };
}

async function pngDeLaPage(page: PDFPageProxy, vu: CeQuiSePeint): Promise<Uint8Array | null> {
  const image = imageUnique(vu);
  if (!image) return null;
  // Une image partagée entre pages vit dans les objets communs (`g_…`).
  const objets = image.nom.startsWith("g_") ? page.commonObjs : page.objs;
  const img = (await imageDeLaPage(objets, image.nom)) as {
    data?: Uint8Array | Uint8ClampedArray;
    width?: number;
    height?: number;
    kind?: number;
  } | null;
  if (!img?.data || !img.width || !img.height) return null;
  const droite = redresser(
    versRgb(img.data, img.width, img.height, img.kind ?? 2),
    img.width,
    img.height,
    image.matrice,
  );
  return encoderPng(droite.rgb, droite.largeur, droite.hauteur);
}

/* ============================================================ LE DOCUMENT */

async function lire(
  d: DemandeDeLecture,
  dire: (m: MessageDeLecture, transferts?: ArrayBuffer[]) => void,
): Promise<void> {
  const tache = ouvrirLeDocument(d.octets, d.plafondPixels);
  try {
    const doc = await tache.promise;
    const parPage = new Map<number, PageToken[]>();
    const aDessiner: number[] = [];
    let mots = 0;
    let regardees = 0;
    let pagesNonLues = 0;
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const jetons = await motsDeLaPage(page, p, Util.transform);
      mots += jetons.length;
      if (mots > d.motsMax) {
        dire({ genre: "trop_lourd" });
        return;
      }
      // Le repère de la page, ramené à ses fractions : (0, 0) en haut à gauche, (1, 1) en bas.
      const { width, height, transform } = page.getViewport({ scale: 1 });
      const vu = ceQuiSePeint(
        await page.getOperatorList(),
        Util.transform([1 / width, 0, 0, 1 / height, 0, 0], transform),
      );
      if (!ilFautLaRegarder(jetons, vu, partCouverte(vu.images), d)) {
        parPage.set(p, jetons);
      } else if (regardees >= d.pagesMax) {
        // La borne est atteinte : les pages suivantes ne se décodent pas pour rien.
        pagesNonLues = doc.numPages - p + 1;
        break;
      } else {
        regardees += 1;
        const png = await pngDeLaPage(page, vu);
        if (png) dire({ genre: "image", page: p, png }, [png.buffer as ArrayBuffer]);
        else aDessiner.push(p);
      }
      page.cleanup();
    }

    // Trop peu de mots dans TOUT le document : un tampon, un filigrane. Ces pages se regardent.
    const crus = [...parPage.values()].reduce((n, j) => n + j.length, 0);
    if (crus > 0 && crus < MIN_TOKENS_POUR_UNE_COUCHE) {
      for (const [p, jetons] of parPage) {
        if (jetons.length === 0) continue;
        parPage.delete(p);
        if (regardees < d.pagesMax) {
          regardees += 1;
          aDessiner.push(p);
        } else pagesNonLues += 1;
      }
    }
    dire({ genre: "fin", jetons: [...parPage.values()].flat(), aDessiner, pagesNonLues });
  } catch (e) {
    // Le nom d'une erreur ne traverse pas toujours la frontière d'un fil : il se dit.
    if (!(e instanceof Error) || !PDF_QUI_NE_S_OUVRE_PAS.has(e.name)) throw e;
    dire({ genre: "echec", nom: e.name });
  } finally {
    await tache.destroy();
  }
}

if (parentPort) {
  const port = parentPort;
  await lire(workerData as DemandeDeLecture, (m, transferts) => port.postMessage(m, transferts));
}
