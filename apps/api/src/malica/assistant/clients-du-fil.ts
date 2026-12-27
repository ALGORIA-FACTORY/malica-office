/**
 * Un fil d'une comptabilité garde des réponses tirées du dossier de ses clients. Le fil lui reste ;
 * le droit de lire ces dossiers peut finir (mandat rompu, affectation retirée) ou l'envoi à l'IA se
 * fermer. La réponse qui en vient part alors avec lui : la question et sa réponse, ensemble.
 *
 * La marque est la clé des sources rangées avec la réponse, que le serveur seul écrit.
 */
const PREFIXE = "malica:client:";

/** La clé d'une source lue dans le dossier d'un client. */
export const cleDuClient = (clientId: string, cle: string): string =>
  `${PREFIXE}${clientId}:${cle}`;

/** Le client dont vient une source ; `null` pour toute autre source. */
export function clientDeLaCle(cle: unknown): string | null {
  if (typeof cle !== "string" || !cle.startsWith(PREFIXE)) return null;
  return cle.slice(PREFIXE.length).split(":")[0]!.toLowerCase() || null;
}

export interface MessageAvecSources {
  role: "user" | "assistant";
  sources?: ReadonlyArray<{ cle?: unknown }> | null;
}

const clientsDuMessage = (m: MessageAvecSources): string[] =>
  (m.sources ?? []).flatMap((s) => clientDeLaCle(s.cle) ?? []);

/** Tous les clients dont le fil porte des données. */
export function clientsDuFil(messages: readonly MessageAvecSources[]): string[] {
  return [...new Set(messages.flatMap(clientsDuMessage))];
}

/** Le fil sans les questions et réponses tirées du dossier d'un client qui n'est plus lisible. */
export function sansCesClients<M extends MessageAvecSources>(
  messages: readonly M[],
  retires: ReadonlySet<string>,
): M[] {
  if (retires.size === 0) return [...messages];
  const tue = messages.map((m) => clientsDuMessage(m).some((c) => retires.has(c)));
  return messages.filter((m, i) => !tue[i] && !(m.role === "user" && tue[i + 1]));
}
