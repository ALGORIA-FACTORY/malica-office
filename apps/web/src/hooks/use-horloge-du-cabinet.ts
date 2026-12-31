/**
 * Le jour et l'heure d'un instant, à la comptabilité : au fuseau qu'elle a arrêté
 * (`cabinet_fuseau_lire`), celui du journal du jour. Tant qu'il n'est pas lu, celui du poste.
 *
 * Le jour et l'heure se lisent au MÊME fuseau : un avis de 0 h 30 se range au jour qui commence.
 */
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useI18n } from "@/i18n";
import { jourLocal } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

/** Le fuseau du cabinet, lu une fois pour tous les écrans qui datent. */
export function useFuseauDuCabinet(cabinetId: string) {
  return useQuery({
    queryKey: ["cab-fuseau", cabinetId],
    queryFn: () => office().parametrage.fuseauDuCabinet(cabinetId),
    staleTime: 10 * 60 * 1000,
  });
}

export function useHorlogeDuCabinet(cabinetId: string) {
  const { locale } = useI18n();
  const fuseau = useFuseauDuCabinet(cabinetId).data?.fuseau ?? undefined;
  return useMemo(() => {
    const parties = fuseau
      ? new Intl.DateTimeFormat("en", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          timeZone: fuseau,
        })
      : null;
    const heures = new Intl.DateTimeFormat(langueDesNombres(locale), {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: fuseau,
    });
    return {
      /** Le jour (`AAAA-MM-JJ`) d'un instant. */
      jour: (instant: Date): string => {
        if (!parties) return jourLocal(instant);
        const p = Object.fromEntries(parties.formatToParts(instant).map((x) => [x.type, x.value]));
        return `${p["year"]}-${p["month"]}-${p["day"]}`;
      },
      /** L'heure d'un instant, dans la langue de la personne. */
      heure: (instant: Date): string => heures.format(instant),
    };
  }, [fuseau, locale]);
}
