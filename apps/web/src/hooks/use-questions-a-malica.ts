/**
 * Le solde des questions à Malica, partagé par tous les écrans qui en posent une ou le montrent : la barre de
 * saisie de la société, le panneau et le Conseil fiscal du cabinet, la page Abonnement.
 *
 * La base dit qui paie et ce qu'il lui reste (`questions_etat`) ; l'écran ne compte rien, et le serveur
 * vérifie de nouveau avant chaque réponse. Un solde qui n'a pas pu être lu ne ferme donc pas la saisie.
 */
import { useQuery } from "@tanstack/react-query";

import { office } from "@/verticals/malica-office/composition";

/** À relire après chaque réponse (`useConversationMalica`) et après chaque achat. */
export const CLE_DES_QUESTIONS = ["questions-a-malica"] as const;

export function useQuestionsAMalica(tenantId: string | null | undefined) {
  const { data } = useQuery({
    queryKey: [...CLE_DES_QUESTIONS, tenantId],
    queryFn: () => office().conseil.questions(tenantId!),
    enabled: !!tenantId,
  });
  /** `null` : pas encore lu, ou rien à décompter (l'équipe d'ALGORIA). */
  const solde = !data || data.payeur === "plateforme" ? null : data;
  return { solde, epuisees: solde !== null && solde.restantes === 0 };
}
