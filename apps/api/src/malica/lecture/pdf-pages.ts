/**
 * Lire un PDF reçu : ses mots exacts où le texte se croit, l'image des autres pages, et le compte
 * de celles qui restent sans lecture.
 *
 * Tout le travail sur le fichier se fait dans un fil borné en temps, en mémoire et en mots
 * (`pdf-fil.ts`) ; les bornes sont celles du pack (`ref.socle_params`, `ReglesDeLecture.pdf`).
 * Dépassées, le PDF finit en `lecture.pdf_trop_lourd` : un code, jamais une API figée.
 */
import { dansUnFilBorne } from "../../fil-borne.ts";
import { PLAFOND_PIXELS } from "../../miniature.ts";
import type { DemandeDeLecture, MessageDeLecture } from "./pdf-fil.ts";
import { pagesDessineesDuPdf, type PageImage } from "./pdf-image.ts";
import type { PertesAdmises } from "./pdf-text.ts";
import type { PageToken } from "./token-plan.ts";

/** Les réglages du pack pour lire un PDF (`regles-de-lecture.ts`). */
export interface ReglagesDuPdf {
  /** Le temps laissé à la lecture du fichier, puis pour chaque page rendue en image. */
  readonly delaiMs: number;
  readonly delaiParPageMs: number;
  /** Le tas du fil, en Mo. */
  readonly memoireMo: number;
  /** Les mots au plus d'un PDF qui est une pièce. */
  readonly motsMax: number;
  /** Les parts de page couvertes d'images : voir `DemandeDeLecture`. */
  readonly partImagePleine: number;
  readonly partImageCourte: number;
}

export interface PdfLu {
  /** Les mots des pages dont le texte se croit. */
  tokens: PageToken[];
  /** Les pages à lire en image, dans l'ordre. */
  images: PageImage[];
  /** Les pages ni lues ni rendues : au-delà de la borne, ou impossibles à dessiner. */
  pagesNonLues: number;
}

export async function lireLePdf(
  bytes: Uint8Array,
  params: {
    reglages: ReglagesDuPdf;
    /** Absente : une page à regarder lève, aucune borne n'est supposée (R4). */
    pagesMax: number | undefined;
    pertesAdmises?: PertesAdmises;
    /** Relire par les images un PDF dont le texte n'a pas suffi (le rattrapage). */
    parImages?: boolean;
  },
): Promise<PdfLu> {
  const { reglages } = params;
  // Une COPIE, transférée au fil : pdf.js détache ce qu'il reçoit, l'appelant garde ses octets.
  const copie = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copie).set(bytes);
  const demande: DemandeDeLecture = {
    octets: new Uint8Array(copie),
    plafondPixels: PLAFOND_PIXELS,
    motsMax: reglages.motsMax,
    partImagePleine: reglages.partImagePleine,
    partImageCourte: reglages.partImageCourte,
    pagesMax: params.pagesMax ?? 0,
    parImages: params.parImages ?? false,
    ...(params.pertesAdmises ? { pertesAdmises: params.pertesAdmises } : {}),
  };
  const images: PageImage[] = [];
  const issue = await dansUnFilBorne<MessageDeLecture, Extract<MessageDeLecture, { genre: "fin" }>>(
    new URL("./pdf-fil.ts", import.meta.url),
    demande,
    [copie],
    reglages,
    (m) => {
      if (m.genre === "echec") throw new Error(`lecture.pdf_illisible : ${m.nom}`);
      if (m.genre === "trop_lourd")
        throw new Error(`lecture.pdf_trop_lourd : plus de ${reglages.motsMax} mots`);
      if (m.genre === "fin") return { valeur: m };
      images.push({
        dataUrl: `data:image/png;base64,${Buffer.from(m.png).toString("base64")}`,
        page: m.page,
      });
      return { prolonger: reglages.delaiParPageMs };
    },
  );
  if (!issue.fini) throw new Error(`lecture.pdf_trop_lourd : ${issue.borne}`);
  const { jetons, aDessiner, pagesNonLues } = issue.valeur;
  if (params.pagesMax === undefined && pagesNonLues > 0)
    throw new Error("lecture : réglage absent du pack : lecture.pages_max");

  const dessinees =
    aDessiner.length > 0
      ? await pagesDessineesDuPdf(
          bytes,
          aDessiner,
          reglages.delaiMs + reglages.delaiParPageMs * aDessiner.length,
        )
      : [];
  return {
    tokens: jetons,
    images: [...images, ...dessinees].sort((a, b) => a.page - b.page),
    pagesNonLues: pagesNonLues + aDessiner.length - dessinees.length,
  };
}
