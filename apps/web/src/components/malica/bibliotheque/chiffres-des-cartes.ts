/**
 * Les chiffres des cartes de la bibliothèque (`cartes-des-clients.tsx`) : les douze mois, l'état
 * d'une carte déduit des comptes de la base, le filtre et la lecture du sommaire de chaque client.
 */
import { useQueries } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";
import { A_TRAITER } from "@malica/socle/statut-d-envoi";
import type { ClientSummary } from "@malica/socle/ports/repositories";

/** Les douze mois qui finissent par le mois courant, « AAAA-MM ». */
export function douzeMois(aujourdhui: Date): string[] {
  const a = aujourdhui.getUTCFullYear();
  const m = aujourdhui.getUTCMonth();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 11 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export type EtatDeLaCarte = "aCompleter" | "aValider" | "trou" | "aJour" | "archive";

export interface ChiffresDeLaCarte {
  total: number;
  parMois: number[];
  aValider: number;
  aCompleter: number;
  validees: number;
  etat: EtatDeLaCarte;
  /** Les mois vides qui finissent la série, quand le client avait déjà transmis avant. */
  trou: number;
}

/** Les chiffres d'une carte, depuis le résumé du client et son sommaire par mois. */
export function chiffresDeLaCarte(
  client: ClientSummary,
  sommaire: ReadonlyArray<{ mois: string; n: number }>,
  mois: readonly string[],
): ChiffresDeLaCarte {
  const parMois = mois.map((m) =>
    sommaire.filter((s) => s.mois === m).reduce((n, s) => n + s.n, 0),
  );
  const total = sommaire.reduce((n, s) => n + s.n, 0);
  const p: Partial<ClientSummary["parStatut"]> = client.parStatut ?? {};
  const aValider = [...A_TRAITER].reduce((n, s) => n + (p[s] ?? 0), 0);
  const aCompleter = p.retournee ?? 0;
  const validees = (p.validee ?? 0) + (p.forcee ?? 0) + (p.classee ?? 0);
  const premier = parMois.findIndex((n) => n > 0);
  let trou = 0;
  if (premier >= 0) for (let i = parMois.length - 1; i > premier && parMois[i] === 0; i--) trou++;
  const etat: EtatDeLaCarte = client.archive
    ? "archive"
    : aCompleter > 0
      ? "aCompleter"
      : aValider > 0
        ? "aValider"
        : trou > 1
          ? "trou"
          : "aJour";
  return { total, parMois, aValider, aCompleter, validees, etat, trou };
}

export type FiltreDesCartes = "tous" | "aTraiter" | "aJour" | "archives";

export function garde(filtre: FiltreDesCartes, etat: EtatDeLaCarte): boolean {
  if (filtre === "tous") return true;
  if (filtre === "aTraiter") return etat === "aCompleter" || etat === "aValider" || etat === "trou";
  if (filtre === "aJour") return etat === "aJour";
  return etat === "archive";
}

/** Le sommaire de chaque client : une lecture par client, partagée avec sa bibliothèque. */
export function useSommaires(cabinetId: string, clients: readonly ClientSummary[]) {
  return useQueries({
    queries: clients.map((c) => ({
      queryKey: ["cab-bibliotheque-sommaire", cabinetId, c.tenantId],
      queryFn: () => office().supervision.moisDuDossier(cabinetId, c.tenantId),
      staleTime: 60_000,
    })),
  });
}
