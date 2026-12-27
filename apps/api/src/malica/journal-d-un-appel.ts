/**
 * Le journal des agents pour un appel de modèle qui n'est pas le conseil : la
 * rédaction du procès-verbal, la lecture d'une carte fiscale.
 *
 * Une ligne par appel, au tarif en vigueur dans `agents.model_pricing` (la base
 * le calcule, R8). Écrite MÊME en cas d'échec : un appel qui a coûté un jeton
 * laisse une trace. Un appel coupé par un délai s'inscrit aussi : la base estime ses
 * jetons, que le fournisseur n'a pas dits. Son propre échec ne remonte pas — le journal
 * ne masque jamais l'erreur qu'il journalise —, mais il se crie. Aucun contenu client n'y entre : ni la
 * consigne, ni la réponse, ni le message de l'erreur — seul son nom sert de motif.
 */

import type { AppelApi } from "./appel-local.ts";
import type { DeepSeekResult } from "./conseil/deepseek.ts";
import { TARIF_DE_LA_RECHERCHE, type UsageDeLAppel } from "./conseil/cite.ts";
import { coupeEnRoute, type AppelPaye, type Usage } from "./lecture/depense.ts";
import { DEEPSEEK_MODELS } from "./modeles.ts";

/** Une ligne du journal (`agents_run_log`), telle que la porte l'attend. */
interface LigneDuJournal {
  /** Nul pour la seule carte fiscale, lue avant que son dossier existe. */
  tenantId: string | null;
  agent: string;
  model: string;
  role: string;
  status: "ok" | "error";
  latencyMs: number;
  tokensIn: number | null;
  tokensOut: number | null;
  pieceId: string | null;
  erreur: string | null;
  /** Coupé en route : la base estime les jetons qui manquent. */
  coupe?: boolean;
}

/** Inscrit la ligne ; son échec se crie, sans rien arrêter. Rend son identifiant. */
export async function inscrireAuJournal(
  api: AppelApi,
  ligne: LigneDuJournal,
): Promise<string | null> {
  return api.rpc<string | null>("capture", "journaliserAgent", [ligne]).catch((e: unknown) => {
    // Fort : une dépense non mesurée est une dépense sans plafond.
    console.error(
      `coût NON journalisé — agent ${ligne.agent}, modèle ${ligne.model}, rôle ${ligne.role} :`,
      e instanceof Error ? e.message.slice(0, 200) : e,
    );
    return null;
  });
}

/** Ce que le journal retient d'un appel : le résultat s'il a abouti, sinon l'erreur. */
export interface AppelAJournaliser {
  tenantId: string | null;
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
  await inscrireAuJournal(api, {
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
    coupe: coupeEnRoute(a.erreur),
  });
}

/**
 * Un appel à Claude qui converse : une ligne par rôle tarifé — l'entrée et la sortie au tarif
 * `chat`, le cache lu, le cache écrit, et les recherches sur internet, facturées à l'unité en plus
 * des jetons. Les plafonds mordent ainsi sur la facture exacte.
 */
export async function journaliserClaude(
  api: AppelApi,
  a: {
    tenantId: string;
    agent: string;
    modele: string;
    usage: UsageDeLAppel;
    latencyMs: number;
    erreur: string | null;
    /** Coupé en route : la sortie n'est pas dite, et l'entrée ne l'est que si elle est non nulle. */
    coupe: boolean;
  },
): Promise<void> {
  const u = a.usage;
  const ligne = {
    tenantId: a.tenantId,
    agent: a.agent,
    model: a.modele,
    status: a.erreur ? ("error" as const) : ("ok" as const),
    latencyMs: 0,
    tokensOut: 0,
    pieceId: null,
    erreur: a.erreur ? a.erreur.slice(0, 500) : null,
  };
  await inscrireAuJournal(api, {
    ...ligne,
    role: "chat",
    latencyMs: a.latencyMs,
    tokensIn: a.coupe ? u.entree || null : u.entree,
    tokensOut: a.coupe ? null : u.sortie,
    coupe: a.coupe,
  });
  if (u.cacheLu > 0) await inscrireAuJournal(api, { ...ligne, role: "cache", tokensIn: u.cacheLu });
  if (u.cacheEcrit > 0)
    await inscrireAuJournal(api, { ...ligne, role: "cache_ecriture", tokensIn: u.cacheEcrit });
  // Une recherche rendue est due, même si la réponse a été coupée ensuite.
  if (u.recherches)
    await inscrireAuJournal(api, {
      ...ligne,
      ...TARIF_DE_LA_RECHERCHE,
      status: "ok",
      erreur: null,
      tokensIn: u.recherches,
    });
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
    /** L'encodeur n'a pas répondu à temps. */
    coupe?: boolean;
  },
): Promise<void> {
  await inscrireAuJournal(api, {
    tenantId: a.tenantId,
    agent: a.agent,
    model: a.modele,
    role: "embedding",
    status: a.coupe ? "error" : "ok",
    latencyMs: a.latencyMs,
    tokensIn: a.jetons,
    tokensOut: 0,
    pieceId: null,
    erreur: a.coupe ? "TimeoutError" : null,
    coupe: a.coupe ?? false,
  });
}

/** Les appels payés pour lire une carte (relevés, modèles), utiles ou perdus : une ligne chacun. */
export async function journaliserDesReleves(
  api: AppelApi,
  tenantId: string | null,
  agent: string,
  releves: readonly AppelPaye[],
): Promise<void> {
  for (const r of releves) {
    const ligne = {
      tenantId,
      agent,
      model: r.modele,
      role: r.role,
      status: r.perdu === null ? ("ok" as const) : ("error" as const),
      latencyMs: r.latencyMs,
      tokensIn: r.tokensIn,
      tokensOut: r.tokensOut,
      pieceId: null,
      erreur: r.perdu,
      coupe: r.coupe ?? false,
    };
    await inscrireAuJournal(api, ligne);
    // Le cache du système de Claude se facture à part, à son tarif.
    for (const [role, jetons] of [
      ["cache", r.cache?.lus],
      ["cache_ecriture", r.cache?.ecrits],
    ] as const)
      if (jetons)
        await inscrireAuJournal(api, {
          ...ligne,
          role,
          latencyMs: 0,
          tokensIn: jetons,
          tokensOut: null,
          coupe: false,
        });
  }
}
