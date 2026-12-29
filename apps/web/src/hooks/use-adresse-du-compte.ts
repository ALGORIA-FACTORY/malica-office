/** L'adresse du compte, telle que le serveur la dit (`/auth/adresse`) : une seule lecture pour tous les écrans. */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

export const CLE_DE_L_ADRESSE = ["adresse-du-compte"] as const;

/** L'e-mail se touche sur un autre écran : celui qui l'attend se relit de lui-même. */
const RELECTURE_MS = 5_000;

export function useAdresseDuCompte({ attendre = false } = {}) {
  return useQuery({
    queryKey: CLE_DE_L_ADRESSE,
    queryFn: () => office().auth.adresse(),
    retry: false,
    refetchInterval: (q) => (attendre && q.state.data?.attendue ? RELECTURE_MS : false),
    refetchOnWindowFocus: attendre,
  });
}
