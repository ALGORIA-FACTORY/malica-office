/**
 * L'en-tête commun des réglages, comme la maquette « Réglages » : le titre et le geste de
 * l'onglet sur une ligne, puis les onglets en pastilles (Mon profil, Calendrier, Plan comptable,
 * Lecteurs, Intégrations et API, Comptabilité et équipe). Les onglets suivent les droits de la
 * personne : un assistant ne voit que Mon profil.
 */
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n } from "@/i18n";
import { sectionsOuvertes } from "@/lib/navigation-du-cabinet";

export function EnteteDesReglages({ gestes }: { gestes?: ReactNode }) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const acces = useMonAcces(org.id);
  const section = sectionsOuvertes(acces.data?.droits ?? []).find((s) => s.key === "reglages");
  const pages = section?.pages ?? [];
  return (
    <>
      <header className="cb-livre-entete">
        <h1 className="cb-titre">{t(pages.length > 1 ? "cab.nav.settings" : "cab.nav.profil")}</h1>
        {gestes ? <div className="cb-livre-gestes">{gestes}</div> : null}
      </header>
      {pages.length > 1 ? (
        <nav aria-label={t("cab.nav.settings")} className="cb-livres-onglets">
          {pages.map((p) => (
            <Link
              key={p.to}
              to={p.to}
              activeOptions={{ exact: true }}
              activeProps={{ "aria-current": "page" }}
              className="cb-puce cb-onglet-livre"
            >
              {t(p.label)}
            </Link>
          ))}
        </nav>
      ) : null}
    </>
  );
}
