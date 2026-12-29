/**
 * Un travail long va au rythme du serveur : quand celui-ci demande d'attendre (429, `Retry-After`),
 * l'appel attend le délai dit puis repart, au lieu de perdre ce qui est déjà fait.
 *
 * Un 429 est refusé avant tout traitement : le même appel peut toujours repartir, même un dépôt. Les
 * autres refus et les pannes remontent aussitôt. La personne arrête l'attente par le signal.
 */
import { delaiAvantEssai } from "@/lib/hors-ligne/file";
import { attenteDeLaReponse, ErreurApi } from "@/lib/transport/erreurs";

const TROP_DE_DEMANDES = 429;

function patienter(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resoudre, rejeter) => {
    if (signal?.aborted) return rejeter(signal.reason);
    const arreter = () => {
      clearTimeout(minuteur);
      rejeter(signal?.reason);
    };
    const minuteur = setTimeout(() => {
      signal?.removeEventListener("abort", arreter);
      resoudre();
    }, ms);
    signal?.addEventListener("abort", arreter, { once: true });
  });
}

/** Le délai demandé, s'il s'agit d'attendre ; `undefined` sinon. */
function attenteDemandee(issue: unknown): { secondes: number | null } | undefined {
  if (issue instanceof ErreurApi)
    return issue.statut === TROP_DE_DEMANDES ? { secondes: issue.attenteSecondes } : undefined;
  if (issue instanceof Response && issue.status === TROP_DE_DEMANDES)
    return { secondes: attenteDeLaReponse(issue) };
  return undefined;
}

/** Refait l'appel tant que le serveur demande d'attendre, qu'il le dise par sa réponse ou par une erreur. */
export async function auRythmeDuServeur<T>(
  appel: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  for (let essai = 1; ; essai++) {
    signal?.throwIfAborted();
    const issue = await appel().then(
      (reponse) => ({ reponse }),
      (erreur: unknown) => ({ erreur }),
    );
    const attente = attenteDemandee("erreur" in issue ? issue.erreur : issue.reponse);
    if (!attente) {
      if ("erreur" in issue) throw issue.erreur;
      return issue.reponse;
    }
    await patienter(attente.secondes ? attente.secondes * 1000 : delaiAvantEssai(essai), signal);
  }
}
