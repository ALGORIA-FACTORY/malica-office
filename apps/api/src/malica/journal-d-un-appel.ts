/**
 * Le journal des agents pour un appel de modèle qui n'est pas le conseil : la
 * rédaction du procès-verbal, la lecture d'une carte fiscale.
 *
 * Une ligne par appel, au tarif en vigueur dans `agents.model_pricing` (la base
 * le calcule, R8). Écrite MÊME en cas d'échec : un appel qui a coûté un jeton
 * laisse une trace. Son propre échec ne remonte pas — le journal ne masque
 * jamais l'erreur qu'il journalise. Aucun contenu client n'y entre : ni la
 * consigne, ni la réponse, ni le message de l'erreur — seul son nom sert de motif.
 */

import type { AppelApi } from "./appel-local.ts";
import type { DeepSeekResult } from "./conseil/deepseek.ts";
import type { AppelPaye, Usage } from "./lecture/depense.ts";
import { DEEPSEEK_MODELS } from "./modeles.ts";

/** Ce que le journal retient d'un appel : le résultat s'il a abouti, sinon l'erreur. */
export interface AppelAJournaliser {
  tenantId: string;
  /** Le nom de l'organe au journal (`malica.pv`, `malica.carte`). */
  agent: string;
  role: "chat" | "reasoner";
  resultat: Pick<DeepSeekResult, "model" | "tokensIn" | "tokensOut" | "latencyMs"> | null;
  erreur?: unknown;
  /** Ce qu'une réponse inutilisable a consommé : elle est payée, sans résultat. */
  usage?: Usage | undefined;
}

export async function journaliserUnAppel(api: AppelApi, a: AppelAJournaliser): Promise<void> {
  const motif = a.erreur instanceof Error ? a.erreur.name : a.erreur ? "erreur" : null;
  await api
    .rpc<string | null>("capture", "journaliserAgent", [
      {
        tenantId: a.tenantId,
        agent: a.agent,
        model: a.resultat?.model ?? DEEPSEEK_MODELS[a.role],
        role: a.role,
        status: a.resultat ? "ok" : "error",
        latencyMs: a.resultat?.latencyMs ?? 0,
        tokensIn: a.resultat?.tokensIn ?? a.usage?.tokensIn ?? null,
        tokensOut: a.resultat?.tokensOut ?? a.usage?.tokensOut ?? null,
        pieceId: null,
        erreur: motif,
      },
    ])
    .catch(() => null);
}

/** Une question encodée pour chercher dans le droit : une ligne, au tarif de l'encodeur. */
export async function journaliserLEmpreinte(
  api: AppelApi,
  a: {
    tenantId: string;
    agent: string;
    modele: string;
    jetons: number | null;
    latencyMs: number;
  },
): Promise<void> {
  await api
    .rpc<string | null>("capture", "journaliserAgent", [
      {
        tenantId: a.tenantId,
        agent: a.agent,
        model: a.modele,
        role: "embedding",
        status: "ok",
        latencyMs: a.latencyMs,
        tokensIn: a.jetons,
        tokensOut: 0,
        pieceId: null,
        erreur: null,
      },
    ])
    .catch((e: unknown) => {
      // Fort : une dépense non mesurée est une dépense sans plafond.
      console.error(`coût NON journalisé — agent ${a.agent}, modèle ${a.modele} :`, e);
    });
}

/** Les relevés d'une carte payés chez le modèle de vision, utiles ou perdus : une ligne chacun. */
export async function journaliserDesReleves(
  api: AppelApi,
  tenantId: string,
  agent: string,
  releves: readonly AppelPaye[],
): Promise<void> {
  for (const r of releves)
    await api
      .rpc<string | null>("capture", "journaliserAgent", [
        {
          tenantId,
          agent,
          model: r.modele,
          role: r.role,
          status: r.perdu === null ? "ok" : "error",
          latencyMs: r.latencyMs,
          tokensIn: r.tokensIn,
          tokensOut: r.tokensOut,
          pieceId: null,
          erreur: r.perdu,
        },
      ])
      .catch((e: unknown) => {
        // Fort : une dépense non mesurée est une dépense sans plafond.
        console.error(`coût NON journalisé — agent ${agent}, modèle ${r.modele} :`, e);
      });
}
