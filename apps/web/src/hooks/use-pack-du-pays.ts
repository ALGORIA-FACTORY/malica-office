/**
 * Le pack des règles du pays, vu des écrans de la société.
 *
 * La coque de l'espace le lit et donne son identifiant (`packId`) à ses écrans : `null` y dit aussi
 * bien « pas encore lu » que « pas pu être lu ». `usePackDuPays` regarde la MÊME requête pour
 * distinguer les deux et la relancer. Il ne la lance jamais de lui-même (`enabled: false`) : aucun
 * appel de plus, et `refetch` relit pour la coque comme pour tous ses écrans.
 *
 * Un pays sans aucune règle en vigueur répond `null`, sans erreur : pour un écran qui calcule, c'est
 * une fin, pas une attente. La lecture s'y donne donc en refus, dit comme les autres.
 */
import { useQuery } from "@tanstack/react-query";

import { usePme } from "@/components/malica/pme-context";
import { ErreurApi } from "@/lib/transport/erreurs";
import { office } from "@/verticals/malica-office/composition";
import type { JurisdictionPack } from "@malica/socle/ports/repositories";

const lecture = (jurisdiction: string | undefined) => ({
  queryKey: ["ref-pack", jurisdiction],
  queryFn: () => office().referential.activePack(jurisdiction!),
});

/** Les règles du pays, ou le refus qui dit qu'il n'y en a aucune. */
function enVigueur(pack: JurisdictionPack | null): JurisdictionPack {
  if (pack === null) throw new ErreurApi("refus.pays.sans_regles", 404);
  return pack;
}

/** La coque lance la lecture, une fois la société connue. */
export function useLirePackDuPays(jurisdiction: string | undefined) {
  return useQuery({ ...lecture(jurisdiction), enabled: !!jurisdiction });
}

/** La lecture du pack : `data`, `isError`, `isFetching`, `error` et `refetch`, prête pour `LectureEnEchec`. */
export function usePackDuPays() {
  const { jurisdiction } = usePme();
  return useQuery({ ...lecture(jurisdiction), enabled: false, select: enVigueur });
}
