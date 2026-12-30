/**
 * Module de capacité « pages du PDF » — retrouver, dans un PDF que Malica a
 * construit, les images de page telles qu'elles y sont enregistrées.
 *
 * ============================================================== POURQUOI
 *
 * Avant de taper « Lire », la personne doit voir le scan FINAL : non pas
 * l'aperçu fugitif de l'appareil photo, mais les octets qui partiront à la
 * lecture. Nos PDF de scan (`buildImagesPdf`) embarquent chaque page comme
 * une image JPEG intacte, flux `DCTDecode`. Il suffit de les découper : pas
 * de moteur PDF, pas de rendu, pas de perte — l'image affichée EST l'image
 * enregistrée.
 *
 * Un PDF qui ne vient pas de nous (déposé depuis un fichier) n'est pas
 * forcément fait de photos : une facture de logiciel porte du texte, et son
 * logo est une image JPEG comme une autre. Le logo n'est pas la page : dès
 * que le document n'est pas, à coup sûr, une photo par page
 * (`uneImageParPage`), la liste est vide et l'écran dessine la page
 * (`ouvrir-un-pdf.ts`). Ce module n'échoue jamais.
 */

const CHERCHE = new TextEncoder();
const FILTRE = CHERCHE.encode("/DCTDecode");
const LONGUEUR = CHERCHE.encode("/Length ");
const FLUX = CHERCHE.encode("stream");
const OBJET = CHERCHE.encode(" obj");

function indexDe(
  octets: Uint8Array,
  motif: Uint8Array,
  depuis: number,
  jusqua = octets.length,
): number {
  const fin = Math.min(jusqua, octets.length) - motif.length;
  for (let i = Math.max(0, depuis); i <= fin; i += 1) {
    let k = 0;
    while (k < motif.length && octets[i + k] === motif[k]) k += 1;
    if (k === motif.length) return i;
  }
  return -1;
}

/** Le dernier `motif` qui se termine avant `avant`, ou -1. */
function dernierIndexDe(octets: Uint8Array, motif: Uint8Array, avant: number): number {
  for (let i = Math.min(avant, octets.length) - motif.length; i >= 0; i -= 1) {
    let k = 0;
    while (k < motif.length && octets[i + k] === motif[k]) k += 1;
    if (k === motif.length) return i;
  }
  return -1;
}

const ESPACE = (o: number | undefined): boolean => o === 0x20 || o === 0x0a || o === 0x0d;
const CHIFFRE = (o: number | undefined): boolean => o !== undefined && o >= 0x30 && o <= 0x39;

/** L'entier écrit à `depuis` (sans signe), et l'index qui le suit. */
function entierA(
  octets: Uint8Array,
  depuis: number,
  jusqua: number,
): { valeur: number; fin: number } {
  let valeur = 0;
  let i = depuis;
  while (i < jusqua && CHIFFRE(octets[i])) {
    valeur = valeur * 10 + (octets[i]! - 0x30);
    i += 1;
  }
  return { valeur, fin: i };
}

/**
 * Après le premier entier d'une longueur, « 0 R » en fait un renvoi : rend le numéro de l'objet
 * (le premier entier, relu), ou `null` pour une longueur écrite en clair.
 */
function renvoiA(octets: Uint8Array, apresNumero: number, jusqua: number): number | null {
  let i = apresNumero;
  if (!ESPACE(octets[i])) return null;
  while (i < jusqua && ESPACE(octets[i])) i += 1;
  const generation = entierA(octets, i, jusqua);
  if (generation.fin === i) return null;
  i = generation.fin;
  while (i < jusqua && ESPACE(octets[i])) i += 1;
  if (octets[i] !== 0x52 /* R */) return null;
  let debut = apresNumero - 1;
  while (debut > 0 && CHIFFRE(octets[debut - 1])) debut -= 1;
  return entierA(octets, debut, apresNumero).valeur;
}

/** La valeur de l'objet « n 0 obj <entier> endobj », ou `null` s'il n'est pas un entier. */
function longueurDeLObjet(octets: Uint8Array, numero: number): number | null {
  const entete = CHERCHE.encode(`${numero} 0 obj`);
  // Le numéro commence une ligne (après LF ou CR) : « 15 0 obj » ne répond pas à « 5 0 obj ».
  let a = indexDe(octets, entete, 0);
  while (a > 0 && !ESPACE(octets[a - 1])) a = indexDe(octets, entete, a + 1);
  if (a < 0) return null;
  let i = a + entete.length;
  while (i < octets.length && ESPACE(octets[i])) i += 1;
  const lue = entierA(octets, i, octets.length);
  return lue.fin > i ? lue.valeur : null;
}

/** L'écart admis entre les proportions d'une photo et celles de sa page. */
const ECART_DE_PROPORTION = 0.03;

/**
 * Le document est-il une photo par page ? `structure` : le PDF sans les octets de ses images.
 *
 * Non, s'il porte une police (du texte est écrit sur la page), si ses objets sont compressés
 * (`/ObjStm` : on ne voit pas ce qu'il porte), si le compte des images n'est pas celui des
 * pages, ou si une image n'a les proportions d'aucune page. Ce que le fichier ne dit pas (un
 * PDF tronqué, sans page ni format) n'écarte rien.
 */
function uneImageParPage(structure: string, images: readonly string[]): boolean {
  if (/\/Font\b|\/ObjStm\b/.test(structure)) return false;
  const pages = structure.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
  if (pages > 0 && pages !== images.length) return false;
  const proportions = [...structure.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map(([, boite]) => {
    const [x0, y0, x1, y1] = boite!.trim().split(/\s+/).map(Number);
    return Math.abs((x1! - x0!) / (y1! - y0!));
  });
  if (proportions.length === 0) return true;
  return images.every((dictionnaire) => {
    const cote = (nom: string) =>
      Number(new RegExp(`/${nom}\\s+(\\d+)`).exec(dictionnaire)?.[1] ?? NaN);
    const image = cote("Width") / cote("Height");
    return proportions.some((page) => Math.abs(image / page - 1) <= ECART_DE_PROPORTION);
  });
}

/**
 * Les pages JPEG d'un PDF fait de photos, dans l'ordre du fichier ; vide pour tout autre PDF.
 *
 * Chaque image est rendue comme un `Blob` de type `image/jpeg`, prêt pour un
 * `<img>`. Le découpage suit la structure du PDF (`/Length` puis `stream`) :
 * on ne cherche pas des marqueurs JPEG au hasard, qui pourraient tomber au
 * milieu d'une vignette embarquée.
 */
export function pagesJpegDuPdf(pdf: ArrayBuffer | Uint8Array): Blob[] {
  const octets = pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf);
  const pages: Blob[] = [];
  // Le reste du fichier, et le dictionnaire de chaque image : ce qui dit si c'est une page.
  const lisible = new TextDecoder("latin1");
  let structure = "";
  const images: string[] = [];
  let apresLImage = 0;
  let curseur = 0;
  for (;;) {
    const filtre = indexDe(octets, FILTRE, curseur);
    if (filtre < 0) break;
    // La longueur se cherche dans le dictionnaire de CET objet — depuis son
    // « n 0 obj » jusqu'à son « stream ». Chercher en arrière à l'aveugle
    // tombait sur le flux de contenu de la page précédente, plus court, et
    // tronquait l'image.
    const objet = dernierIndexDe(octets, OBJET, filtre);
    const debutDict = objet >= 0 ? objet : Math.max(0, filtre - 400);
    const finDict = indexDe(octets, FLUX, filtre);
    if (finDict < 0) break;
    const longueurA = indexDe(octets, LONGUEUR, debutDict, finDict);
    if (longueurA < 0) {
      curseur = finDict + FLUX.length;
      continue;
    }
    const lue = entierA(octets, longueurA + LONGUEUR.length, finDict);
    // « /Length 5 0 R » : la longueur est un objet à part, que les scanners écrivent après le
    // flux. Lire « 5 » comme la longueur tronquait l'image (11 décembre 2026).
    const renvoi = renvoiA(octets, lue.fin, finDict);
    const n = renvoi === null ? lue.valeur : (longueurDeLObjet(octets, renvoi) ?? 0);
    // Après « stream » : un retour à la ligne (LF, ou CR LF).
    let debut = finDict + FLUX.length;
    if (octets[debut] === 0x0d) debut += 1;
    if (octets[debut] === 0x0a) debut += 1;
    if (n > 0 && debut + n <= octets.length) {
      pages.push(new Blob([octets.slice(debut, debut + n)], { type: "image/jpeg" }));
      images.push(lisible.decode(octets.subarray(debutDict, finDict)));
      structure += lisible.decode(octets.subarray(apresLImage, debut));
      apresLImage = debut + n;
    }
    curseur = debut + Math.max(n, 1);
  }
  if (pages.length === 0) return pages;
  structure += lisible.decode(octets.subarray(apresLImage));
  return uneImageParPage(structure, images) ? pages : [];
}
