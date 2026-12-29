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
  /** L'erreur de l'examen de la saisie courante : la limite du jour atteinte, ou une panne. */
  refus: Error | null;
  /** Les vérifications qui restent aujourd'hui, quand il en reste peu ; `null` sinon. */
  restantes: number | null;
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
  const aJour = examinee === saisie.trim();
  const courant = aJour ? examen.data : undefined;
  const restantes = useQuery({
    queryKey: ["cab-verifications-restantes", cabinetId, examinee],
    enabled: actif && examen.data?.complet === true,
    queryFn: () => office().identity.verificationsRestantes(cabinetId),
  });
  return {
    vu: courant?.complet ? courant : null,
    incomplet: courant?.complet === false,
    refus: aJour ? examen.error : null,
    restantes: (aJour ? restantes.data : null) ?? null,
  };
}
