/**
 * Google dans la boucle d'outils de Claude, en pur : aucun réseau.
 *
 * Ce que l'épreuve fige : la requête qui part (consigne, outils, résultats
 * nommés, signature rendue dans la partie de son appel), le flux qui revient
 * (texte cité, appels d'outils, aucune réflexion), et les pannes qui laissent
 * la place au suivant.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Assembleur, type EvenementClaude } from "./claude-flux.ts";
import { clientGeminiEnFlux } from "./gemini-flux.ts";

const URL_DE_LA_TOUR =
  "https://aiplatform.eu.rep.googleapis.com/v1/projects/p/locations/eu/publishers/google/models/gemini-essai:generateContent";

const sse = (...morceaux: unknown[]) =>
  new Response(morceaux.map((m) => `data: ${JSON.stringify(m)}\r\n\r\n`).join(""), { status: 200 });
const parties = (parts: unknown[], finishReason?: string) => ({
  modelVersion: "gemini-essai",
  candidates: [{ content: { role: "model", parts }, ...(finishReason ? { finishReason } : {}) }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 7 },
});

type Corps = {
  contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
  [cle: string]: unknown;
};

/** Un client dont chaque appel reçoit la réponse suivante, et ce qu'il a envoyé. */
function monter(...reponses: Array<() => Response>) {
  const envois: Array<{ url: string; enTetes: Record<string, string>; corps: Corps }> = [];
  const client = clientGeminiEnFlux({
    url: URL_DE_LA_TOUR,
    acces: { acces: "gcp" },
    delaiMs: 5_000,
    secret: async () => "jeton-d-essai",
    fetch: (async (url: unknown, init?: RequestInit) => {
      envois.push({
        url: String(url),
        enTetes: init?.headers as Record<string, string>,
        corps: JSON.parse(String(init?.body)) as Corps,
      });
      return reponses[envois.length - 1]!();
    }) as typeof fetch,
  });
  const appeler = async (requete: Record<string, unknown>) => {
    const assembleur = new Assembleur();
    const evs: EvenementClaude[] = [];
    for await (const ev of client(requete)) {
      evs.push(ev);
      assembleur.recevoir(ev);
    }
    return { evs, message: assembleur.message() };
  };
  return { appeler, client, envois };
}

const OUTILS = [
  {
    name: "tva_du_mois",
    description: "La TVA du mois.",
    input_schema: { type: "object", additionalProperties: false, properties: {} },
    cache_control: { type: "ephemeral" },
  },
];
const REQUETE = {
  model: "gemini-essai",
  max_tokens: 2000,
  thinking: { type: "adaptive" },
  tools: OUTILS,
  system: [{ type: "text", text: "Consigne", cache_control: { type: "ephemeral" } }],
  messages: [{ role: "user", content: "Où en est ma TVA ?" }] as unknown[],
};

describe("la requête, au format de Gemini", () => {
  it("part en flux, avec la consigne, les outils et la place de la réflexion", async () => {
    const { appeler, envois } = monter(() => sse(parties([{ text: "Bonjour." }], "STOP")));
    await appeler({ ...REQUETE, tool_choice: { type: "none" } });
    const { url, enTetes, corps } = envois[0]!;
    assert.match(url, /models\/gemini-essai:streamGenerateContent\?alt=sse$/);
    assert.equal(enTetes["authorization"], "Bearer jeton-d-essai");
    assert.equal(JSON.stringify(corps).includes("jeton-d-essai"), false);
    assert.deepEqual(corps["systemInstruction"], { parts: [{ text: "Consigne" }] });
    assert.deepEqual(corps.contents, [{ role: "user", parts: [{ text: "Où en est ma TVA ?" }] }]);
    assert.deepEqual(corps["tools"], [
      {
        functionDeclarations: [
          {
            name: "tva_du_mois",
            description: "La TVA du mois.",
            parametersJsonSchema: OUTILS[0]!.input_schema,
          },
        ],
      },
    ]);
    assert.deepEqual(corps["toolConfig"], { functionCallingConfig: { mode: "NONE" } });
    assert.deepEqual(corps["generationConfig"], {
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: "low" },
    });
    assert.doesNotMatch(JSON.stringify(corps), /cache_control|adaptive/);
  });

  it("impose l'outil final quand la boucle l'impose", async () => {
    const { appeler, envois } = monter(() => sse(parties([{ text: "ok" }], "STOP")));
    await appeler({ ...REQUETE, tool_choice: { type: "tool", name: "tva_du_mois" } });
    assert.deepEqual(envois[0]!.corps["toolConfig"], {
      functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["tva_du_mois"] },
    });
  });

  it("rend chaque signature dans la partie de son appel, et chaque résultat au nom de son outil", async () => {
    const { appeler, envois } = monter(
      () =>
        sse(
          parties(
            [
              { text: "Je regarde." },
              {
                functionCall: { id: "srv-1", name: "tva_du_mois", args: { mois: "2026-11" } },
                thoughtSignature: "SIG",
              },
              { functionCall: { name: "echeances_fiscales" } },
            ],
            "STOP",
          ),
        ),
      () => sse(parties([{ text: "Crédit de 342.000 TND [S1]." }], "STOP")),
    );
    const { message } = await appeler(REQUETE);
    assert.equal(message.stopReason, "tool_use");
    const appels = message.content.filter((b) => b.type === "tool_use") as Array<{
      id: string;
      name: string;
      input: unknown;
    }>;
    assert.deepEqual(
      appels.map((a) => [a.name, a.input]),
      [
        ["tva_du_mois", { mois: "2026-11" }],
        ["echeances_fiscales", {}],
      ],
    );
    assert.notEqual(appels[0]!.id, appels[1]!.id);

    const { message: suite, evs } = await appeler({
      ...REQUETE,
      messages: [
        ...REQUETE.messages,
        { role: "assistant", content: message.content },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: appels[0]!.id,
              content: [
                {
                  type: "search_result",
                  source: "malica:tva:2026-11",
                  title: "TVA de novembre",
                  content: [{ type: "text", text: "Déductible : 342.000 TND" }],
                },
              ],
            },
            {
              type: "tool_result",
              tool_use_id: appels[1]!.id,
              content: "Outil indisponible",
              is_error: true,
            },
          ],
        },
      ],
    });
    const [, modele, resultats] = envois[1]!.corps.contents;
    assert.deepEqual(modele, {
      role: "model",
      parts: [
        { text: "Je regarde." },
        {
          functionCall: { id: "srv-1", name: "tva_du_mois", args: { mois: "2026-11" } },
          thoughtSignature: "SIG",
        },
        { functionCall: { name: "echeances_fiscales", args: {} } },
      ],
    });
    assert.deepEqual(resultats, {
      role: "user",
      parts: [
        {
          functionResponse: {
            id: "srv-1",
            name: "tva_du_mois",
            response: { output: "[S1] TVA de novembre\nDéductible : 342.000 TND" },
          },
        },
        {
          functionResponse: {
            name: "echeances_fiscales",
            response: { error: "Outil indisponible" },
          },
        },
      ],
    });
    // La réponse cite comme celle de Claude, sans marqueur à l'écran.
    assert.equal(suite.stopReason, "end_turn");
    assert.equal((suite.content[0] as { text: string }).text, "Crédit de 342.000 TND.");
    const citation = evs.find((e) => e.delta?.type === "citations_delta")!.delta!.citation!;
    assert.equal(citation["source"], "malica:tva:2026-11");
  });
});

describe("le flux de Gemini, rendu comme celui de Claude", () => {
  it("recolle le texte, tait la réflexion et compte ses jetons en sortie", async () => {
    const { appeler } = monter(() =>
      sse(
        parties([{ text: "raisonnement-secret", thought: true }]),
        parties([{ text: "Bon" }]),
        parties([{ text: "jour." }], "STOP"),
      ),
    );
    const { evs, message } = await appeler(REQUETE);
    assert.doesNotMatch(JSON.stringify(evs), /raisonnement-secret/);
    assert.deepEqual(
      message.content.map((b) => (b as { text?: string }).text),
      ["Bonjour."],
    );
    assert.equal(message.model, "gemini-essai");
    assert.equal(message.usage.entree, 100);
    assert.equal(message.usage.sortie, 27);
  });

  it("dit une sortie coupée par sa limite", async () => {
    const { appeler } = monter(() => sse(parties([{ text: "La TVA est" }], "MAX_TOKENS")));
    assert.equal((await appeler(REQUETE)).message.stopReason, "max_tokens");
  });
});

describe("une panne de Gemini se dit, et n'est jamais une réponse", () => {
  const pannes: Array<[string, () => Response, RegExp]> = [
    [
      "une erreur HTTP",
      () => new Response("x".repeat(1000), { status: 503 }),
      /^Gemini 503 : x{300}$/,
    ],
    [
      "une erreur au milieu du flux",
      () => sse({ error: { code: 429, message: "quota" } }),
      /Gemini 429 : quota/,
    ],
    [
      "une question refusée",
      () => sse({ promptFeedback: { blockReason: "OTHER" } }),
      /refusé : OTHER/,
    ],
    ["un appel mal formé", () => sse(parties([], "MALFORMED_FUNCTION_CALL")), /MALFORMED/],
    ["un flux interrompu", () => sse(parties([{ text: "La TVA" }])), /flux interrompu/],
  ];
  for (const [nom, reponse, attendu] of pannes)
    it(nom, async () => {
      const { appeler } = monter(reponse);
      await assert.rejects(appeler(REQUETE), (e: Error) => attendu.test(e.message));
    });

  it("un refus se paie : ses jetons arrivent avant l'erreur", async () => {
    const { client } = monter(() => sse(parties([], "SAFETY")));
    const assembleur = new Assembleur();
    await assert.rejects(async () => {
      for await (const ev of client(REQUETE)) assembleur.recevoir(ev);
    }, /refusé : SAFETY/);
    const { usage, stopReason } = assembleur.message();
    assert.deepEqual([usage.entree, usage.sortie, stopReason], [100, 27, "refusal"]);
  });

  it("sans accès, rien ne part", async () => {
    let appels = 0;
    const client = clientGeminiEnFlux({
      url: URL_DE_LA_TOUR,
      acces: { acces: "gcp" },
      delaiMs: 5_000,
      secret: async () => undefined,
      fetch: (async () => {
        appels += 1;
        return new Response("");
      }) as typeof fetch,
    });
    await assert.rejects(async () => {
      for await (const _ of client(REQUETE)) void _;
    }, /accès absent/);
    assert.equal(appels, 0);
  });
});
