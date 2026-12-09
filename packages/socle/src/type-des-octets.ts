/**
 * Le type d'un fichier, lu dans ses premiers octets — jamais dans son nom.
 *
 * Une seule liste pour le serveur (le dépôt refuse un fichier dont les octets
 * ne disent pas le type déclaré) et pour l'écran (« Ouvrir » donne au
 * navigateur le vrai type : sans lui, le PDF d'origine s'enregistrait en .txt,
 * pilote du 9 décembre 2026).
 */

/** Ce qu'il faut lire du début d'un fichier pour le reconnaître : un PDF peut tarder. */
export const TETE_D_UN_FICHIER = 1024;

const latin1 = (tete: Uint8Array, debut: number, fin: number) =>
  String.fromCharCode(...tete.subarray(debut, Math.min(fin, tete.length)));

/** Les marques ISO-BMFF d'une image HEIF/HEIC (`ftyp` à l'octet 4). */
const MARQUES_HEIF = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

/** La liste fermée des types admis, chacun avec sa signature. */
export const SIGNATURES_DES_FICHIERS: Readonly<Record<string, (tete: Uint8Array) => boolean>> = {
  // La norme tolère quelques octets avant l'en-tête : on le cherche dans le premier kilo.
  "application/pdf": (t) => latin1(t, 0, TETE_D_UN_FICHIER).includes("%PDF-"),
  "image/jpeg": (t) => t[0] === 0xff && t[1] === 0xd8 && t[2] === 0xff,
  "image/png": (t) => latin1(t, 0, 8) === "\x89PNG\r\n\x1a\n",
  "image/webp": (t) => latin1(t, 0, 4) === "RIFF" && latin1(t, 8, 12) === "WEBP",
  "image/heic": (t) => latin1(t, 4, 8) === "ftyp" && MARQUES_HEIF.has(latin1(t, 8, 12)),
};

/** Le type que disent les octets, ou `null` s'ils ne sont d'aucun type admis. */
export function typeDesOctets(tete: Uint8Array): string | null {
  for (const [type, reconnait] of Object.entries(SIGNATURES_DES_FICHIERS)) {
    if (reconnait(tete)) return type;
  }
  return null;
}
