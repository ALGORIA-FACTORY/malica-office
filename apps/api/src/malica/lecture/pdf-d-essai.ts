/**
 * Des PDF d'essai construits octet par octet : aucune pièce réelle, aucun outil extérieur.
 *
 * Chaque épreuve dit ce que la page peint ; ici ne sont que la structure du fichier et ses images.
 * L'image d'essai est toujours la même, 64 × 80 pixels : du papier blanc et un pavé noir en haut à
 * gauche (colonnes 8 à 31, lignes 8 à 15). Où se retrouve le pavé dit comment la page a été rendue.
 */
import { deflateSync } from "node:zlib";

export const LARGEUR = 64;
export const HAUTEUR = 80;

export interface ImageDEssai {
  /** Le dictionnaire de l'objet, sans sa longueur. */
  readonly dico: string;
  readonly octets: Uint8Array;
}

export interface PageDEssai {
  readonly contenu: string;
  readonly images?: Readonly<Record<string, ImageDEssai>>;
  readonly rotation?: 0 | 90 | 180 | 270;
}

const noir = (x: number, y: number) => x >= 8 && x < 32 && y >= 8 && y < 16;
const base = (l: number, h: number) => `/Type /XObject /Subtype /Image /Width ${l} /Height ${h}`;

/** Le pavé en niveaux de gris, compressé en Flate ; `lignes` en prend une bande. */
export function imageGrise(lignes: readonly [number, number] = [0, HAUTEUR]): ImageDEssai {
  const [y0, y1] = lignes;
  const pixels = new Uint8Array(LARGEUR * (y1 - y0));
  for (let y = y0; y < y1; y += 1)
    for (let x = 0; x < LARGEUR; x += 1) pixels[(y - y0) * LARGEUR + x] = noir(x, y) ? 0 : 255;
  return {
    dico: `${base(LARGEUR, y1 - y0)} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`,
    octets: deflateSync(pixels),
  };
}

/** Le pavé en CCITT groupe 4 (encodé par libtiff). */
const G4 = Buffer.from("/zMC////j//////////4AIAI", "base64");

export const imageCcitt: ImageDEssai = {
  dico:
    `${base(LARGEUR, HAUTEUR)} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode ` +
    `/DecodeParms << /K -1 /Columns ${LARGEUR} /Rows ${HAUTEUR} >>`,
  octets: G4,
};

/** Le même, en masque : l'encre se peint, le papier est transparent. */
export const masqueCcitt: ImageDEssai = {
  dico:
    `${base(LARGEUR, HAUTEUR)} /ImageMask true /BitsPerComponent 1 /Filter /CCITTFaxDecode ` +
    `/DecodeParms << /K -1 /Columns ${LARGEUR} /Rows ${HAUTEUR} >>`,
  octets: G4,
};

const u32 = (...v: number[]) =>
  Buffer.concat(v.map((n) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])));

/** Le même en JBIG2 : une page, et une région générique codée en MMR, c'est-à-dire en groupe 4. */
export const imageJbig2: ImageDEssai = (() => {
  const segment = (numero: number, type: number, donnees: Buffer) =>
    Buffer.concat([u32(numero), Buffer.from([type, 0, 1]), u32(donnees.length), donnees]);
  const page = Buffer.concat([u32(LARGEUR, HAUTEUR, 0, 0), Buffer.from([0, 0, 0])]);
  const region = Buffer.concat([u32(LARGEUR, HAUTEUR, 0, 0), Buffer.from([0, 1]), G4]);
  return {
    dico: `${base(LARGEUR, HAUTEUR)} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode`,
    octets: Buffer.concat([segment(0, 48, page), segment(1, 38, region)]),
  };
})();

/** Le même en JPEG 2000 sans perte (encodé par OpenJPEG). */
export const imageJpx: ImageDEssai = {
  dico: `${base(LARGEUR, HAUTEUR)} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /JPXDecode`,
  octets: Buffer.from(
    "AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAUAAAAEAAAQcHAAAAAAAPY29scgEAAAAAABEAAAFcanAyY/9P/1EAKQAAAAAAQAAAAFAAAAAAAAAAAAAAAEAAAABQAAAAAAAAAAAAAQcBAf9SAAwAAAABAAAEBAAB/1wABEBA/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAA6gAB/5Pv4WdfaEDOyIDSocf9WZOjyDyBV5vd3p7wm5hKWlvqGi/+DmwAAAAYSEv/SaGhQAAAAYSEv+O7YAAAAAwkJZMYAAwkJfDbQAADCQlm7kADCQl//BEkAAAAAAAABhISxTuABhIS+G2gAAGEhLN3IAGEhL/+CJIAAAAAAAADCQlincADCQl8NtAAAMJCWbuQAMJCX/8CJIAAAAAAAADCQlincADCQl8NtAAAMJCWbuQAMJCX/2CJIAAAAAAAADCQlincADCQl8NtAAAMJCWbuQAMJCX/fxQAXK//Rq4X/9k=",
    "base64",
  ),
};

/** L'image `nom` posée sur toute la page de 400 × 500 points. */
export const pleinePage = (nom: string) => `q 400 0 0 500 0 0 cm /${nom} Do Q`;

/** Des lignes de texte ; `mode` 3 les rend invisibles, comme la couche d'un copieur. */
export const texte = (lignes: readonly string[], mode = 0) =>
  `BT /F1 12 Tf ${mode} Tr 40 460 Td 16 TL ${lignes.map((l) => `(${l}) Tj T*`).join(" ")} ET`;

/** De quoi faire une couche de texte (plus que `MIN_TOKENS_POUR_UNE_COUCHE`). */
export const FACTURE = [
  "FACTURE 2026-014 du 12/03/2026",
  "Fournisseur Essai SARL Tunis",
  "Client Demo SA Sfax",
  "Papier A4 10 x 5,000 50,000",
  "Total HT 50,000",
  "TVA 19 9,500",
  "Timbre 1,000",
  "Net a payer 60,500",
] as const;

export function pdfDEssai(pages: readonly PageDEssai[]): Uint8Array {
  const objets: Buffer[] = [];
  const flux = (dico: string, octets: Uint8Array) =>
    Buffer.concat([
      Buffer.from(`<< ${dico} /Length ${octets.length} >>\nstream\n`),
      octets,
      Buffer.from("\nendstream"),
    ]);
  const ajouter = (corps: Buffer | string) => objets.push(Buffer.from(corps as string));
  const kids: number[] = [];
  // Une image donnée à deux pages n'est écrite qu'une fois, comme dans un vrai fichier.
  const ecrites = new Map<ImageDEssai, number>();
  ajouter("<< /Type /Catalog /Pages 2 0 R >>");
  ajouter("");
  ajouter("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (const page of pages) {
    const refs = Object.entries(page.images ?? {}).map(([nom, image]) => {
      if (!ecrites.has(image)) ecrites.set(image, ajouter(flux(image.dico, image.octets)));
      return `/${nom} ${ecrites.get(image)} 0 R`;
    });
    const contenu = ajouter(flux("", Buffer.from(page.contenu)));
    kids.push(
      ajouter(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Rotate ${page.rotation ?? 0} ` +
          `/Resources << /Font << /F1 3 0 R >> /XObject << ${refs.join(" ")} >> >> ` +
          `/Contents ${contenu} 0 R >>`,
      ),
    );
  }
  objets[1] = Buffer.from(
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`,
  );
  const morceaux = [Buffer.from("%PDF-1.7\n")];
  let taille = morceaux[0]!.length;
  const positions = objets.map((corps, i) => {
    const debut = taille;
    const objet = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`),
      corps,
      Buffer.from("\nendobj\n"),
    ]);
    morceaux.push(objet);
    taille += objet.length;
    return debut;
  });
  morceaux.push(
    Buffer.from(
      `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n` +
        positions.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
        `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${taille}\n%%EOF\n`,
    ),
  );
  return new Uint8Array(Buffer.concat(morceaux));
}
