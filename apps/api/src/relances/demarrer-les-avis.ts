/** L'horloge des avis du téléphone, lancée par `server.ts` seul. */
import { horsRlsAuthentificationSeule } from "../db.ts";

import { projetDesAvis, tourDesAvis } from "./avis.ts";

/** Une pièce retournée se dit dans la minute, pas à l'heure des courriels. */
const CADENCE_MS = 60 * 1000;

export function demarrerLesAvis(env: Record<string, string | undefined> = process.env) {
  if (!projetDesAvis(env)) {
    console.log(
      "[avis] FIREBASE_PROJET absent ou mal formé : aucun avis ne part vers les téléphones",
    );
    return;
  }
  let enCours = false;
  const tour = async () => {
    if (enCours) return;
    enCours = true;
    try {
      const r = await tourDesAvis({ executer: horsRlsAuthentificationSeule, env });
      if (r.remis || r.echecs || r.appareilsPerdus)
        console.log(
          `[avis] ${r.remis} remis, ${r.echecs} en échec, ${r.appareilsPerdus} téléphone(s) oublié(s)`,
        );
    } catch (e) {
      console.error("[avis] tour interrompu :", e instanceof Error ? e.message : e);
    } finally {
      enCours = false;
    }
  };
  setInterval(() => void tour(), CADENCE_MS).unref();
}
