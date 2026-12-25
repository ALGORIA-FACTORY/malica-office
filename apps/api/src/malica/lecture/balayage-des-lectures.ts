/**
 * Le balayage de la file des lectures : ce qui redevient prenable repart seul.
 *
 * Une panne passagère redevient prenable après son repli, un travail laissé par
 * un serveur mort après son âge d'abandon, une saturation de l'OCR rendue à la
 * file aussi. Personne n'est là pour les reprendre : la pièce attendait le
 * prochain dépôt de la société. Au démarrage du serveur, puis à la cadence réglée
 * en base (`lecture.file.balayage_s`), ce tic demande à la base quelles files ont
 * une lecture prenable (`fabrique.files_a_reveiller`), et réveille leur coureur.
 *
 * Il ne prend rien lui-même. Comme la passe de nuit, l'ordonnanceur (le rôle de
 * connexion de l'API) ne fait que lister ; la lecture se fait sous une identité
 * que la RLS borne. Ici, c'est celle de la personne qui l'a demandée, comme à sa
 * demande : le relecteur de nuit n'a droit ni à une première lecture, ni au
 * décompte, et cette borne est voulue.
 *
 * PLUSIEURS SERVEURS peuvent balayer en même temps : ils réveillent alors les
 * mêmes files, et la prise en base (un fait unique par tentative, un verrou
 * consultatif par pièce) donne chaque travail à un seul. Un verrou autour du
 * balayage n'ajouterait rien, et tiendrait une connexion.
 */
import { horsRlsAuthentificationSeule } from "../../db.ts";
import { filesAReveiller, reglagesDeLaFile } from "../../fabrique/travaux.ts";

import type { Coureurs } from "./coureur.ts";

/**
 * L'attente quand la base n'a pas pu dire sa cadence (base injoignable) : non un
 * réglage, le délai avant de lui redemander.
 */
const REDEMANDER_MS = 60 * 1000;

/** Un balayage : réveille chaque file qui attend, et rend leur nombre. */
export async function balayerLesLectures(coureurs: Coureurs): Promise<number> {
  const files = await horsRlsAuthentificationSeule(filesAReveiller);
  for (const f of files) coureurs.reveiller(f.tenantId, f.demandeur, null);
  return files.length;
}

/** Lancé par `server.ts` seul. Rend la fonction qui l'arrête. */
export function demarrerLeBalayage(coureurs: Coureurs): () => void {
  let arrete = false;
  let minuteur: NodeJS.Timeout | undefined;
  const tic = async () => {
    let attendre = REDEMANDER_MS;
    try {
      const n = await balayerLesLectures(coureurs);
      if (n > 0) console.log(`[balayage] ${String(n)} file(s) de lectures réveillée(s)`);
      attendre = (await horsRlsAuthentificationSeule(reglagesDeLaFile)).balayageS * 1000;
    } catch (e) {
      console.error("[balayage] interrompu :", e instanceof Error ? e.message : e);
    }
    if (arrete) return;
    minuteur = setTimeout(() => void tic(), attendre);
    minuteur.unref();
  };
  void tic();
  return () => {
    arrete = true;
    clearTimeout(minuteur);
  };
}
