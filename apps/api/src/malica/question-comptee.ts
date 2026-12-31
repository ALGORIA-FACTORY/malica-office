/**
 * Une question à Malica se réserve AVANT tout appel payant, et se clôt après la réponse.
 *
 * La base décide seule (`public.question_reserver`) : qui paie la question, sur quoi, et si elle peut
 * partir. Ici, on ne dit que la fin : répondue, rendue (panne ou réponse de service), ou précision
 * (Malica a demandé un détail au lieu de répondre).
 */
import type { AppelApi } from "./appel-local.ts";

export type IssueDeLaQuestion = "repondue" | "rendue" | "precision";

export async function compterLaQuestion<T>(
  api: AppelApi,
  tenantId: string,
  repondre: () => Promise<T>,
  issueDe: (reponse: T) => IssueDeLaQuestion = () => "repondue",
): Promise<T> {
  const question = await api.rpc<string>("conseil", "reserverQuestion", [tenantId]);
  let issue: IssueDeLaQuestion = "rendue";
  try {
    const reponse = await repondre();
    issue = issueDe(reponse);
    return reponse;
  } finally {
    // Une clôture qui échoue ne reprend pas la réponse : la question se rendra d'elle-même.
    await api
      .rpc("conseil", "cloreQuestion", [question, issue])
      .catch((e: unknown) =>
        console.error(`[questions] ${e instanceof Error ? e.message : String(e)}`),
      );
  }
}

/** Une réponse qui ne montre rien et finit par une question : Malica demande un détail. */
export function demandeUnePrecision(r: {
  reponse: string;
  sources: readonly unknown[];
  blocs: readonly unknown[];
  propositions: readonly unknown[];
}): boolean {
  return (
    r.sources.length + r.blocs.length + r.propositions.length === 0 &&
    /[?؟][\s*_»"”)]*$/.test(r.reponse)
  );
}
