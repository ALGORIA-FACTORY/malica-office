/**
 * Ouvrir un PDF avec pdf.js, côté serveur : une seule liste d'options.
 *
 * Le rendu (`miniature-pdf.ts`) et la lecture (`malica/lecture/pdf-fil.ts`) ouvrent les mêmes
 * fichiers. Ils avaient chacun leurs options, et la lecture avait oublié `wasmUrl` : sans lui,
 * pdf.js ne décode ni CCITT G4, ni JBIG2, ni JPEG 2000, et un scan noir et blanc parfaitement net
 * sortait « illisible » (audit du 25 décembre 2026, OCR-03).
 *
 * À n'importer que dans un fil : pdf.js travaille dans les microtâches de qui l'appelle.
 */
import { createRequire } from "node:module";
import path from "node:path";

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * Les données que pdf.js charge — polices standard (un PDF qui nomme Helvetica sans
 * l'embarquer), CMaps, profils ICC, décodeurs wasm (JPX, JBIG2, CCITT) — se lisent dans le
 * paquet installé, sur le disque. Jamais depuis une adresse que le PDF ou le réseau fournirait.
 */
const paquet = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
// pdf.js demands a trailing "/" (not path.sep: on Windows it is "\" and every page fails);
// it then reads with fs.readFile, which takes a Windows path ending in "/".
const dossier = (nom: string) => `${path.join(paquet, nom)}/`;

/** `octets` est TRANSFÉRÉ à pdf.js, donc détaché : le fil en a reçu sa copie. */
export function ouvrirLeDocument(octets: Uint8Array, plafondPixels: number) {
  return getDocument({
    data: octets,
    maxImageSize: plafondPixels,
    // Aucune police système, aucune police chargée par le navigateur : les
    // glyphes se dessinent en tracés, depuis le PDF ou les polices standard.
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    enableXfa: false,
    standardFontDataUrl: dossier("standard_fonts"),
    cMapUrl: dossier("cmaps"),
    iccUrl: dossier("iccs"),
    wasmUrl: dossier("wasm"),
    verbosity: 0,
  });
}
