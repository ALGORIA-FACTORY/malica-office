/**
 * `?societe=` dans l'espace de la société : l'avis d'un téléphone nomme la société de sa pièce
 * quand la personne en a plusieurs (`notif.chemin_de_l_avis`). Elle s'ouvre, puis le paramètre
 * quitte l'adresse : gardé, il ramènerait à elle après un changement de société.
 *
 * Seule une société de la personne s'ouvre ; une autre est ignorée.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

export function useSocieteDeLAdresse(
  /** Les sociétés de la personne, `null` tant qu'elles ne sont pas lues. */
  siennes: readonly string[] | null,
  ouvrir: (id: string) => void,
): void {
  const demandee = useRouterState({
    select: (s) => {
      const societe = (s.location.search as { societe?: unknown }).societe;
      return typeof societe === "string" ? societe : null;
    },
  });
  const navigate = useNavigate();
  const dernierOuvrir = useRef(ouvrir);
  useEffect(() => {
    dernierOuvrir.current = ouvrir;
  });
  const connue = demandee !== null && siennes !== null && siennes.includes(demandee);
  const lues = siennes !== null;
  useEffect(() => {
    if (demandee === null || !lues) return;
    if (connue) dernierOuvrir.current(demandee);
    void navigate({
      to: ".",
      search: ({ societe: _ouverte, ...reste }) => reste,
      replace: true,
    });
  }, [demandee, connue, lues, navigate]);
}
