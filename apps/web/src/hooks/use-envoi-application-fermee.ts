/** L'application installée envoie-t-elle ce qui attend une fois fermée ? */
import { useEffect, useState } from "react";

import { envoieApplicationFermee } from "@/capabilities/envoi-application-fermee";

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
