/**
 * Les lots laissés en route de cette personne, dans cette société (`lib/lots-en-cours.ts`).
 */
import { useRouteContext } from "@tanstack/react-router";
import { useMemo } from "react";

import {
  cleDesLots,
  lireLesLots,
  lotRetenu,
  oublierDesLots,
  retenirLeLot,
  type LotEnCours,
} from "@/lib/lots-en-cours";

export function useLotsEnCours(tenantId: string) {
  const { user } = useRouteContext({ from: "/_authenticated" });
  const cle = cleDesLots(user.id, tenantId);
  return useMemo(
    () => ({
      lire: () => lireLesLots(cle),
      retenir: (lot: LotEnCours) => retenirLeLot(cle, lot),
      oublier: (ids: readonly string[]) => oublierDesLots(cle, ids),
      retenu: (ids: readonly string[]) => lotRetenu(cle, ids),
    }),
    [cle],
  );
}
