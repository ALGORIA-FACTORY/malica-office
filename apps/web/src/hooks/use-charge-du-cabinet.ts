/**
 * La charge du cabinet, lue une fois pour Équipe et Indicateurs : les mandats actifs, les
 * membres, les affectations, la capacité réglée et les comptes par mandat (`collab.stats`).
 *
 * Rien n'est décidé ici : des comptes, des moyennes de comptes et la capacité telle que le
 * cabinet l'a réglée. Les états (« À capacité », « À suivre ») viennent de `lib/pilotage`.
 */
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { office } from "@/verticals/malica-office/composition";
import type { CabinetMember, ClientStats, ClientSummary } from "@malica/socle/ports/repositories";

export interface ChargeDUnMembre {
  membre: CabinetMember;
  mandats: ClientSummary[];
  attente: number;
  traitees: number;
  delai: number | null;
  retour: number | null;
}

export function useChargeDuCabinet(cabinetId: string) {
  const clients = useQuery({
    queryKey: ["cab-clients", cabinetId],
    queryFn: () => office().supervision.listClients(cabinetId),
  });
  const membres = useQuery({
    queryKey: ["cab-members", cabinetId],
    queryFn: () => office().collab.members(cabinetId),
  });
  const affectations = useQuery({
    queryKey: ["cab-assignments", cabinetId],
    queryFn: () => office().collab.assignments(cabinetId),
  });
  const reglages = useQuery({
    queryKey: ["cab-reglages", cabinetId],
    queryFn: () => office().parametrage.reglagesCabinet(cabinetId),
  });
  const clientsActifs = useMemo(
    () => (clients.data ?? []).filter((c) => c.engagementStatus === "actif"),
    [clients.data],
  );
  const clientIds = useMemo(() => clientsActifs.map((c) => c.tenantId), [clientsActifs]);
  const stats = useQuery({
    queryKey: ["cab-stats", cabinetId, clientIds],
    queryFn: () => office().collab.stats(clientIds),
    enabled: clientIds.length > 0,
  });

  const statsDe = useMemo(
    () => new Map((stats.data ?? []).map((s) => [s.tenantId, s])),
    [stats.data],
  );
  /* ---- l'affectation active de chaque mandat */
  const collabDe = useMemo(() => {
    const carte = new Map<string, string>();
    for (const a of (affectations.data ?? []).filter(
      (x) => x.active && clientIds.includes(x.clientTenantId),
    )) {
      if (!carte.has(a.clientTenantId)) carte.set(a.clientTenantId, a.collaboratorId);
    }
    return carte;
  }, [affectations.data, clientIds]);

  const parMembre: ChargeDUnMembre[] = useMemo(
    () =>
      (membres.data ?? []).map((m) => {
        const mandats = clientsActifs.filter((c) => collabDe.get(c.tenantId) === m.userId);
        const s = mandats
          .map((c) => statsDe.get(c.tenantId))
          .filter((x): x is ClientStats => Boolean(x));
        const pieces = s.reduce((n, x) => n + x.pieces, 0);
        const retournees = s.reduce((n, x) => n + x.retournees, 0);
        const heures = s.filter((x) => x.heuresMoyennes > 0);
        return {
          membre: m,
          mandats,
          attente: mandats.reduce((n, c) => n + c.aTraiter, 0),
          traitees: s.reduce((n, x) => n + x.supervisees, 0),
          delai: heures.length
            ? heures.reduce((n, x) => n + x.heuresMoyennes, 0) / heures.length
            : null,
          retour: pieces > 0 ? retournees / pieces : null,
        };
      }),
    [membres.data, clientsActifs, collabDe, statsDe],
  );
  const sansCollab = clientsActifs.filter((c) => !collabDe.has(c.tenantId));
  // Le responsable supervise tous les clients, il n'en porte aucun : il n'entre pas dans l'écart.
  const charges = parMembre.filter((c) => c.membre.role !== "expert").map((c) => c.mandats.length);
  const ecart = charges.length ? Math.max(...charges) - Math.min(...charges) : 0;
  const totalPieces = (stats.data ?? []).reduce((n, s) => n + s.pieces, 0);
  const totalRetours = (stats.data ?? []).reduce((n, s) => n + s.retournees, 0);

  return {
    clients,
    membres,
    affectations,
    reglages,
    stats,
    clientsActifs,
    statsDe,
    collabDe,
    parMembre,
    sansCollab,
    ecart,
    tauxCabinet: totalPieces > 0 ? totalRetours / totalPieces : null,
    capacite: reglages.data?.capaciteDossiers ?? null,
    statsDisponibles: clientIds.length === 0 || stats.isSuccess,
    panne: clients.error ?? membres.error ?? affectations.error ?? reglages.error,
    enCours: clients.isPending || membres.isPending || affectations.isPending || reglages.isPending,
  };
}
