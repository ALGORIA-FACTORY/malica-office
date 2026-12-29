/**
 * Les rappels d'adresse, lancés par `server.ts` seul : une adresse que personne n'a encore prouvée
 * reçoit au plus le nombre de courriels que la tour a réglé (`auth.reglages_de_l_adresse`), puis plus
 * rien. Un compte prouvé, ou dont la personne a dit « Ce n'est pas moi », n'en reçoit pas.
 */
import { demanderConfirmationAdresse } from "../adresse-du-compte.ts";
import { configurationCourriel } from "../courriel/brevo.ts";
import { envoyerLeRappel } from "../courriel/liens-du-compte.ts";
import { horsRlsAuthentificationEnUneRequete } from "../db.ts";
import { tracerUnTravail } from "../observabilite/journal.ts";

/** Toutes les heures, et une première fois deux minutes après le démarrage. */
const CADENCE_MS = 60 * 60 * 1000;
const PREMIER_TOUR_MS = 2 * 60 * 1000;
/** Un tour n'envoie pas plus de rappels que cela : le suivant prend la suite. */
const PAR_TOUR = 200;

/**
 * Un tour. Le compte est compté AVANT l'envoi : deux serveurs n'écrivent jamais deux fois. Un envoi
 * manqué rend le rappel, et le tour suivant le reprend.
 */
export async function tourDesRappels(
  config: ReturnType<typeof configurationCourriel>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ envoyes: number; echecs: number }> {
  const bilan = { envoyes: 0, echecs: 0 };
  if (!config) return bilan;
  const { rows } = await horsRlsAuthentificationEnUneRequete<{ id: string }>(
    "select id from auth.rappels_d_adresse_reserver($1)",
    [PAR_TOUR],
  );
  for (const { id } of rows) {
    // Prouvée entre-temps : il n'y a plus rien à rappeler.
    const demande = await demanderConfirmationAdresse(id);
    if (!demande) continue;
    if ((await envoyerLeRappel(demande, config, fetchImpl)) === "envoye") {
      bilan.envoyes += 1;
      continue;
    }
    bilan.echecs += 1;
    await horsRlsAuthentificationEnUneRequete(
      "update auth.users set rappels_envoyes = greatest(rappels_envoyes - 1, 0) where id = $1",
      [id],
    );
  }
  return bilan;
}

export function demarrerLesRappelsDAdresse(env: Record<string, string | undefined> = process.env) {
  const tour = async () => {
    try {
      await tracerUnTravail(
        "rappels_d_adresse",
        null,
        () => tourDesRappels(configurationCourriel(env)),
        {
          juger: (b) => ({
            issue: b.echecs > 0 ? "erreur" : "ok",
            resultat: `envoyes_${b.envoyes}_echecs_${b.echecs}`,
          }),
        },
      );
    } catch (e) {
      console.error("[rappels d'adresse] tour interrompu :", e instanceof Error ? e.message : e);
    }
  };
  setTimeout(() => void tour(), PREMIER_TOUR_MS).unref();
  setInterval(() => void tour(), CADENCE_MS).unref();
}
