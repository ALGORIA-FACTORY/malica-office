/**
 * Un fil d'une comptabilité garde des réponses tirées du dossier de ses clients. Le fil lui reste ;
 * le droit de lire ces dossiers peut finir (mandat rompu, affectation retirée) ou l'envoi à l'IA se
 * fermer. La réponse qui en vient part alors avec lui : la question et sa réponse, ensemble.
 *
 * La marque est la liste des clients dont une réponse tient quelque chose. Le serveur seul l'écrit :
 * ceux que les outils ont lus dans ce tour, cités ou non, et ceux du passé remis au modèle, qu'un
 * « résume » peut redire sans rien relire.
 */

/** La clé d'une source lue dans le dossier d'un client : deux clients, deux sources. */
export const cleDuClient = (clientId: string, cle: string): string =>
  `malica:client:${clientId}:${cle}`;

export interface MessageAvecClients {
  role: "user" | "assistant";
  /** Les clients dont ce message tient quelque chose. */
  clients?: readonly string[] | null | undefined;
}

/** Tous les clients dont ces messages, ou ces sources, portent des données. */
export function clientsDuFil(
  porteurs: ReadonlyArray<Pick<MessageAvecClients, "clients">>,
): string[] {
  return [...new Set(porteurs.flatMap((p) => p.clients ?? []).map((c) => c.toLowerCase()))];
}

/** Le fil sans les questions et réponses tirées du dossier d'un client qui n'est plus lisible. */
export function sansCesClients<M extends MessageAvecClients>(
  messages: readonly M[],
  retires: ReadonlySet<string>,
): M[] {
  if (retires.size === 0) return [...messages];
  const tue = messages.map((m) => clientsDuFil([m]).some((c) => retires.has(c)));
  return messages.filter((m, i) => !tue[i] && !(m.role === "user" && tue[i + 1]));
}
