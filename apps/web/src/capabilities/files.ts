/**
 * Module de capacité « fichiers » — seul endroit qui parle au navigateur.
 * Le passage à Capacitor remplace cette implémentation, pas les écrans.
 */

import { numeriseurDeLAppareil } from "./numerisation";
import { pdfSansCadrage } from "./pdf-d-images";
/*
 * Le cadrage (1 450 lignes de géométrie d'image) ne se charge qu'au premier
 * geste qui l'emploie : `files` est lu par l'écran PME à son ouverture, et
 * un import direct l'y emmenait — l'import dynamique de `cadrage.ts` et de la
 * caméra ne découpait alors plus rien (avertissement INEFFECTIVE_DYNAMIC_IMPORT).
 */
import type { DefautDePhoto, OptionsDePreparation } from "./scanner";
import type * as Scanner from "./scanner";

/**
 * Le module de cadrage, ou `null` s'il ne se charge pas.
 *
 * Recette H-25 (4 décembre 2026) : hors ligne, avant le premier geste de la
 * session, son téléchargement échoue — le service worker ne garde rien en
 * cache (ANO-033). L'import levait, l'écran disait « Une erreur est
 * survenue », et la photo était perdue. Sans lui, la photo entre quand même,
 * non cadrée (`pdfSansCadrage`) : la capture ne s'arrête jamais.
 */
async function leCadrage(): Promise<typeof Scanner | null> {
  try {
    return await import("./scanner");
  } catch {
    return null;
  }
}

export interface PickedFile {
  blob: Blob;
  name: string;
  /** Provenance : appareil photo ou fichier PDF. Le stockage, lui, est toujours PDF. */
  source: "photo" | "pdf";
  /** Vrai si le document a été détecté et redressé avant l'encodage PDF. */
  cropped?: boolean;
  /**
   * Une photo IMPORTÉE (galerie, fichier) que la caméra n'a pas jugée : ses défauts,
   * dits avant l'envoi sans la refuser. Absent pour un PDF et pour les pages du scanner,
   * que la caméra a déjà refusées si elles étaient mauvaises.
   */
  defauts?: readonly DefautDePhoto[];
  /** La clé de sa future pièce, si la photo est déjà gardée sur l'appareil (`photosEnAttente`). */
  cle?: string;
}

const IMAGE_ACCEPT = "image/*";
const PDF_ACCEPT = "application/pdf";

/**
 * Des fichiers choisis comme PDF qui n'en sont pas.
 *
 * Recette du 20 octobre 2026 : un `.txt`, ou un fichier renommé en `.pdf`,
 * entrait comme une facture et consommait une lecture. `accept` n'est qu'un
 * conseil au sélecteur ; ce qui fait foi, ce sont les premiers octets — un
 * PDF commence par `%PDF-`.
 */
export class FichierNonPdf extends Error {
  readonly noms: readonly string[];
  constructor(noms: readonly string[]) {
    super(`pas un PDF : ${noms.join(", ")}`);
    this.name = "FichierNonPdf";
    this.noms = noms;
  }
}

/** Le fichier commence-t-il par la signature d'un PDF ? */
async function estUnPdf(blob: Blob): Promise<boolean> {
  const morceau = blob.slice(0, 1024);
  const octets =
    typeof morceau.arrayBuffer === "function"
      ? await morceau.arrayBuffer()
      : await new Promise<ArrayBuffer>((ok, ko) => {
          const r = new FileReader();
          r.onload = () => ok(r.result as ArrayBuffer);
          r.onerror = () => ko(r.error);
          r.readAsArrayBuffer(morceau);
        });
  // La norme tolère quelques octets avant l'en-tête : on le cherche dans le premier kilo.
  return String.fromCharCode(...new Uint8Array(octets)).includes("%PDF");
}

/** Des fichiers donnés pour des PDF : tous le sont, ou le lot est refusé avec leurs noms. */
async function verifierLesPdf(choisis: readonly PickedFile[]): Promise<PickedFile[]> {
  const refuses: string[] = [];
  for (const f of choisis) if (!(await estUnPdf(f.blob))) refuses.push(f.name);
  if (refuses.length > 0) throw new FichierNonPdf(refuses);
  return [...choisis];
}

async function pickPdfs(plusieurs = true): Promise<PickedFile[]> {
  return verifierLesPdf(await pick(PDF_ACCEPT, false, plusieurs));
}

/** Un fichier du navigateur, tel que la capture le reçoit. */
function enPiece(file: File): PickedFile {
  return {
    blob: file,
    name: file.name,
    source: file.type === "application/pdf" ? "pdf" : "photo",
  };
}

/**
 * Choisir des fichiers.
 *
 * ================================================= POURQUOI « PLUSIEURS »
 *
 * 11 octobre 2026 : « et l'upload plusieurs doc pdf ? »
 *
 * L'entrée n'avait pas l'attribut `multiple` : un document à la fois. Pour
 * quelqu'un qui rattrape un mois de factures, c'est trente allers-retours —
 * et trente occasions d'arrêter en route.
 *
 * `plusieurs` ne change rien au cas d'un seul : l'appel rend un tableau, et
 * un tableau d'un élément se traite comme avant. La photo, elle, reste
 * unitaire : on ne prend pas deux photos à la fois, et le multi-page d'UNE
 * pièce a déjà son chemin.
 */
function pick(accept: string, capture: boolean, plusieurs: boolean): Promise<PickedFile[]> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve([]);
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    if (capture) input.setAttribute("capture", "environment");
    if (plusieurs) input.multiple = true;
    input.onchange = () => {
      resolve([...(input.files ?? [])].map(enPiece));
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/**
 * Une image ne quitte jamais cette frontière : elle est cadrée, redressée puis
 * encodée en PDF. Aucune pièce n'est stockée en image.
 *
 * Le cadrage se fait EN SÉRIE, une image après l'autre. Dix images cadrées
 * ensemble font dix canevas vivants en même temps, et un téléphone d'entrée
 * de gamme rend l'âme avant la cinquième.
 */
async function scan(accept: string, capture: boolean, plusieurs = false): Promise<PickedFile[]> {
  return cadrerLesImages(await pick(accept, capture, plusieurs));
}

async function cadrerLesImages(choisis: readonly PickedFile[]): Promise<PickedFile[]> {
  const prets: PickedFile[] = [];
  for (const picked of choisis) {
    if (picked.source === "pdf") {
      prets.push(picked);
      continue;
    }
    const base = picked.name.replace(/\.[^.]+$/, "") || "piece";
    const cadrage = await leCadrage();
    if (!cadrage) {
      const brute = await pdfSansCadrage([picked.blob], base);
      prets.push({ blob: brute.blob, name: brute.name, source: "photo", cropped: false });
      continue;
    }
    const scanned = await cadrage.scanToPdf(picked.blob, base);
    prets.push({
      blob: scanned.blob,
      name: scanned.name,
      source: "photo",
      cropped: scanned.cropped,
      defauts: scanned.defauts,
    });
  }
  return prets;
}

/**
 * Un geste de capture : la photo (toujours une), des images, des PDF.
 *
 * Les pièces et la carte d'identification fiscale passent par ce même
 * aiguillage (23 novembre 2026, « je veux tous comme 2 ») : un seul endroit
 * sait quel sélecteur ouvre quel moyen. `plusieurs = false` borne le sélecteur
 * à un fichier — une carte se lit sur une face, et en accepter dix serait en
 * ignorer neuf en silence.
 */
async function choisir(
  moyen: "photo" | "images" | "pdf" | "fichier",
  plusieurs = true,
): Promise<PickedFile[]> {
  // Une image ou un PDF, sans demander lequel : les octets le disent.
  if (moyen === "fichier")
    return preparer(await pick(`${IMAGE_ACCEPT},${PDF_ACCEPT}`, false, plusieurs));
  if (moyen === "pdf") return pickPdfs(plusieurs);
  if (moyen === "images") return scan(IMAGE_ACCEPT, false, plusieurs);
  return scan(IMAGE_ACCEPT, true);
}

/**
 * Des fichiers glissés sur l'écran ou collés (⌘V) au poste de bureau : les MÊMES contrôles que
 * « Importer des images / PDF ». Un PDF doit en être un (ses premiers octets), une image est
 * cadrée et encodée en PDF ; tout autre fichier refuse le lot, nommé, avant qu'une lecture soit
 * consommée — comme un `.txt` renommé en `.pdf` au sélecteur.
 */
function deposer(fichiers: readonly File[]): Promise<PickedFile[]> {
  return preparer(fichiers.map(enPiece));
}

async function preparer(lot: readonly PickedFile[]): Promise<PickedFile[]> {
  const autres = lot.filter((f) => f.source === "photo" && !f.blob.type.startsWith("image/"));
  if (autres.length > 0) throw new FichierNonPdf(autres.map((f) => f.name));
  await verifierLesPdf(lot.filter((f) => f.source === "pdf"));
  return cadrerLesImages(lot);
}

/**
 * Plusieurs pages, un seul PDF compact : la pièce reste une pièce.
 */
async function scanPages(
  pages: readonly Blob[],
  options: OptionsDePreparation = {},
  baseName = "piece",
): Promise<PickedFile | null> {
  if (pages.length === 0) return null;
  const cadrage = await leCadrage();
  const scanned = cadrage
    ? await cadrage.scanPagesToPdf(pages, baseName, options)
    : await pdfSansCadrage(pages, baseName);
  return { blob: scanned.blob, name: scanned.name, source: "photo", cropped: scanned.cropped };
}

export const files = {
  /**
   * Le scanner de l'appareil lui-même — VisionKit sur iOS, ML Kit sur Android.
   *
   * `null` hors de la coque native, et c'est le cas courant : l'écran ouvre
   * alors son propre cadrage. Rien d'autre ne change, parce que les deux
   * rendent la même chose : des pages déjà redressées.
   */
  scannerDeLAppareil: numeriseurDeLAppareil,
  /**
   * Le moyen choisi à l'écran : des images (autant de pièces, chacune
   * cadrée), des PDF, ou une photo.
   */
  choisir,
  /** Plusieurs PDF d'un coup : c'est le cas du rattrapage d'un mois. */
  pickPdfs,
  /** Ce qu'on glisse ou colle sur l'écran d'ajout, au poste de bureau. */
  deposer,
  /** Plusieurs PAGES d'UNE pièce — à ne pas confondre avec ce qui précède. */
  scanPages,
  newIdempotencyKey: () => crypto.randomUUID(),
};
