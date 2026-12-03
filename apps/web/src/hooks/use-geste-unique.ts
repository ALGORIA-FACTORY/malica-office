/**
 * Un geste ne part qu'une fois tant que le premier n'a pas répondu (recette de la tour, G-02,
 * 3 décembre 2026).
 *
 * `useMutation` annonce `isPending` au tour suivant de la boucle d'événements : un double clic, ou
 * Entrée tenue, envoie deux appels avant que le bouton se grise. Le second échoue (la société est
 * déjà archivée) et l'écran disait une erreur après un geste réussi. Ici, un drapeau posé AU
 * MOMENT du clic écarte tout nouvel envoi jusqu'à la fin du premier (succès ou échec).
 *
 * Même contrat que `useMutation` ; seul `mutate` change.
 */
import {
  useMutation,
  type DefaultError,
  type UseMutationOptions,
  type UseMutationResult,
} from "@tanstack/react-query";
import { useCallback, useRef } from "react";

export function useGesteUnique<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TContext = unknown,
>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
): UseMutationResult<TData, TError, TVariables, TContext> {
  const enCours = useRef(false);
  const geste = useMutation<TData, TError, TVariables, TContext>({
    ...options,
    onSettled: (...args) => {
      enCours.current = false;
      return options.onSettled?.(...args);
    },
  });
  const { mutate: envoyer } = geste;
  const mutate = useCallback<typeof envoyer>(
    (variables, appel) => {
      if (enCours.current) return;
      enCours.current = true;
      envoyer(variables, appel);
    },
    [envoyer],
  );
  return { ...geste, mutate };
}
