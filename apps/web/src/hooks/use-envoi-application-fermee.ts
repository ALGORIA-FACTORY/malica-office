/** L'application installée envoie-t-elle ce qui attend une fois fermée ? */
import { useEffect, useState } from "react";

import { envoieApplicationFermee } from "@/capabilities/envoi-application-fermee";
import { useReseau } from "@/hooks/use-reseau";

import type { MessageKey } from "@/i18n";

export function useEnvoiApplicationFermee(): boolean {
  const [seul, setSeul] = useState(false);
  useEffect(() => {
    let monte = true;
    void envoieApplicationFermee().then((sait) => {
      if (monte) setSeul(sait);
    });
    return () => {
      monte = false;
    };
  }, []);
  return seul;
}

/** Où en est ce qui attend : l'envoi se fait, ou il attend le réseau — et ce que l'appareil sait faire. */
export function usePhraseDAttente(): MessageKey {
  const seul = useEnvoiApplicationFermee();
  const { enLigne } = useReseau();
  if (enLigne) return "pme.file.attend.enLigne";
  return seul ? "pme.file.attend.seul" : "pme.file.attend";
}
