/**
 * Un matricule examiné en base dès la frappe (3.8), un instant après la dernière touche :
 * complet au format du pack, sa lettre de contrôle, une société déjà dans Malica. Rien n'est
 * créé. Rend `null` tant que l'examen ne porte pas sur la saisie courante ou qu'elle est
 * incomplète. Partagé par « Ajouter un client » et l'identité de la comptabilité.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { office } from "@/verticals/malica-office/composition";
import type { MatriculeExamine } from "@malica/socle/ports/repositories";

const DELAI_D_EXAMEN_MS = 300;

export function useMatriculeExamine(
  cabinetId: string,
  saisie: string,
  actif = true,
): {
  /** L'examen de la saisie telle qu'elle est, complète ; `null` sinon. */
  vu: Extract<MatriculeExamine, { complet: true }> | null;
  /** L'examen a porté sur la saisie courante et la dit incomplète. */
  incomplet: boolean;
} {
  const [examinee, setExaminee] = useState("");
  useEffect(() => {
    const minuterie = setTimeout(() => setExaminee(saisie.trim()), DELAI_D_EXAMEN_MS);
    return () => clearTimeout(minuterie);
  }, [saisie]);
  const examen = useQuery({
    queryKey: ["matricule-examine", cabinetId, examinee],
    enabled: actif && examinee !== "",
    queryFn: () => office().identity.examinerMatricule(cabinetId, examinee),
  });
  const courant = examinee === saisie.trim() ? examen.data : undefined;
  return {
    vu: courant?.complet ? courant : null,
    incomplet: courant?.complet === false,
  };
}
