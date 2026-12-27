/**
 * Google (Gemini) dans la même boucle d'outils que Claude et DeepSeek.
 *
 * `agent.ts` parle une seule langue : la requête et le flux de Claude. Cet
 * adaptateur traduit à l'aller et au retour, et rien d'autre : mêmes outils,
 * même consigne, même garde des chiffres. Les passages numérotés `[S1]` et les
 * citations sont ceux de DeepSeek (`deepseek-flux.ts`), qui n'a pas non plus de
 * citations natives.
 *
 * ================================================== CE QUE GEMINI DEMANDE EN PLUS
 *
 *  - L'historique va dans `contents` (rôles `user` et `model`), la consigne dans
 *    `systemInstruction`, un résultat d'outil dans `functionResponse`, qui porte
 *    le NOM de l'outil et non le seul identifiant de l'appel.
 *  - Un modèle qui réfléchit signe ses appels d'outils (`thoughtSignature`). La
 *    signature revient à l'identique, dans la même partie que l'appel, sinon le
 *    tour suivant est refusé. Elle est gardée ici, le temps d'une question : la
 *    boucle n'a pas à la connaître.
 *  - Les entrées d'outil arrivent entières, jamais en morceaux.
 *
 * L'adresse, l'accès et le délai viennent de la tour, avec le maillon de la
 * chaîne ; le secret, de `acces-fournisseur.ts`. `fetch` est injectable, aucune
 * épreuve n'appelle le réseau. Les noms de champs ont été relus dans le document
 * de découverte `aiplatform` v1 le 27 décembre 2026.
 */

import { type Acces, secretDuFournisseur } from "../lecture/acces-fournisseur.ts";
import { REGLAGE_DE_GEMINI } from "../lecture/gemini.ts";
import {
  type BlocBrut,
  type ClientEnFlux,
  ErreurDeFlux,
  type EvenementClaude,
  lireLeFluxSSE,
} from "./claude-flux.ts";
import { adapterLaRequete, TraducteurDeFlux } from "./deepseek-flux.ts";

interface AppelDOutil {
  id?: string;
  name?: string;
  args?: unknown;
}

interface Partie {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: AppelDOutil;
}

/** Un morceau du flux de `streamGenerateContent` (champs lus seulement). */
interface MorceauDeGemini {
  modelVersion?: string;
  candidates?: Array<{ content?: { parts?: Partie[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
  error?: { code?: number; status?: string; message?: string };
}

/** Ce que Gemini attend en retour d'un appel : son identifiant s'il en a donné un, et sa signature. */
interface AppelRecu {
  idDuModele: string | null;
  signature: string | null;
}
type AppelsRecus = Map<string, AppelRecu>;

type Bloc = Record<string, unknown> & { type?: string };
const blocsDe = (contenu: unknown): Bloc[] =>
  Array.isArray(contenu) ? (contenu as Bloc[]) : [{ type: "text", text: String(contenu ?? "") }];

/** `tool_choice` de Claude, dit à Gemini. Absent : le modèle choisit. */
function choixDOutil(choix: unknown): Record<string, unknown> | null {
  const c = choix as { type?: string; name?: string } | undefined;
  const regle =
    c?.type === "none"
      ? { mode: "NONE" }
      : c?.type === "any"
        ? { mode: "ANY" }
        : c?.type === "tool"
          ? { mode: "ANY", allowedFunctionNames: [c.name] }
          : null;
  return regle && { functionCallingConfig: regle };
}

/**
 * La requête déjà adaptée (sans cache, passages numérotés), au format de
 * `generateContent`. `appels` rend à chaque appel d'outil sa signature.
 */
function corpsPourGemini(
  requete: Record<string, unknown>,
  appels: AppelsRecus,
): Record<string, unknown> {
  const noms = new Map<string, string>();
  const contents: Array<{ role: "user" | "model"; parts: unknown[] }> = [];
  for (const m of requete["messages"] as Array<{ role: string; content: unknown }>) {
    const resultats: unknown[] = [];
    const parts: unknown[] = [];
    for (const b of blocsDe(m.content)) {
      if (b.type === "text") {
        if (b["text"]) parts.push({ text: b["text"] });
      } else if (b.type === "tool_use") {
        const id = String(b["id"]);
        const recu = appels.get(id);
        noms.set(id, String(b["name"]));
        parts.push({
          functionCall: {
            ...(recu?.idDuModele ? { id: recu.idDuModele } : {}),
            name: b["name"],
            args: b["input"] ?? {},
          },
          ...(recu?.signature ? { thoughtSignature: recu.signature } : {}),
        });
      } else if (b.type === "tool_result") {
        const id = String(b["tool_use_id"]);
        const idDuModele = appels.get(id)?.idDuModele;
        resultats.push({
          functionResponse: {
            ...(idDuModele ? { id: idDuModele } : {}),
            name: noms.get(id) ?? "",
            response: { [b["is_error"] === true ? "error" : "output"]: b["content"] ?? "" },
          },
        });
      }
    }
    // Les résultats d'outils partent seuls : autant de réponses que d'appels, rien d'autre.
    if (resultats.length > 0) contents.push({ role: "user", parts: resultats });
    if (parts.length > 0) contents.push({ role: m.role === "assistant" ? "model" : "user", parts });
  }

  const outils = (requete["tools"] ?? []) as Array<Record<string, unknown>>;
  const toolConfig = choixDOutil(requete["tool_choice"]);
  return {
    contents,
    ...(requete["system"] ? { systemInstruction: { parts: [{ text: requete["system"] }] } } : {}),
    ...(outils.length > 0
      ? {
          tools: [
            {
              functionDeclarations: outils.map((o) => ({
                name: o["name"],
                description: o["description"],
                parametersJsonSchema: o["input_schema"],
              })),
            },
          ],
          ...(toolConfig ? { toolConfig } : {}),
        }
      : {}),
    generationConfig: {
      // La réflexion compte dans la sortie : la place mesurée pour elle est un plancher.
      maxOutputTokens: Math.max(
        Number(requete["max_tokens"]) || 0,
        REGLAGE_DE_GEMINI.maxOutputTokens,
      ),
      thinkingConfig: REGLAGE_DE_GEMINI.thinkingConfig,
    },
  };
}

/** Le flux de Gemini, rendu en événements de Claude. Un objet par appel au modèle. */
class FluxDeGemini {
  private index = 0;
  private texteOuvert = false;
  private commence = false;
  private outilAppele = false;
  private fin: string | null = null;
  private readonly usage = { entree: 0, sortie: 0 };
  private readonly appels: AppelsRecus;

  constructor(appels: AppelsRecus) {
    this.appels = appels;
  }

  recevoir(m: MorceauDeGemini): EvenementClaude[] {
    if (m.error) {
      const code = m.error.code ?? 500;
      throw new ErreurDeFlux(
        `Gemini ${code} : ${(m.error.message ?? m.error.status ?? "erreur").slice(0, 300)}`,
        code,
        code === 429 || code >= 500,
      );
    }
    if (m.promptFeedback?.blockReason) this.fin = m.promptFeedback.blockReason;

    const u = m.usageMetadata;
    this.usage.entree = Math.max(this.usage.entree, u?.promptTokenCount ?? 0);
    // La réflexion se facture au tarif de sortie : elle compte dans la dépense.
    this.usage.sortie = Math.max(
      this.usage.sortie,
      (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
    );

    const sortie: EvenementClaude[] = [];
    if (!this.commence) {
      this.commence = true;
      sortie.push({
        type: "message_start",
        message: {
          ...(m.modelVersion ? { model: m.modelVersion } : {}),
          usage: { input_tokens: this.usage.entree },
        },
      });
    }
    const candidat = m.candidates?.[0];
    for (const p of candidat?.content?.parts ?? []) {
      // Le raisonnement ne part jamais.
      if (p.thought) continue;
      if (p.functionCall) sortie.push(...this.fermerLeTexte(), ...this.appel(p));
      else if (p.text) sortie.push(...this.texte(p.text));
    }
    if (candidat?.finishReason) this.fin = candidat.finishReason;
    return sortie;
  }

  /**
   * Coupé avant sa fin, refusé, ou un appel d'outil mal formé : ce n'est pas une réponse. L'erreur se
   * lève après les derniers événements, pour que les jetons d'un refus se comptent aussi.
   */
  panne(): ErreurDeFlux | null {
    if (this.fin === "STOP" || this.fin === "MAX_TOKENS") return null;
    return this.fin
      ? new ErreurDeFlux(`Gemini a refusé : ${this.fin}`, 422, false)
      : new ErreurDeFlux("Gemini : flux interrompu", 502, true);
  }

  /** Le flux est épuisé : la raison d'arrêt, dans les mots de Claude. Sans elle, il est coupé. */
  finir(): EvenementClaude[] {
    const raison = this.panne()
      ? this.fin && "refusal"
      : this.fin === "MAX_TOKENS"
        ? "max_tokens"
        : this.outilAppele
          ? "tool_use"
          : "end_turn";
    return [
      ...this.fermerLeTexte(),
      {
        type: "message_delta",
        delta: { stop_reason: raison },
        usage: { input_tokens: this.usage.entree, output_tokens: this.usage.sortie },
      },
      { type: "message_stop" },
    ];
  }

  private texte(text: string): EvenementClaude[] {
    const sortie: EvenementClaude[] = [];
    if (!this.texteOuvert) {
      this.texteOuvert = true;
      sortie.push({
        type: "content_block_start",
        index: this.index,
        content_block: { type: "text", text: "" },
      });
    }
    sortie.push({
      type: "content_block_delta",
      index: this.index,
      delta: { type: "text_delta", text },
    });
    return sortie;
  }

  private fermerLeTexte(): EvenementClaude[] {
    if (!this.texteOuvert) return [];
    this.texteOuvert = false;
    return [{ type: "content_block_stop", index: this.index++ }];
  }

  private appel(p: Partie): EvenementClaude[] {
    this.outilAppele = true;
    // Gemini ne donne pas toujours d'identifiant : la boucle en veut un, unique dans la question.
    const id = `gemini-${this.appels.size + 1}`;
    this.appels.set(id, {
      idDuModele: p.functionCall?.id ?? null,
      signature: p.thoughtSignature ?? null,
    });
    const index = this.index++;
    const bloc: BlocBrut = { type: "tool_use", id, name: p.functionCall?.name ?? "", input: {} };
    return [
      { type: "content_block_start", index, content_block: bloc },
      {
        type: "content_block_delta",
        index,
        delta: {
          type: "input_json_delta",
          partial_json: JSON.stringify(p.functionCall?.args ?? {}),
        },
      },
      { type: "content_block_stop", index },
    ];
  }
}

/** Gemini en flux, au format de Claude. UN CLIENT PAR QUESTION : il garde les signatures du fil. */
export function clientGeminiEnFlux(input: {
  /** L'adresse de `generateContent` pour ce modèle, telle que la tour la règle. */
  url: string;
  acces: Acces;
  delaiMs: number;
  fetch?: typeof fetch;
  secret?: typeof secretDuFournisseur;
}): ClientEnFlux {
  const appels: AppelsRecus = new Map();
  const url = `${input.url.replace(/:generateContent$/, ":streamGenerateContent")}?alt=sse`;
  return async function* (requete, options) {
    const secret = await (input.secret ?? secretDuFournisseur)(input.acces, input.url);
    if (!secret) throw new ErreurDeFlux("Gemini : accès absent", 401, false);
    const { corps, passages } = adapterLaRequete(requete);
    const delai = AbortSignal.timeout(input.delaiMs);
    let res: Response;
    try {
      res = await (input.fetch ?? fetch)(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(input.acces.acces === "gcp"
            ? { authorization: `Bearer ${secret}` }
            : { "x-goog-api-key": secret }),
        },
        body: JSON.stringify(corpsPourGemini(corps, appels)),
        signal: options?.signal ? AbortSignal.any([options.signal, delai]) : delai,
      });
    } catch (cause) {
      throw new ErreurDeFlux(
        `Gemini inatteignable : ${cause instanceof Error ? cause.message : String(cause)}`,
        503,
        true,
      );
    }
    if (!res.ok || !res.body) {
      const texte = await res.text().catch(() => "");
      throw new ErreurDeFlux(
        `Gemini ${res.status} : ${texte.slice(0, 300)}`,
        res.status,
        res.status === 429 || res.status >= 500,
      );
    }
    const flux = new FluxDeGemini(appels);
    const traducteur = new TraducteurDeFlux(passages);
    for await (const morceau of lireLeFluxSSE<MorceauDeGemini>(res.body))
      for (const ev of flux.recevoir(morceau)) yield* traducteur.recevoir(ev);
    for (const ev of flux.finir()) yield* traducteur.recevoir(ev);
    const panne = flux.panne();
    if (panne) throw panne;
  };
}
