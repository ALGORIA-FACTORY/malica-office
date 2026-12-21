/**
 * Le téléphone d'une société déjà inscrite, à changer : ce qui est enregistré, la saisie en
 * cours, ce que la base en dit, et s'il y a lieu d'écrire. Les Réglages de la société et la
 * fenêtre « Identité » du cabinet le partagent ; la porte (`organisation_telephone_poser`)
 * vérifie le rôle, la règle et journalise.
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import type { TelephoneExamine } from "@malica/socle/ports/repositories";

import type { SaisieDuTelephone } from "@/components/malica/champ-du-telephone";
import { saisieEnregistree } from "@/lib/telephone-saisi";
import { office } from "@/verticals/malica-office/composition";

export function useTelephoneDeLaSociete(
  telephone: string | null | undefined,
  telephonePays: string | null | undefined,
  /** Le numéro enregistré est le générique : le champ s'ouvre vide, et tout numéro valable s'écrit. */
  aConfirmer: boolean,
) {
  const indicatifs = useQuery({
    queryKey: ["indicatifs-telephoniques"],
    queryFn: () => office().referential.indicatifsTelephoniques(),
    staleTime: Infinity,
  });
  const depart = useMemo(
    () => saisieEnregistree(aConfirmer ? null : telephone, telephonePays, indicatifs.data ?? []),
    [aConfirmer, telephone, telephonePays, indicatifs.data],
  );
  const [saisi, setSaisi] = useState<SaisieDuTelephone | null>(null);
  const [examen, setExamen] = useState<TelephoneExamine | null>(null);
  const value = saisi ?? depart;
  const onExamen = useCallback((e: TelephoneExamine | null) => setExamen(e), []);
  const tape = /\d/.test(value.saisie);
  return {
    value,
    onChange: setSaisi,
    onExamen,
    /** Un numéro valable, différent de celui qui est enregistré. */
    aEnregistrer: examen?.raison === null && (aConfirmer || examen.e164 !== (telephone ?? null)),
    /** Une saisie que la base refuse (un champ laissé vide n'en est pas une). */
    refuse: tape && examen !== null && examen.raison !== null,
    /** Reprendre ce qui est enregistré, après une écriture réussie. */
    reprendre: () => setSaisi(null),
  };
}
