/**
 * generateContent de Google (Vertex AI, ou l'API Gemini avec une clé) : l'envoi, et rien d'autre.
 *
 * Un seul transport pour les deux usages de la lecture — les zones découpées (`zones-par-ia.ts`) et
 * la désignation des champs (`vision.ts`). Le corps de la requête est à eux ; l'adresse, l'accès et
 * le délai viennent de la tour (`plateforme.reglages_fournisseurs_ia`), jamais d'ici.
 */
import type { Acces } from "./acces-fournisseur.ts";
import type { SurUsage } from "./depense.ts";

/*
 * La configuration MESURÉE le 10 décembre 2026 (banc des replis, 1 043 zones fictives) : réflexion
 * basse, et une sortie large, parce que la réflexion compte dans `maxOutputTokens` — à 2 048 sans
 * réglage, des réponses tronquées.
 */
export const REGLAGE_DE_GEMINI = {
  temperature: 0,
  maxOutputTokens: 8192,
  responseMimeType: "application/json",
  thinkingConfig: { thinkingLevel: "low" },
} as const;

export interface ReponseDeGemini {
  answer: string;
  tokensIn: number | null;
  tokensOut: number | null;
  latencyMs: number;
  /** La réponse s'est arrêtée à la limite de sortie : elle est incomplète, même si elle se lit. */
  coupee: boolean;
}

export async function envoyerAGemini(input: {
  url: string;
  acces: Acces["acces"];
  /** La clé ou le jeton (`acces-fournisseur.ts`) ; absent, le maillon est en panne. */
  secret: string | undefined;
  corps: unknown;
  signal?: AbortSignal;
  /** Injectable pour les épreuves : aucune épreuve n'appelle le réseau. */
  fetch?: typeof fetch;
  /** Reçoit la consommation de la réponse, qu'elle serve ou non (`depense.ts`). */
  surUsage?: SurUsage;
}): Promise<ReponseDeGemini> {
  const secret = input.secret?.trim();
  if (!secret) throw new Error(`accès absent pour ${input.url}`);
  const debut = Date.now();
  const res = await (input.fetch ?? fetch)(input.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(input.acces === "gcp"
        ? { authorization: `Bearer ${secret}` }
        : { "x-goog-api-key": secret }),
    },
    body: JSON.stringify(input.corps),
    ...(input.signal ? { signal: input.signal } : {}),
  });
  const brut = await res.text();
  if (!res.ok) throw new Error(`Gemini ${String(res.status)} : ${brut.slice(0, 300)}`);
  const r = JSON.parse(brut) as {
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
    };
  };
  const u = r.usageMetadata;
  const usage = {
    tokensIn: u?.promptTokenCount ?? null,
    // La réflexion se facture au tarif de sortie : elle compte dans la dépense.
    tokensOut:
      u?.candidatesTokenCount === undefined && u?.thoughtsTokenCount === undefined
        ? null
        : (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
  };
  input.surUsage?.(usage);
  return {
    answer: (r.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join(""),
    ...usage,
    latencyMs: Date.now() - debut,
    coupee: r.candidates?.[0]?.finishReason === "MAX_TOKENS",
  };
}
