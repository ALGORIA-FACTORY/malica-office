/**
 * L'en-tête commun des livres d'un client, comme la maquette « Livres » : le titre, la puce du
 * dossier, les deux gestes de l'onglet, puis les onglets en pastilles (Journal du jour,
 * Immobilisations, Stocks, Banque, PV, Cours).
 *
 * Le dossier choisi ici est le dossier courant du cabinet : chaque livre le lit avec
 * `useDossierDesLivres`, et le même choix suit d'un onglet à l'autre.
 */
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { ChoixDuDossier } from "@/components/malica/page-de-livre";
import { ONGLETS_DES_LIVRES, useDossierDesLivres } from "@/hooks/use-dossier-des-livres";
import { useI18n } from "@/i18n";

export function EnteteDesLivres({
  gestes,
  comptes,
  actif,
}: {
  /** Les gestes de l'onglet, le secondaire d'abord, le principal ensuite. */
  gestes?: ReactNode;
  /** Un nombre à montrer à côté d'un onglet (ce qui attend), par adresse. */
  comptes?: Partial<Record<string, number>>;
  /** L'onglet dont l'écran dépend, quand il n'est pas lui-même un onglet. */
  actif?: string;
}) {
  const { t } = useI18n();
  const { clients, dossier } = useDossierDesLivres();
  return (
    <>
      <header className="cb-livre-entete">
        <div className="cb-livre-titre">
          <h1 className="cb-titre">{t("cab.nav.livres")}</h1>
          <ChoixDuDossier
            clients={clients.map((c) => ({ id: c.tenantId, nom: c.name }))}
            courant={dossier?.id ?? null}
            onChoisir={(id) => {
              const c = clients.find((x) => x.tenantId === id);
              if (c) ecrireDossierCourant({ id: c.tenantId, name: c.name });
            }}
          />
        </div>
        {gestes ? <div className="cb-livre-gestes">{gestes}</div> : null}
      </header>
      <nav aria-label={t("cab.nav.livres")} className="cb-livres-onglets">
        {ONGLETS_DES_LIVRES.map((o) => {
          const n = comptes?.[o.to] ?? 0;
          return (
            <Link
              key={o.to}
              to={o.to}
              className="cb-puce cb-onglet-livre"
              activeProps={{ "aria-current": "page" }}
              {...(o.to === actif ? { "aria-current": "page" as const } : {})}
            >
              {t(o.label)}
              {n > 0 ? <span className="cb-compte num">{n}</span> : null}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
