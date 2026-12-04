/**
 * « Aller au contenu » — le premier arrêt de chaque page (recette H, H-10).
 *
 * Sans lui, il fallait 12 à 16 tabulations pour passer la navigation. Invisible tant qu'il n'a
 * pas le focus, il apparaît à la première tabulation et donne le focus au `<main>` de l'espace
 * ouvert (PME, cabinet, Tour) : chacun a le sien, le lien n'a pas à le connaître.
 */
import type { MouseEvent } from "react";

import { useI18n } from "@/i18n";

export function LienDEvitement() {
  const { t } = useI18n();
  const allerAuContenu = (e: MouseEvent<HTMLAnchorElement>) => {
    const contenu = document.querySelector("main");
    if (!contenu) return;
    e.preventDefault();
    if (!contenu.hasAttribute("tabindex")) contenu.setAttribute("tabindex", "-1");
    contenu.focus();
    contenu.scrollIntoView?.({ block: "start" });
  };
  return (
    <a
      href="#contenu"
      onClick={allerAuContenu}
      className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[100] focus:bg-foreground focus:px-4 focus:py-3 focus:text-[14px] focus:font-semibold focus:text-background"
    >
      {t("common.allerAuContenu")}
    </a>
  );
}
