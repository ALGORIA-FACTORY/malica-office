/**
 * Télécharger une facture de la plateforme en PDF — un geste, deux écrans.
 *
 * Le titulaire d'une PME depuis ses réglages (Abonnement › Vos factures), l'opérateur depuis
 * la tour (Factures). Les deux lisent la même facture par `factureDetail` (sous la RLS de
 * chacun), la préparent par `factureImprimable` et la dessinent par `rendreFactureEnPdf` : une
 * seule mise en page, jamais deux.
 *
 * La tour peut aussi demander un APERÇU : la dernière facture, avec l'en-tête qu'elle est en
 * train de saisir (pas encore enregistré) et un filigrane « spécimen ».
 *
 * La note d'honoraires d'une comptabilité (recette E-02) passe par la même mise en page
 * (`useTelechargerLaNoteDHonoraires`) : préparée par `noteDHonorairesImprimable` depuis la note
 * que l'écran a lue, dessinée sans le monogramme de Malica — l'émetteur est la comptabilité.
 */
import { useMutation } from "@tanstack/react-query";
import { useCallback } from "react";

import marqueRg from "@/assets/rg-mark.svg";
import { enregistrerUnFichier } from "@/capabilities/enregistrer-un-fichier";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { FactureRendue } from "@/capabilities/facture-pdf";
import type { FactureImprimable } from "@/lib/facture-imprimable";
import type { EnteteDeFacture, FactureHonorairesDossier } from "@malica/socle/ports/repositories";

interface DemandeDeFacture {
  factureId: string;
  /** L'aperçu de la tour : l'en-tête lu, revu par ce qu'elle est en train de saisir. */
  apercu?: (entete: EnteteDeFacture) => EnteteDeFacture;
}

/** Le monogramme rG, chargé pour le canevas ; `null` s'il ne se charge pas. */
async function chargerLaMarque(): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined") return null;
  const image = new Image();
  image.src = marqueRg;
  try {
    await Promise.race([
      image.decode(),
      new Promise((_, rejeter) => setTimeout(() => rejeter(new Error("marque")), 3000)),
    ]);
    return image;
  } catch {
    return null;
  }
}

/** Ce que la préparation et le dessin lèvent : des clés du dictionnaire, dites telles quelles. */
const ERREURS_DU_PDF: readonly MessageKey[] = [
  "facture.pdf.sans_emetteur",
  "facture.pdf.canevas_indisponible",
  "facture.pdf.encodage_impossible",
  "facture.pdf.note.non_emise",
];

type Traduire = ReturnType<typeof useI18n>["t"];
type Preparer<D> = (demande: D, t: Traduire, locale: string) => Promise<FactureImprimable>;

/** Ce que la préparation ou le dessin a levé, dans la langue du lecteur. */
export function erreurDuPdf(e: unknown, t: Traduire): string {
  const propre = ERREURS_DU_PDF.find((cle) => e instanceof Error && e.message === cle);
  return propre
    ? t(propre)
    : texteDeLErreur(e, "hooks/use-telecharger-la-facture", t("common.error"));
}

/** Préparer puis dessiner : la seule mise en page, quel que soit l'usage du PDF. */
async function rendre<D>(
  preparer: Preparer<D>,
  avecLaMarque: boolean,
  demande: D,
  t: Traduire,
  locale: string,
  dir: "ltr" | "rtl",
): Promise<FactureRendue> {
  const [imprimable, { rendreFactureEnPdf }] = await Promise.all([
    preparer(demande, t, locale),
    import("@/capabilities/facture-pdf"),
  ]);
  const marque = avecLaMarque ? await chargerLaMarque() : null;
  return rendreFactureEnPdf(imprimable, dir, marque);
}

/** Préparer, dessiner, enregistrer : le geste commun, et son erreur dans la langue du lecteur. */
function useTelechargementPdf<D>(preparer: Preparer<D>, avecLaMarque: boolean) {
  const { t, locale, dir } = useI18n();
  const telecharger = useMutation({
    mutationFn: async (demande: D) => {
      const rendu = await rendre(preparer, avecLaMarque, demande, t, locale, dir);
      return (await enregistrerUnFichier(rendu.blob, rendu.name)).chemin;
    },
  });
  /** Ce qui n'a pas marché, dans la langue du lecteur. */
  const e = telecharger.error;
  const erreur = e ? erreurDuPdf(e, t) : null;
  return { telecharger, erreur };
}

async function preparerLaFacture(
  demande: DemandeDeFacture,
  t: Traduire,
  locale: string,
): Promise<FactureImprimable> {
  const detail = await office().facturation.factureDetail(demande.factureId);
  const lue = demande.apercu ? { ...detail, entete: demande.apercu(detail.entete) } : detail;
  const { factureImprimable } = await import("@/lib/facture-imprimable");
  return factureImprimable(lue, t, locale, Boolean(demande.apercu));
}

export function useTelechargerLaFacture() {
  return useTelechargementPdf(preparerLaFacture, true);
}

/**
 * La facture de la plateforme dessinée, sans l'enregistrer : le MÊME PDF que « PDF », pour
 * sa miniature et pour l'envoyer à la lecture (« Vos factures », 6 décembre 2026).
 */
export function useRendreLaFacture() {
  const { t, locale, dir } = useI18n();
  return useCallback(
    (factureId: string) => rendre(preparerLaFacture, true, { factureId }, t, locale, dir),
    [t, locale, dir],
  );
}

/** La note telle que l'écran l'a lue, et le jour de l'écran (la couleur du point). */
interface DemandeDeNoteDHonoraires {
  note: FactureHonorairesDossier;
  aujourdhui: string;
}

async function preparerLaNote(
  demande: DemandeDeNoteDHonoraires,
  t: Traduire,
  locale: string,
): Promise<FactureImprimable> {
  const { noteDHonorairesImprimable } = await import("@/lib/facture-imprimable");
  return noteDHonorairesImprimable(demande.note, t, locale, demande.aujourdhui);
}

export function useTelechargerLaNoteDHonoraires() {
  return useTelechargementPdf(preparerLaNote, false);
}
