/**
 * Le titre de l'onglet — celui de la page ouverte, dans la langue choisie.
 *
 * Chaque route nomme sa clé (`staticData: { titre }`) ; la plus profonde
 * l'emporte. Deux moments, une seule règle :
 *
 *   - l'en-tête de la racine (`head`) l'écrit d'abord, au serveur compris, où
 *     la langue de la personne n'est pas connue : la langue de repli ;
 *   - `useTitreDeLaPage` le met dans la langue affichée, et le suit quand on
 *     change de page ou de langue.
 *
 * Toujours un mot du dictionnaire, jamais le nom d'un client ni d'une société :
 * un onglet se voit par-dessus l'épaule, et reste dans l'historique.
 */
import { useMatches } from "@tanstack/react-router";
import { useEffect } from "react";

import type { MessageKey } from "@malica/socle/messages-fr";

import { useI18n } from "@/i18n";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** La clé du titre de l'onglet. */
    titre?: MessageKey;
  }
}

const MARQUE = "Malica Office";

interface Page {
  status: string;
  staticData: { titre?: MessageKey };
}

/** Une page encore en chargement n'a pas ses mots : l'onglet attend avec elle. */
function cleDuTitre(pages: readonly Page[]): MessageKey | undefined {
  return pages.filter((p) => p.status === "success" && p.staticData.titre).at(-1)?.staticData.titre;
}

function titre(cle: MessageKey | undefined, dire: (cle: MessageKey) => string): string {
  return cle ? `${dire(cle)} — ${MARQUE}` : MARQUE;
}

/** Le titre écrit par l'en-tête de la racine. */
export function titreDeLaPage(pages: readonly Page[], dire: (cle: MessageKey) => string): string {
  return titre(cleDuTitre(pages), dire);
}

export function useTitreDeLaPage(): void {
  const { t } = useI18n();
  const cle = useMatches({ select: cleDuTitre });
  // L'en-tête se réécrit à chaque navigation, dans la langue de repli : on
  // repasse derrière lui, même quand la page garde son titre.
  const enTete = useMatches({ select: (pages) => pages[0]?.meta });
  useEffect(() => {
    document.title = titre(cle, t);
  }, [cle, enTete, t]);
}
