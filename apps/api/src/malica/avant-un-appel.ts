/**
 * Ce qui se vérifie avant de remettre du texte à un modèle extérieur, hors de la lecture d'une
 * pièce : le plafond du mois de qui paie, puis le réglage d'envoi des dossiers dont on parle.
 *
 * Les deux refus viennent de la base et sortent en 400, avec leur phrase ; rien n'est appelé. La
 * lecture d'une pièce a son propre point de passage (`lecture/envoi-externe.ts`) : sans envoi
 * permis, elle continue avec les lecteurs locaux au lieu de s'arrêter.
 */
import type { AppelApi } from "./appel-local.ts";
import {
  clientsDuFil,
  sansCesClients,
  type MessageAvecClients,
} from "./assistant/clients-du-fil.ts";

export async function avantUnAppel(
  api: AppelApi,
  payeur: string,
  dossiers: readonly string[] = [payeur],
): Promise<void> {
  await api.rpc("conseil", "exigerBudget", [payeur]);
  await api.rpc("conseil", "exigerEnvoiDeTexte", [dossiers, []]);
}

/** Parmi ces dossiers, ceux dont rien ne part : à laisser dehors, et à dire. */
export async function dossiersFermes(
  api: AppelApi,
  dossiers: readonly string[],
): Promise<ReadonlySet<string>> {
  return new Set(await api.rpc<string[]>("conseil", "exigerEnvoiDeTexte", [[], dossiers]));
}

/**
 * Le passé d'un fil, tel qu'il peut repartir au modèle : sans ce qu'un client de la comptabilité a
 * donné avant de fermer l'envoi à l'IA.
 */
export async function passeRemisAuModele<M extends MessageAvecClients>(
  api: AppelApi,
  fil: readonly M[],
): Promise<M[]> {
  const clients = clientsDuFil(fil);
  return clients.length === 0 ? [...fil] : sansCesClients(fil, await dossiersFermes(api, clients));
}
