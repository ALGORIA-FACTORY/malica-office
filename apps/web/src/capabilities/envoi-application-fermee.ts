/**
 * L'envoi de la file quand l'application est fermée — la part de la page.
 *
 * Android réveille l'application au retour du réseau et fait partir ce qui
 * attend (`EnvoiDesPieces.java`), sans page ouverte. Deux choses ne se font
 * jamais à deux : avancer la file, et tourner le jeton de la session. La page
 * et l'appareil se passent donc la main, par un verrou tenu côté natif.
 *
 * Une page plus récente que l'application installée (mise à jour en vol) ne
 * trouve pas le greffon : la file part alors à l'ouverture, comme avant.
 */
import { baseApi } from "@/lib/transport/base";

import { estNatif, versionClient } from "./coque";

type Verrou = "file" | "session";

interface GreffonDEnvoi {
  /** Se règle quand la page tient le verrou : l'appareil finit d'abord la requête en cours. */
  prendre(options: { verrou: Verrou }): Promise<void>;
  rendre(options: { verrou: Verrou }): Promise<void>;
  /** Fait partir la file dès que le réseau est là, même application fermée. */
  programmer(options: { base: string; client: string }): Promise<void>;
}

let natif: Promise<{ greffon: GreffonDEnvoi } | null> | null = null;

/** Enveloppé : un greffon de Capacitor répond à `then`, il ne se rend pas par une promesse. */
function greffon(): Promise<{ greffon: GreffonDEnvoi } | null> {
  natif ??= estNatif()
    ? import("@capacitor/core").then(({ Capacitor, registerPlugin }) =>
        Capacitor.isPluginAvailable("EnvoiDesPieces")
          ? { greffon: registerPlugin<GreffonDEnvoi>("EnvoiDesPieces") }
          : null,
      )
    : Promise.resolve(null);
  return natif;
}

/** L'application installée sait-elle envoyer une fois fermée ? */
export async function envoieApplicationFermee(): Promise<boolean> {
  return (await greffon()) !== null;
}

/**
 * Un geste sous un verrou. Des gestes de la page qui se recouvrent le partagent :
 * il se prend au premier et se rend au dernier.
 */
function sousVerrou(verrou: Verrou) {
  let porteurs = 0;
  let prise: Promise<void> | null = null;
  return async <T>(geste: () => Promise<T>): Promise<T> => {
    const pont = await greffon();
    if (!pont) return geste();
    porteurs += 1;
    prise ??= pont.greffon.prendre({ verrou });
    try {
      await prise;
      return await geste();
    } finally {
      porteurs -= 1;
      if (porteurs === 0) {
        prise = null;
        await pont.greffon.rendre({ verrou });
      }
    }
  };
}

export const seulSurLaFile = sousVerrou("file");
export const seulSurLaSession = sousVerrou("session");

/** Un élément attend : l'appareil s'en chargera si la page n'a pas le temps de le faire. */
export function programmerLEnvoi(): void {
  void greffon().then((pont) =>
    pont?.greffon.programmer({ base: baseApi(), client: versionClient() }),
  );
}
