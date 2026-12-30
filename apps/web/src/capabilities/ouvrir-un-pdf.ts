/**
 * Module de capacité « ouvrir un PDF » — le seul endroit où pdf.js se charge, pour la
 * visionneuse (`DocumentView`) comme pour l'image d'une page (aperçu, zone citée).
 */
import type { PDFDocumentLoadingTask, PDFWorker } from "pdfjs-dist";

import { noterAuJournal } from "@/lib/journal-atelier";

/** Le worker de pdf.js, partagé par tous les documents ouverts, et jamais fermé avec l'un d'eux. */
let lecteur: PDFWorker | undefined;

/** Ouvre un document : une copie des octets part au worker, `contenu` reste à qui le tient. */
export async function ouvrirUnPdf(contenu: ArrayBuffer): Promise<PDFDocumentLoadingTask> {
  /*
   * =========================================== LA CONSTRUCTION « LEGACY »
   *
   * 20 octobre 2026, recette : l'aperçu était VIDE sur des navigateurs à
   * jour de quelques mois (Chromium 141). pdf.js 6 appelle
   * `Map.prototype.getOrInsertComputed`, une méthode que ces moteurs
   * n'ont pas encore. La construction `legacy` de pdf.js embarque ses
   * compléments de compatibilité, pour la bibliothèque ET pour le worker :
   * on prend les deux, sinon le worker plante seul et en silence.
   */
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  /*
   * ============================ « Cannot transfer object of unsupported type »
   *
   * Ce message, que l'utilisateur a vu tel quel sur son téléphone, ne
   * vient pas du document : il vient du repli de pdf.js.
   *
   * On lui donnait l'ADRESSE du fichier du worker (`?url`). pdf.js
   * ouvrait alors lui-même un worker, en devinant s'il fallait un worker
   * classique ou un module — et il devinait mal : le fichier de pdf.js
   * est un module ES. Le worker mourait à sa première ligne, pdf.js
   * basculait sans rien dire sur son « faux worker », qui fait passer les
   * images par un canal incapable de transférer un tampon. D'où ce
   * message, en anglais, au milieu d'un écran français.
   *
   * On ne lui donne plus une adresse mais le worker LUI-MÊME, construit
   * par Vite avec le bon type. Il n'y a plus rien à deviner, donc plus de
   * repli possible — ni en développement, ni dans le paquet livré.
   *
   * Et on le passe à CHAQUE ouverture, au lieu de le poser en `workerPort`
   * global. Un worker que pdf.js prend lui-même appartient au document qui se
   * ferme : le temps de sa fermeture, pdf.js refuse toute ouverture (« the
   * worker is being destroyed »), et celle qui était en cours échoue. Un
   * worker reçu n'est pas à lui : fermer un document ne touche que ce document.
   */
  const { default: PdfWorker } = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker");
  if (!lecteur) {
    const port = new PdfWorker();
    // Un worker mort ne se réutilise pas : la prochaine ouverture (« Réessayer ») en crée un neuf.
    port.addEventListener("error", () => {
      lecteur = undefined;
    });
    lecteur = pdfjs.PDFWorker.create({ port });
  }
  // `getDocument` transfère le tampon au worker, ce qui le détache : on lui en donne une copie.
  return pdfjs.getDocument({ data: new Uint8Array(contenu.slice(0)), worker: lecteur });
}

/** La finesse d'une page dessinée (200 ppp, celle de nos numérisations), et son plus grand côté. */
const PIXELS_PAR_POINT = 200 / 72;
const COTE_MAX = 2400;

/**
 * L'image d'une page, dessinée par pdf.js ; `null` quand le document ne s'ouvre pas, ou n'a pas
 * cette page. Pour les pages qui ne sont pas des photos : du texte, un logo, un formulaire.
 */
export async function dessinerUnePage(contenu: ArrayBuffer, numero: number): Promise<Blob | null> {
  let chargement: PDFDocumentLoadingTask | null = null;
  try {
    chargement = await ouvrirUnPdf(contenu);
    const doc = await chargement.promise;
    if (numero < 1 || numero > doc.numPages) return null;
    const page = await doc.getPage(numero);
    const nature = page.getViewport({ scale: 1 });
    const vue = page.getViewport({
      scale: Math.min(PIXELS_PAR_POINT, COTE_MAX / Math.max(nature.width, nature.height)),
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vue.width);
    canvas.height = Math.round(vue.height);
    const canvasContext = canvas.getContext("2d");
    if (!canvasContext) return null;
    await page.render({ canvas, canvasContext, viewport: vue }).promise;
    return await new Promise((rendre) => canvas.toBlob(rendre));
  } catch (raison) {
    noterAuJournal("page d'un PDF : dessin", raison);
    return null;
  } finally {
    void chargement?.destroy();
  }
}
