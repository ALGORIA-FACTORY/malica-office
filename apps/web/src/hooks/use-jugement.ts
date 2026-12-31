/**
 * Dire qu'une réponse de Malica est juste ou fausse. Le verdict n'est tenu pour donné qu'une fois
 * enregistré ; en échec, les deux pouces se redonnent.
 */
import { useMutation } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

export type Verdict = "juste" | "faux";

export function useJugement(tenantId: string, messageId: string) {
  const { mutate, isPending, isSuccess, variables, error } = useMutation({
    mutationFn: (verdict: Verdict) =>
      office().conversations.juger({ tenantId, messageId, verdict, attendu: null }),
  });
  return { donne: isSuccess ? variables : null, juger: mutate, enCours: isPending, erreur: error };
}
