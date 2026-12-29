/**
 * Les durées de la Tour, écrites à un seul endroit pour que tous ses écrans les disent pareil.
 */
import type { MessageKey } from "@/i18n";
import { quantite } from "@/lib/lisible";

import { ltr } from "./commun";

type Dire = (cle: MessageKey, valeurs?: Record<string, string | number>) => string;

/** Une durée courte, dite dans la plus grande unité qui la rend lisible : « 340 ms », « 6,2 s », « 1 h 42 ». */
export function duree(ms: number, t: Dire, locale: string): string {
  if (ms < 1000) return t("tour.duree.ms", { n: ltr(String(Math.round(ms))) });
  if (ms < 60_000) return t("tour.duree.s", { n: ltr(quantite((ms / 1000).toFixed(1), locale)) });
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return t("tour.duree.min", { n: ltr(String(minutes)) });
  const heures = Math.floor(minutes / 60);
  if (heures < 48)
    return t("tour.duree.h", {
      h: ltr(String(heures)),
      m: ltr(String(minutes % 60).padStart(2, "0")),
    });
  return t("tour.duree.j", { n: ltr(String(Math.floor(heures / 24))) });
}
