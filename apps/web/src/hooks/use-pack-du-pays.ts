/**
 * Le pack des règles du pays, vu des écrans de la société.
 *
 * La coque de l'espace le lit et donne son identifiant (`packId`) à ses écrans : `null` y dit aussi
 * bien « pas encore lu » que « pas pu être lu ». Ce crochet regarde la MÊME requête (même clé) pour
 * distinguer les deux et la relancer. Il ne la lance jamais de lui-même (`enabled: false`) : aucun
 * appel de plus, et `refetch` relit pour la coque comme pour tous ses écrans.
 */
import { useQuery } from "@tanstack/react-query";

import { usePme } from "@/components/malica/pme-context";
import { office } from "@/verticals/malica-office/composition";

/** La lecture du pack : `data`, `isError`, `isFetching`, `error` et `refetch`, prête pour `LectureEnEchec`. */
export function usePackDuPays() {
  const { jurisdiction } = usePme();
  return useQuery({
    queryKey: ["ref-pack", jurisdiction],
    queryFn: () => office().referential.activePack(jurisdiction),
    enabled: false,
  });
}
