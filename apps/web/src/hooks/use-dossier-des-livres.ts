/**
 * Les livres d'un client : leurs onglets, dans l'ordre de la maquette, et le dossier qu'ils
 * ouvrent (le dossier courant du cabinet, choisi dans l'en-tête des livres).
 */
import { useQuery } from "@tanstack/react-query";

import { useCabinet } from "@/components/malica/cabinet-context";
import { useDossierCourant } from "@/components/malica/dossier-courant";
import type { MessageKey } from "@/i18n";
import { dossiersAOuvrir } from "@/lib/portefeuille-actif";
import { office } from "@/verticals/malica-office/composition";

/** Les onglets des livres, dans l'ordre de la maquette. */
export const ONGLETS_DES_LIVRES: ReadonlyArray<{ to: string; label: MessageKey }> = [
  { to: "/cabinet/journal", label: "cab.nav.journal" },
  { to: "/cabinet/immobilisations", label: "cab.nav.immo" },
  { to: "/cabinet/stocks", label: "cab.nav.stocks" },
  { to: "/cabinet/rapprochement", label: "cab.nav.banque" },
  { to: "/cabinet/tiers", label: "cab.nav.tiers" },
  { to: "/cabinet/pv", label: "cab.nav.pv" },
  { to: "/cabinet/cours", label: "cab.nav.cours" },
];

/**
 * Les dossiers que les livres peuvent ouvrir et celui qui est ouvert : le dossier courant s'il en
 * fait partie, sinon le premier. `null` tant que la liste n'est pas lue, ou sans aucun dossier :
 * `lecture` les distingue, et dit la panne.
 */
export function useDossierDesLivres() {
  const { org } = useCabinet();
  const courant = useDossierCourant();
  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const liste = dossiersAOuvrir(clients.data ?? []);
  const ouvert = liste.find((c) => c.tenantId === courant?.id) ?? liste[0] ?? null;
  return {
    clients: liste,
    chargement: clients.isPending,
    lecture: clients,
    dossier: ouvert ? { id: ouvert.tenantId, nom: ouvert.name } : null,
  };
}
