import { useQuery } from "@tanstack/react-query";

import type { LectureSuivie } from "@/components/malica/lecture-en-echec";
import { usePme } from "@/components/malica/pme-context";
import { useI18n } from "@/i18n";
import { echeancesParJour } from "@/lib/echeances-par-jour";
import { jourLocal } from "@/lib/lisible";
import { societesMontrees } from "@/lib/mes-societes";
import { office } from "@/verticals/malica-office/composition";

/** Combien de cartes une rangée montre : au-delà, « Tout voir ». */
export const RANGEE = 8;

/**
 * Les échéances des sociétés que montre l'en-tête (`societesMontrees`) : celles de la société
 * ouverte sur son accueil, celles de toutes sous « Toutes les sociétés » (3 novembre 2026, puis
 * 6 décembre 2026) — la même liste, sous la même clé de cache, que l'écran des échéances. Le calendrier se dérive
 * d'abord (idempotent), puis se lit — sinon un compte dont personne n'a encore ouvert ses
 * échéances n'en verrait aucune ici (revue de #80).
 */
export function useEcheancesDeLAccueil() {
  const { t, locale } = useI18n();
  const pme = usePme();
  const societes = societesMontrees(pme);
  const derivation = useQuery({
    queryKey: ["echeances-derivation", ...societes],
    queryFn: () => office().collab.deriverEcheances(societes),
    staleTime: 60_000,
  });
  const echeances = useQuery({
    queryKey: ["echeances", ...societes, locale],
    queryFn: () => office().collab.echeances(societes, locale),
    enabled: derivation.isFetched,
  });
  const ajd = jourLocal(new Date());
  // Une ligne par jour : le jour et le nombre, pas la composition (22 novembre 2026).
  const prochaines = echeancesParJour(echeances.data ?? [], ajd, RANGEE);
  /*
   * Compté en JOURS, comme l'écran des échéances (« 1 échéance dépassée ») : le 20 novembre
   * et ses quatre déclarations sont une échéance, pas quatre. Tant que les échéances ne sont
   * pas lues (ou si leur lecture échoue), le retard est inconnu.
   */
  const enRetard = echeances.isSuccess
    ? echeancesParJour(
        // Le retard se constate en base, à la dérivation : l'écran le lit.
        echeances.data.filter((e) => e.status === "en_retard"),
        ajd,
        Number.POSITIVE_INFINITY,
      ).length
    : null;
  const quand = (jours: number) =>
    jours < 0
      ? t("pme.home.ech.retard")
      : jours === 0
        ? t("pme.home.ech.aujourdhui")
        : t("pme.home.ech.dans", { count: jours });
  // L'indicateur du poste : la prochaine échéance à venir, quand rien n'est en retard.
  const prochaine = prochaines.find((e) => e.jours >= 0) ?? null;
  const lectures: readonly LectureSuivie[] = [derivation, echeances];
  return { plusieurs: societes.length > 1, prochaines, prochaine, enRetard, quand, lectures };
}
