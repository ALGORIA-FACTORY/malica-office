/** Lire la facture qui en remplacerait une autre, et la correction qu'on lui demande. Rien n'est écrit. */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";
import type { CorrectionDeFacture } from "@malica/socle/ports/repositories";

/** Les champs tels qu'ils sont saisis ; vide : ce que la facture disait déjà. */
export interface SaisieDeCorrection {
  offre: string;
  places: string;
  societes: string;
}
export const SANS_CORRECTION: SaisieDeCorrection = { offre: "", places: "", societes: "" };

/** La correction envoyée à la base : les seuls champs touchés ; `null` si aucun ne l'est. */
export function correctionLue(s: SaisieDeCorrection): CorrectionDeFacture | null {
  const c: CorrectionDeFacture = {
    ...(s.offre ? { offre: s.offre } : {}),
    ...(s.places ? { places: Number(s.places) } : {}),
    ...(s.societes ? { societes: Number(s.societes) } : {}),
  };
  return Object.keys(c).length > 0 ? c : null;
}

/** La facture d'aujourd'hui, et celle qui la remplacerait. Prête à émettre si quelque chose change. */
export function useRemplacement(
  d: { factureId: string; erreur: boolean; correction: SaisieDeCorrection } | null,
) {
  const lire = (correction: CorrectionDeFacture | null) => ({
    queryKey: ["tour-remplacement", d?.factureId, d?.erreur, correction],
    queryFn: () => office().tour.remplacementLire(d!.factureId, d!.erreur, correction),
    enabled: d !== null,
    retry: false,
  });
  const actuelle = useQuery(lire(null));
  const neuve = useQuery(lire(d ? correctionLue(d.correction) : null));
  return {
    actuelle: actuelle.data,
    neuve: neuve.data,
    erreur: neuve.error,
    pret: neuve.data?.change === true,
  };
}
