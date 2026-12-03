/**
 * Un geste qui engage part une seule fois, même sur un double clic (recette B-02 du
 * 3 décembre 2026).
 *
 * `disabled={m.isPending}` ne suffit pas : deux clics arrivent avant que l'écran ne se
 * redessine, et chacun lance sa requête. Le verrou est tenu ici, hors du rendu, jusqu'à la
 * réponse. La base reste la garde qui fait foi (une demande par licence, 20261231600200) ;
 * ceci évite la seconde requête et le message contradictoire qu'elle ferait afficher.
 */
import type { UseMutationResult } from "@tanstack/react-query";
import { useCallback, useRef } from "react";

export function useUnSeulEnvoi<D, E, V, C>(m: UseMutationResult<D, E, V, C>) {
  const enVol = useRef(false);
  const { mutate } = m;
  return useCallback(
    (variables: V) => {
      if (enVol.current) return;
      enVol.current = true;
      mutate(variables, {
        onSettled: () => {
          enVol.current = false;
        },
      });
    },
    [mutate],
  );
}
