/**
 * Des images au PDF — sans cadrage.
 *
 * Ce que la numérisation (`scanner.ts`) et la page A4 du reçu partagent :
 * décoder une image, la réduire, l'encoder en JPEG sous budget, et poser les
 * JPEG dans un PDF minimal. Rien de la géométrie du cadrage n'est ici : ce
 * module est petit, et il est chargé avec l'écran, pas au premier geste.
 *
 * ================================================ POURQUOI IL EXISTE (H-25)
 *
 * 4 décembre 2026, recette : hors ligne, « Importer des images » perdait la
 * photo quand le module de cadrage n'avait pas encore été chargé — il se
 * télécharge au premier geste, et le service worker ne garde rien en cache
 * (ANO-033). L'écran disait « Une erreur est survenue », rien n'entrait dans
 * la file. Sans cadrage, la photo entre quand même, réduite et encodée en
 * PDF, comme toutes les pièces : `pdfSansCadrage`.
 */

/** Côté maximal de l'image redressée : au-delà, l'OCR ne gagne plus rien. */
export const MAX_SIDE = 1800;

/** Qualité de départ, puis recherche descendante jusqu'au budget de poids. */
const JPEG_QUALITY_MAX = 0.78;
const JPEG_QUALITY_MIN = 0.42;
/**
 * Budget de poids par page : au-delà, la qualité descend d'un cran.
 *
 * 190 000 octets convenaient à une page GRISE, dont les plans de chrominance
 * sont plats. L'archive garde désormais la couleur (voir
 * `etirerEnGardantLaCouleur`), et une page couleur pèse davantage à qualité
 * égale. Le plafond demandé est de 350 Ko ; on se tient sous lui avec une
 * marge, et la garantie est STRUCTURELLE — la boucle de `compresserPage`
 * descend la qualité jusqu'à ce que la page y entre, elle n'espère pas.
 *
 * `archive-couleur.test.ts` vérifie que ce budget reste sous le plafond.
 */
export const PAGE_BYTES_BUDGET = 340_000;

// ----------------------------------------------------------------- décodage

export async function decode(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    return await createImageBitmap(blob);
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image illisible"));
      img.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

export function sizeOf(img: ImageBitmap | HTMLImageElement): { w: number; h: number } {
  const w = "width" in img ? img.width : 0;
  const h = "height" in img ? img.height : 0;
  return { w, h };
}

export function canvasOf(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("canvas 2d indisponible");
  return g;
}

// ---------------------------------------------------------------- JPEG

async function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", quality),
  );
  if (!blob) throw new Error("encodage JPEG impossible");
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Encodage sous budget : on descend la qualité par crans tant que la page pèse
 * plus que le budget, sans jamais passer sous le plancher de lisibilité.
 */
export async function encodeUnderBudget(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  let best = await toJpeg(canvas, JPEG_QUALITY_MAX);
  let q = JPEG_QUALITY_MAX;
  while (best.length > PAGE_BYTES_BUDGET && q > JPEG_QUALITY_MIN) {
    q = Math.max(JPEG_QUALITY_MIN, q - 0.08);
    best = await toJpeg(canvas, q);
  }
  return best;
}

// ---------------------------------------------------------------- PDF

function pdfEscape(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export interface PdfPageImage {
  jpeg: Uint8Array;
  widthPx: number;
  heightPx: number;
}

/**
 * PDF multi-pages, une image JPEG par page en flux `DCTDecode` : aucune
 * recompression, donc le poids du PDF est celui des JPEG à quelques centaines
 * d'octets près.
 */
export function buildImagesPdf(pages: readonly PdfPageImage[], title: string): Blob {
  if (pages.length === 0) throw new Error("aucune page à encoder");
  // 200 dpi : 1 px = 72/200 pt.
  const scale = 72 / 200;
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === "string" ? enc.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  const startObject = () => {
    offsets.push(length);
  };

  // 1 catalogue, 2 arbre de pages, puis 3 objets par page, puis l'info.
  const pageObj = (i: number) => 3 + i * 3;
  const kids = pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ");
  const infoObj = 3 + pages.length * 3;

  push("%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n");
  startObject();
  push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  startObject();
  push(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((page, i) => {
    const pw = +(page.widthPx * scale).toFixed(2);
    const ph = +(page.heightPx * scale).toFixed(2);
    const n = pageObj(i);
    startObject();
    push(
      `${n} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] ` +
        `/Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>\nendobj\n`,
    );
    startObject();
    push(
      `${n + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.widthPx} ` +
        `/Height ${page.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
        `/Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    );
    push(page.jpeg);
    push("\nendstream\nendobj\n");
    const content = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;
    startObject();
    push(`${n + 2} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);
  });

  startObject();
  push(
    `${infoObj} 0 obj\n<< /Title (${pdfEscape(title)}) /Producer (Malica Office) ` +
      `/CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z) >>\nendobj\n`,
  );

  const xrefStart = length;
  let xref = `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  push(xref);
  push(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info ${infoObj} 0 R >>\n` +
      `startxref\n${xrefStart}\n%%EOF\n`,
  );

  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

/** Le nom du PDF d'une pièce : sa base, et l'instant de sa fabrication. */
export function nomDuPdf(baseName: string): string {
  return `${baseName}-${new Date().toISOString().replace(/[:.]/g, "-")}.pdf`;
}

// ------------------------------------------------------- sans le cadrage

/** Ce que rend `pdfSansCadrage` : la forme de `ScanResult` qui sert à la capture. */
export interface PdfSansCadrage {
  blob: Blob;
  name: string;
  /** Jamais : rien n'a été cadré. */
  cropped: false;
}

/**
 * Des images → un PDF, une page par image, sans cadrage ni redressement :
 * réduites au même côté maximal que les pages numérisées, encodées sous le
 * même budget. Le repli quand le module de cadrage ne se charge pas (H-25) :
 * la photo n'est jamais perdue, elle est seulement moins bien cadrée.
 */
export async function pdfSansCadrage(
  images: readonly Blob[],
  baseName = "piece",
): Promise<PdfSansCadrage> {
  const pages: PdfPageImage[] = [];
  for (const image of images) {
    const img = await decode(image);
    const { w, h } = sizeOf(img);
    if (!w || !h) throw new Error("image illisible");
    const echelle = Math.min(1, MAX_SIDE / Math.max(w, h));
    const toile = canvasOf(w * echelle, h * echelle);
    ctx2d(toile).drawImage(img as CanvasImageSource, 0, 0, toile.width, toile.height);
    if ("close" in img) img.close();
    pages.push({
      jpeg: await encodeUnderBudget(toile),
      widthPx: toile.width,
      heightPx: toile.height,
    });
  }
  const name = nomDuPdf(baseName);
  return { blob: buildImagesPdf(pages, name), name, cropped: false };
}
