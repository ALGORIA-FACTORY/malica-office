/**
 * Le refus d'un fichier choisi, en mots : pas un PDF, file pleine, ou l'erreur elle-même.
 */
import { FichierNonPdf } from "@/capabilities/files";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { FilePleine } from "@/lib/hors-ligne/vidage";
import type { useI18n } from "@/i18n";

export function texteDuRefusDeFichier(
  e: unknown,
  ou: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (e instanceof FilePleine) return t("pme.file.pleine");
  return e instanceof FichierNonPdf
    ? t("pme.file.pasUnPdf", { noms: e.noms.join(", ") })
    : texteDeLErreur(e, ou, t("common.error"));
}
