/**
 * Le démarrage des relances, lancé par `server.ts` seul : les épreuves
 * appellent `tourDeRelances` directement, sans horloge ni base réelle.
 */
import { horsRlsAuthentificationSeule } from "../db.ts";
import { tracerUnTravail } from "../observabilite/journal.ts";

import { tourDesPropositions } from "./propositions.ts";
import { tourDeRelances } from "./travailleur.ts";

/** Toutes les heures, et une première fois une minute après le démarrage. */
const CADENCE_MS = 60 * 60 * 1000;
const PREMIER_TOUR_MS = 60 * 1000;

/** Ce que rend un tour : ce que la base a décidé, ce qui est parti, ce qui a échoué. */
interface BilanDuTourDeRelances {
  decision: Record<string, unknown>;
  remis: number;
  echecs: number;
  sansCle: boolean;
}

/**
 * Le jugement d'un tour (audit des silences S17, S18 ; R8). Un tour n'est « ok » que s'il a pu tout
 * faire : sans clé du transporteur rien n'est parti, un échec d'envoi laisse un courriel en attente, et
 * une erreur de l'ordonnanceur de la base (`erreurs`, comptées par `notif.relancer_les_impayes`) est une
 * relance qui n'a pas pu se décider. Aucun des trois ne se tait.
 */
export function jugerLeTourDeRelances(bilan: BilanDuTourDeRelances): {
  issue: "ok" | "erreur";
  resultat: string;
} {
  const erreurs = Number(bilan.decision["erreurs"] ?? 0);
  const resultat = bilan.sansCle
    ? "sans_cle"
    : `remis_${bilan.remis}_echecs_${bilan.echecs}${erreurs > 0 ? `_erreurs_ordonnanceur_${erreurs}` : ""}`;
  return {
    issue: bilan.sansCle || bilan.echecs > 0 || erreurs > 0 ? "erreur" : "ok",
    resultat,
  };
}

/** Lancé par `server.ts` : jamais par les épreuves, qui appellent `tourDeRelances`. */
export function demarrerLesRelances(env: Record<string, string | undefined> = process.env) {
  let annonceSansCle = false;
  const tour = async () => {
    try {
      // Une trace par tour : chaque courriel remis y est une étape `envoi`.
      const r = await tracerUnTravail(
        "relances",
        null,
        () => tourDeRelances({ executer: horsRlsAuthentificationSeule, env }),
        { juger: jugerLeTourDeRelances },
      );
      if (r.sansCle && !annonceSansCle) {
        console.warn("[relances] BREVO_API_KEY absente : les courriels décidés restent à remettre");
        annonceSansCle = true;
      }
      if (r.remis || r.echecs) console.log(`[relances] ${r.remis} remis, ${r.echecs} en échec`);
    } catch (e) {
      console.error("[relances] tour interrompu :", e instanceof Error ? e.message : e);
    }
    // Les propositions d'accès sans réponse : un échec ici ne retient pas les relances ci-dessus.
    try {
      const p = await tracerUnTravail("propositions_a_traiter", null, () =>
        tourDesPropositions(horsRlsAuthentificationSeule),
      );
      if (p.rappelees || p.perimees)
        console.log(`[propositions] ${p.rappelees} rappelée(s), ${p.perimees} périmée(s)`);
    } catch (e) {
      console.error("[propositions] tour interrompu :", e instanceof Error ? e.message : e);
    }
  };
  setTimeout(() => void tour(), PREMIER_TOUR_MS).unref();
  setInterval(() => void tour(), CADENCE_MS).unref();
}
