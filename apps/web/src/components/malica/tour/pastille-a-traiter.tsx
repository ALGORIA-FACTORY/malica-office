/**
 * La pastille du menu « À traiter » : le nombre de lignes qui attendent une personne.
 * Rien tant que le compteur n'est pas lu, rien à zéro : jamais un chiffre inventé.
 */
import { useI18n } from "@/i18n";

import { useCompteurATraiter } from "./compteur-a-traiter";

export function PastilleATraiter() {
  const { t } = useI18n();
  const n = useCompteurATraiter();
  if (n === null || n <= 0) return null;
  return (
    <span
      data-compteur-a-traiter
      role="img"
      className="min-w-[1.5rem] border border-border bg-background px-1.5 text-center font-mono text-[11px] text-foreground"
      aria-label={t("tour.atraiter.compteur", { count: n })}
    >
      {n}
    </span>
  );
}
