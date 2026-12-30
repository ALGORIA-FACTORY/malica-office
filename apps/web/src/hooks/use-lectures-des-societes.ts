/**
 * Les lectures restantes de chaque société — la plus basse, nommée, sous « Toutes les sociétés »
 * (maquette approuvée le 13 novembre 2026). Chaque société a sa licence : on ne les additionne pas.
 * Même lecture que `useForfait` : celle de la société ouverte est déjà là.
 */
import { useQueries } from "@tanstack/react-query";

import { usePme } from "@/components/malica/pme-context";
import { requeteDuForfait } from "@/hooks/use-forfait";
import { laPlusBasse } from "@/lib/toutes-les-societes";

export function useLaPlusBasseDesLectures(actif: boolean) {
  const pme = usePme();
  const forfaits = useQueries({
    queries: pme.dossiers.map((d) => ({ ...requeteDuForfait(d.id), enabled: actif })),
  });
  // Désactivée, une requête garde ses données en cache : hors « Toutes », on ne les lit pas.
  if (!actif) return null;
  return laPlusBasse(
    pme.dossiers.map((d, i) => ({
      id: d.id,
      name: d.name,
      restantes: forfaits[i]?.data?.lectures_restantes ?? null,
      droit: forfaits[i]?.data?.lectures_droit ?? null,
    })),
  );
}
