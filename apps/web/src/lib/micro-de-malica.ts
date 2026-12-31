/**
 * L'interrupteur « Micro de Malica » de la tour, lu par la discussion.
 *
 * Livré éteint (décision du dirigeant, 31 décembre 2026) : tant que la base n'a pas répondu « oui »,
 * le micro ne s'affiche pas — ni pendant la lecture, ni si elle échoue. Le clavier suffit alors, et
 * l'absence du micro n'est pas une panne à dire.
 */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

/** La clé de la lecture : la tour l'invalide quand elle règle l'interrupteur. */
export const CLE_DU_MICRO_DE_MALICA = ["fonction-ouverte", "micro_malica"] as const;

export function useMicroDeMalica(): boolean {
  const lecture = useQuery({
    queryKey: CLE_DU_MICRO_DE_MALICA,
    queryFn: () => office().conversations.microOuvert(),
  });
  return lecture.data === true;
}
