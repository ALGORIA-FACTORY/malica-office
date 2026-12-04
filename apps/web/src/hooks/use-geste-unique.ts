/**
 * Un geste qui engage ne part qu'une fois tant que le premier n'a pas répondu (recettes du 3 et du
 * 4 décembre 2026 : B-02, B-08, E-01, N-02, G-02, F-11).
 *
 * `useMutation` annonce `isPending` au rendu suivant : un double clic, ou Entrée tenue, envoie deux
 * appels avant que le bouton se grise. Le second échoue (demande déjà ouverte, note déjà soldée,
 * société déjà archivée) et l'écran disait une erreur après un geste réussi. Ici :
 *   - un verrou posé AU MOMENT du clic écarte tout nouvel envoi jusqu'à la réponse ;
 *   - `isPending` est vrai dès ce clic : `disabled={geste.isPending}` grise le bouton tout de suite ;
 *   - le verrou se lève à la réponse, succès ou refus (`onSettled`) : après un refus, la personne
 *     corrige et recommence ; après un succès, l'écran passe à la suite (`onSuccess` s'exécute
 *     avant la levée).
 * La base reste la garde qui fait foi ; ceci évite la seconde requête et le message contradictoire.
 *
 * Même contrat que `useMutation` ; seuls `mutate` et `isPending` changent.
 */
import {
  useMutation,
  type DefaultError,
  type UseMutationOptions,
  type UseMutationResult,
} from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

export function useGesteUnique<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TContext = unknown,
>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
): UseMutationResult<TData, TError, TVariables, TContext> {
  const verrou = useRef(false);
  const [parti, setParti] = useState(false);
  const geste = useMutation<TData, TError, TVariables, TContext>({
    ...options,
    onSettled: (...args) => {
      verrou.current = false;
      setParti(false);
      return options.onSettled?.(...args);
    },
  });
  const { mutate: envoyer } = geste;
  const mutate = useCallback<typeof envoyer>(
    (...args) => {
      if (verrou.current) return;
      verrou.current = true;
      setParti(true);
      envoyer(...args);
    },
    [envoyer],
  );
  return {
    ...geste,
    mutate,
    isPending: geste.isPending || parti,
  } as UseMutationResult<TData, TError, TVariables, TContext>;
}
