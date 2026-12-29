/** L'application installée envoie-t-elle ce qui attend une fois fermée ? */
import { useEffect, useState } from "react";

import { envoieApplicationFermee } from "@/capabilities/envoi-application-fermee";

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

/** Comment ce qui attend partira, selon ce que l'appareil sait faire. */
export function usePhraseDAttente(): MessageKey {
  return useEnvoiApplicationFermee() ? "pme.file.attend.seul" : "pme.file.attend";
}
