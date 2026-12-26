/**
 * Les zones par l'IA : ce qui part chez le modèle, ce qui en revient, et quand il est appelé.
 *
 * Éprouvé SANS RÉSEAU : `fetch` est injecté, et `fetch` global échoue pour tout le fichier — un
 * appel payant réel ferait tomber l'épreuve au lieu de passer en silence.
 *
 *   node --experimental-strip-types --test src/malica/lecture/zones-par-ia.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { FieldCitation, PageToken } from "@malica/socle/ports/malica";

import { avecOrientation, quartiers } from "../../photo-d-essai.ts";
import { champsLusParIa } from "../../scan/analyse.ts";
import type { AppelApi } from "../appel-local.ts";

import type { Usage } from "./depense.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { drapeauxLusParIa } from "./read-piece.ts";
import { avecLesLecturesDeLIa } from "./relecture.ts";
import {
  AGENT_DES_ZONES,
  CONSIGNE_DES_ZONES,
  corpsDeLaRequete,
  decoupe,
  lecteurDeZonesDeLaChaine,
  lecturesDeLaReponse,
  lireDesZones,
  lireLaChaineDesZones,
  ROLE_DES_ZONES,
} from "./zones-par-ia.ts";

const fetchReel = globalThis.fetch;
before(() => {
  globalThis.fetch = () => Promise.reject(new Error("réseau interdit dans l'épreuve"));
});
after(() => {
  globalThis.fetch = fetchReel;
});

const unePage = (): Uint8Array => {
  const toile = createCanvas(400, 200);
  const ctx = toile.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 400, 200);
  ctx.fillStyle = "#000";
  ctx.font = "20px sans-serif";
  ctx.fillText("1 234,500", 40, 60);
  return new Uint8Array(toile.toBuffer("image/png"));
};

const reponseDeClaude = (texte: string) =>
  new Response(
    JSON.stringify({
      content: [{ type: "text", text: texte }],
      stop_reason: "end_turn",
      usage: { input_tokens: 120, output_tokens: 18 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

/* Une réponse arrêtée à la borne de sortie : le JSON se referme, et il manque la fin. */
describe("une réponse coupée est une panne, jamais une réponse", () => {
  const coupee = '{"zones":[{"n":1,"texte":"451';
  const reponses = {
    anthropic: {
      content: [{ type: "text", text: coupee }],
      stop_reason: "max_tokens",
      usage: { input_tokens: 10, output_tokens: 5 },
    },
    gemini: {
      candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: coupee }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
    },
    openai: {
      choices: [{ message: { content: coupee }, finish_reason: "length" }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    },
  } as const;
  const rendre = (corps: unknown) =>
    (() => Promise.resolve(new Response(JSON.stringify(corps), { status: 200 }))) as typeof fetch;

  for (const [protocole, corps] of Object.entries(reponses)) {
    it(`zones, protocole ${protocole}`, async () => {
      const avant = globalThis.fetch;
      globalThis.fetch = rendre(corps);
      const payes: Usage[] = [];
      try {
        await assert.rejects(
          lireDesZones({
            image: unePage(),
            boites: [[0.1, 0.2, 0.4, 0.32]],
            protocole: protocole as keyof typeof reponses,
            url: "https://exemple.test/v1",
            acces: "cle",
            modele: "modele-d-essai",
            secret: "cle-d-essai",
            fetch: rendre(corps),
            surUsage: (u) => payes.push(u),
          }),
          /réponse coupée/u,
        );
        // Refusée, elle a coûté : sa dépense entre au journal.
        assert.deepEqual(
          payes.map((u) => [u.tokensIn, u.tokensOut]),
          [[10, 5]],
        );
      } finally {
        globalThis.fetch = avant;
      }
    });
  }
});

describe("ce qui part chez le modèle", () => {
  it("la consigne ne nomme aucun champ et ne donne aucune valeur", () => {
    assert.doesNotMatch(CONSIGNE_DES_ZONES, /total|tva|ht\b|ttc|montant|matricule|date/i);
  });

  it("le corps ne porte que la consigne et les découpes numérotées", () => {
    const corps = corpsDeLaRequete("claude-haiku-5-5", [
      new Uint8Array([1]),
      new Uint8Array([2]),
    ]) as {
      model: string;
      system: string;
      max_tokens: number;
      output_config: { effort: string };
      messages: Array<{ role: string; content: Array<{ type: string; text?: string }> }>;
    };
    assert.equal(corps.model, "claude-haiku-5-5");
    assert.equal(corps.system, CONSIGNE_DES_ZONES);
    // La réflexion du modèle se compte dans la borne : bornée court, elle coupait la réponse.
    assert.equal(corps.output_config.effort, "low");
    assert.ok(corps.max_tokens >= 8192);
    assert.equal(corps.messages.length, 1);
    const textes = corps.messages[0]!.content.filter((b) => b.type === "text").map((b) => b.text);
    assert.deepEqual(textes, ["Zone 1 :", "Zone 2 :"]);
    assert.equal(corps.messages[0]!.content.filter((b) => b.type === "image").length, 2);
  });

  it("un seul appel pour toutes les zones d'une page, et la requête relue ne dit rien d'autre", async () => {
    const corps: string[] = [];
    const faux = ((_: unknown, init?: RequestInit) => {
      corps.push(String(init?.body));
      return Promise.resolve(
        reponseDeClaude('{"zones":[{"n":1,"texte":"1 234,500"},{"n":2,"texte":null}]}'),
      );
    }) as typeof fetch;
    const { lectures, usage } = await lireDesZones({
      image: unePage(),
      boites: [
        [0.1, 0.2, 0.4, 0.32],
        [0.5, 0.5, 0.7, 0.6],
      ],
      protocole: "anthropic",
      url: "https://api.anthropic.com/v1/messages",
      acces: "cle",
      modele: "claude-haiku-5-5",
      secret: "cle-d-epreuve",
      fetch: faux,
    });
    assert.equal(corps.length, 1);
    const envoye = JSON.parse(corps[0]!) as {
      messages: Array<{ content: Array<{ type: string; text?: string }> }>;
    };
    const textes = envoye.messages[0]!.content.filter((b) => b.type === "text").map((b) => b.text);
    assert.deepEqual(textes, ["Zone 1 :", "Zone 2 :"]);
    assert.deepEqual(lectures, [{ texte: "1 234,500" }, { texte: null }]);
    assert.equal(usage.tokensIn, 120);
    assert.equal(usage.zones, 2);
  });

  it("sans boîte, rien ne part", async () => {
    const faux = (() => assert.fail("aucun appel attendu")) as typeof fetch;
    const r = await lireDesZones({
      image: unePage(),
      boites: [],
      protocole: "anthropic",
      url: "https://api.anthropic.com/v1/messages",
      acces: "cle",
      modele: "m",
      secret: "k",
      fetch: faux,
    });
    assert.deepEqual(r.lectures, []);
  });
});

describe("le format OpenAI (DeepSeek, et tout fournisseur qui le parle) : le même contenu", () => {
  it("la consigne, puis les découpes en URL de données ; la réponse JSON se lit pareil", async () => {
    const envoyes: string[] = [];
    globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), "https://api.deepseek.com/chat/completions");
      envoyes.push(String(init?.body));
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"zones":[{"n":1,"texte":"451,250"}]}' } }],
            usage: { prompt_tokens: 90, completion_tokens: 12 },
          }),
          { status: 200 },
        ),
      );
    }) as typeof fetch;
    try {
      const { lectures, usage } = await lireDesZones({
        image: unePage(),
        boites: [[0.1, 0.2, 0.4, 0.32]],
        protocole: "openai",
        url: "https://api.deepseek.com/chat/completions",
        acces: "cle",
        modele: "deepseek-flash",
        secret: "cle-d-epreuve",
      });
      assert.deepEqual(lectures, [{ texte: "451,250" }]);
      assert.equal(usage.tokensIn, 90);
      const corps = JSON.parse(envoyes[0]!) as {
        model: string;
        messages: Array<{ role: string; content: unknown }>;
      };
      assert.equal(corps.model, "deepseek-flash");
      assert.deepEqual(corps.messages[0], { role: "system", content: CONSIGNE_DES_ZONES });
      const parties = corps.messages[1]!.content as Array<{
        type: string;
        text?: string;
        image_url?: { url: string };
      }>;
      assert.deepEqual(
        parties.map((p) => p.type),
        ["text", "image_url"],
      );
      assert.equal(parties[0]!.text, "Zone 1 :");
      assert.match(parties[1]!.image_url!.url, /^data:image\/png;base64,/);
    } finally {
      globalThis.fetch = () => Promise.reject(new Error("réseau interdit dans l'épreuve"));
    }
  });
});

describe("ce qui en revient", () => {
  it("une zone absente, vide ou non textuelle vaut null : rien n'est inventé", () => {
    const r = lecturesDeLaReponse(
      '{"zones":[{"n":1,"texte":"  42  "},{"n":3,"texte":""},{"n":4,"texte":7},{"n":1,"texte":"autre"}]}',
      4,
    );
    assert.deepEqual(r, [{ texte: "42" }, { texte: null }, { texte: null }, { texte: null }]);
  });

  it("une réponse qui n'est pas du JSON lève : le lecteur branché la journalise en erreur", () => {
    assert.throws(() => lecturesDeLaReponse("je ne sais pas", 2));
  });
});

describe("la découpe", () => {
  it("garde une marge et reste dans l'image", () => {
    const d = decoupe([0, 0, 1, 1], 400, 200);
    assert.deepEqual(d, { x: 0, y: 0, l: 400, h: 200 });
    const p = decoupe([0.25, 0.4, 0.5, 0.5], 400, 200);
    assert.ok(p.x < 100 && p.y < 80 && p.x + p.l > 200 && p.y + p.h > 100);
  });
});

describe("une photo tournée par son EXIF se découpe redressée, comme le second lecteur la lit", () => {
  // Orientation 6 : la photo 200 × 100 se lit 100 × 200, vert en haut à gauche, rouge en haut à
  // droite (`une-miniature-montre-la-piece-sans-la-livrer.test.ts`). Une boîte du quart haut
  // droit, dans l'image redressée, doit découper du rouge.
  it("orientation 6", async () => {
    const photo = new Uint8Array(avecOrientation(await quartiers(), 6));
    let decoupe = "";
    const faux = ((_: unknown, init?: RequestInit) => {
      const corps = JSON.parse(String(init?.body)) as {
        messages: Array<{ content: Array<{ type: string; source?: { data: string } }> }>;
      };
      decoupe = corps.messages[0]!.content.find((b) => b.type === "image")!.source!.data;
      return Promise.resolve(reponseDeClaude('{"zones":[{"n":1,"texte":null}]}'));
    }) as typeof fetch;
    await lireDesZones({
      image: photo,
      boites: [[0.6, 0.05, 0.9, 0.2]],
      protocole: "anthropic",
      url: "https://api.anthropic.com/v1/messages",
      acces: "cle",
      modele: "m",
      secret: "k",
      fetch: faux,
    });
    const image = await loadImage(Buffer.from(decoupe, "base64"));
    const toile = createCanvas(image.width, image.height);
    const ctx = toile.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const [r, g, b] = ctx.getImageData(
      Math.floor(image.width / 2),
      Math.floor(image.height / 2),
      1,
      1,
    ).data;
    assert.ok(
      (r ?? 0) > 160 && (g ?? 0) < 100 && (b ?? 0) < 100,
      `rouge attendu, lu ${String([r, g, b])}`,
    );
  });
});

describe("le lecteur branché sur la chaîne des zones", () => {
  const maillon = (fournisseur: string, epuise = false, rang = 1) => ({
    rang,
    fournisseur,
    modele:
      fournisseur === "anthropic"
        ? "claude-haiku-5-5"
        : fournisseur === "deepseek"
          ? "deepseek-flash"
          : "gemini-3.5-flash-lite",
    periode: "mois",
    plafond: 500,
    depense: 0,
    epuise,
    protocole:
      fournisseur === "anthropic" ? "anthropic" : fournisseur === "deepseek" ? "openai" : "gemini",
    url:
      fournisseur === "anthropic"
        ? "https://api.anthropic.com/v1/messages"
        : fournisseur === "deepseek"
          ? "https://api.deepseek.com/chat/completions"
          : "https://aiplatform.eu.rep.googleapis.com/v1/projects/p/locations/eu/publishers/google/models/gemini-3.5-flash-lite:generateContent",
    acces: fournisseur === "vertex-eu" ? "gcp" : "cle",
    cle_env:
      fournisseur === "anthropic"
        ? "ANTHROPIC_API_KEY"
        : fournisseur === "deepseek"
          ? "DEEPSEEK_API_KEY"
          : null,
    delai_ms: 90000,
  });
  const api = (chaine: unknown[], journal: unknown[]): AppelApi => ({
    rpc: <T>(_: string, methode: string, args?: unknown[]) => {
      if (methode === "chaineDesZones") return Promise.resolve(chaine as T);
      if (methode === "journaliserAgent") {
        journal.push(args?.[0]);
        return Promise.resolve(null as T);
      }
      return Promise.reject(new Error(`appel inattendu : ${methode}`));
    },
    contenu: () => Promise.reject(new Error("inutile")),
  });
  const secret = () => Promise.resolve("secret-d-epreuve");
  const lu = (input: Parameters<typeof lireDesZones>[0]) =>
    Promise.resolve({
      lectures: [{ texte: "7" }],
      usage: { modele: input.modele, tokensIn: 1, tokensOut: 1, latencyMs: 1, zones: 1 },
    });

  it("tous les maillons épuisés : rien ne part", async () => {
    const journal: unknown[] = [];
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic", true), maillon("deepseek", true, 2)], journal),
      { pieceId: "p", tenantId: "t" },
      porteDEnvoi("texte_et_image"),
      (() => assert.fail("aucun appel attendu")) as never,
      secret,
    );
    assert.equal(await l(new Uint8Array(), [[0, 0, 1, 1]]), null);
    assert.equal(journal.length, 0);
  });

  it("l'organisation ne laisse pas partir d'image : aucun maillon n'est appelé, même lu", async () => {
    for (const niveau of ["aucun", "texte"]) {
      const l = lecteurDeZonesDeLaChaine(
        api([maillon("anthropic")], []),
        { pieceId: "p", tenantId: "t" },
        porteDEnvoi(niveau),
        () => assert.fail("aucun envoi attendu"),
        secret,
      );
      assert.equal(await l(new Uint8Array(), [[0, 0, 1, 1]]), null, niveau);
    }
  });

  it("Claude épuisé : Gemini, branché par la tour, lit sur Vertex avec le jeton de la machine", async () => {
    const journal: Array<Record<string, unknown>> = [];
    const appels: string[] = [];
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic", true), maillon("vertex-eu", false, 2)], journal as unknown[]),
      { pieceId: "p", tenantId: "t" },
      porteDEnvoi("texte_et_image"),
      (input) => {
        appels.push(`${input.protocole}:${input.acces}:${input.modele}:${input.secret ?? ""}`);
        return lu(input);
      },
      (acces) => Promise.resolve(acces.acces === "gcp" ? "jeton-gcp" : "cle"),
    );
    assert.deepEqual(await l(new Uint8Array(), [[0, 0, 1, 1]]), {
      lectures: [{ texte: "7" }],
      modele: "gemini-3.5-flash-lite",
    });
    assert.deepEqual(appels, ["gemini:gcp:gemini-3.5-flash-lite:jeton-gcp"]);
    assert.equal(journal[0]!["model"], "gemini-3.5-flash-lite");
  });

  it("Claude en panne : la panne se journalise, et le repli prend la main", async () => {
    const journal: Array<Record<string, unknown>> = [];
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic"), maillon("deepseek", false, 2)], journal as unknown[]),
      { pieceId: "p", tenantId: "t" },
      porteDEnvoi("texte_et_image"),
      (input) =>
        input.protocole === "anthropic" ? Promise.reject(new Error("surcharge")) : lu(input),
      secret,
    );
    assert.equal((await l(new Uint8Array(), [[0, 0, 1, 1]]))?.modele, "deepseek-flash");
    assert.deepEqual(
      journal.map((j) => `${String(j["model"])}:${String(j["status"])}`),
      ["claude-haiku-5-5:error", "deepseek-flash:ok"],
    );
  });

  it("il lit avec le modèle de la chaîne et journalise la dépense", async () => {
    const journal: Array<Record<string, unknown>> = [];
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic")], journal as unknown[]),
      { pieceId: "p", tenantId: "t" },
      porteDEnvoi("texte_et_image"),
      lu,
      secret,
    );
    assert.equal((await l(new Uint8Array(), [[0, 0, 1, 1]]))?.modele, "claude-haiku-5-5");
    assert.equal(journal.length, 1);
    assert.equal(journal[0]!["agent"], AGENT_DES_ZONES);
    assert.equal(journal[0]!["role"], ROLE_DES_ZONES);
    assert.equal(journal[0]!["status"], "ok");
  });

  it("une réponse payée et illisible garde ses jetons au journal, chez chaque fournisseur", async () => {
    const illisible = "je ne sais pas lire";
    const reponses: Record<string, unknown> = {
      anthropic: {
        content: [],
        stop_reason: "refusal",
        usage: { input_tokens: 7, output_tokens: 2 },
      },
      openai: {
        choices: [{ message: { content: "" } }],
        usage: { prompt_tokens: 7, completion_tokens: 2 },
      },
      gemini: {
        candidates: [{ content: { parts: [{ text: illisible }] } }],
        usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2 },
      },
    };
    const journal: Array<Record<string, unknown>> = [];
    const l = lecteurDeZonesDeLaChaine(
      api(
        [maillon("anthropic"), maillon("deepseek", false, 2), maillon("vertex-eu", false, 3)],
        journal as unknown[],
      ),
      { pieceId: "p", tenantId: "t" },
      porteDEnvoi("texte_et_image"),
      async (input) => {
        const repondre = (async () =>
          new Response(JSON.stringify(reponses[input.protocole]), { status: 200 })) as typeof fetch;
        // DeepSeek passe par le `fetch` global ; les deux autres prennent celui qu'on leur donne.
        const avant = globalThis.fetch;
        globalThis.fetch = repondre;
        try {
          return await lireDesZones({ ...input, fetch: repondre });
        } finally {
          globalThis.fetch = avant;
        }
      },
      secret,
    );
    assert.equal(await l(unePage(), [[0.1, 0.2, 0.4, 0.32]]), null);
    assert.deepEqual(
      journal.map((j) => [j["model"], j["status"], j["tokensIn"], j["tokensOut"]]),
      [
        ["claude-haiku-5-5", "error", 7, 2],
        ["deepseek-flash", "error", 7, 2],
        ["gemini-3.5-flash-lite", "error", 7, 2],
      ],
    );
  });

  it("toutes en panne : il rend null et journalise l'erreur", async () => {
    const journal: Array<Record<string, unknown>> = [];
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic")], journal as unknown[]),
      { pieceId: "p", tenantId: "t" },
      porteDEnvoi("texte_et_image"),
      () => Promise.reject(new Error("surcharge")),
      secret,
    );
    assert.equal(await l(new Uint8Array(), [[0, 0, 1, 1]]), null);
    assert.equal(journal[0]!["status"], "error");
  });

  it("un maillon dont l'accès ne doit pas partir vers son URL n'est jamais appelé", () => {
    const chaine = lireLaChaineDesZones([
      { ...maillon("anthropic"), cle_env: "BREVO_API_KEY" },
      { ...maillon("deepseek", false, 2), cle_env: "JWT_SECRET" },
      { ...maillon("vertex-eu"), url: "https://ailleurs.example.com/v1/x" },
      { ...maillon("vertex-eu"), protocole: "inconnu" },
      { ...maillon("deepseek"), url: "http://api.deepseek.com/chat/completions" },
      { ...maillon("deepseek", false, 2), cle_env: "IA_MISTRAL_API_KEY" },
    ]);
    assert.deepEqual(
      chaine.map((m) => `${m.fournisseur}:${m.acces.acces}`),
      ["deepseek:cle"],
    );
  });
});

describe("Gemini (generateContent) : le même contenu, sous un schéma imposé", () => {
  const reponseDeGemini = (texte: string) =>
    new Response(
      JSON.stringify({
        candidates: [
          { content: { parts: [{ text: "je réfléchis", thought: true }, { text: texte }] } },
        ],
        usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 20, thoughtsTokenCount: 40 },
      }),
      { status: 200 },
    );
  const URL_VERTEX =
    "https://aiplatform.eu.rep.googleapis.com/v1/projects/p/locations/eu/publishers/google/models/gemini-3.5-flash-lite:generateContent";

  it("la consigne, puis les découpes numérotées ; le jeton de la machine en porteur ; la réflexion comptée en sortie", async () => {
    const vus: Array<{ url: string; entetes: Record<string, string>; corps: string }> = [];
    const faux = ((url: string | URL | Request, init?: RequestInit) => {
      vus.push({
        url: String(url),
        entetes: init?.headers as Record<string, string>,
        corps: String(init?.body),
      });
      return Promise.resolve(reponseDeGemini('{"zones":[{"n":1,"texte":"451,250"}]}'));
    }) as typeof fetch;
    const { lectures, usage } = await lireDesZones({
      image: unePage(),
      boites: [[0.1, 0.2, 0.4, 0.32]],
      protocole: "gemini",
      url: URL_VERTEX,
      acces: "gcp",
      modele: "gemini-3.5-flash-lite",
      secret: "jeton-gcp",
      fetch: faux,
    });
    assert.deepEqual(lectures, [{ texte: "451,250" }]);
    assert.equal(usage.tokensIn, 300);
    assert.equal(usage.tokensOut, 60);
    assert.equal(vus[0]!.url, URL_VERTEX);
    assert.equal(vus[0]!.entetes["authorization"], "Bearer jeton-gcp");
    assert.equal(vus[0]!.entetes["x-goog-api-key"], undefined);
    const corps = JSON.parse(vus[0]!.corps) as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ parts: Array<{ text?: string; inlineData?: { mimeType: string } }> }>;
      generationConfig: {
        responseSchema: unknown;
        responseMimeType: string;
        thinkingConfig: unknown;
      };
    };
    assert.equal(corps.systemInstruction.parts[0]!.text, CONSIGNE_DES_ZONES);
    const parties = corps.contents[0]!.parts;
    assert.equal(parties[0]!.text, "Zone 1 :");
    assert.equal(parties[1]!.inlineData!.mimeType, "image/png");
    assert.equal(parties.length, 2);
    assert.equal(corps.generationConfig.responseMimeType, "application/json");
    assert.deepEqual(corps.generationConfig.thinkingConfig, { thinkingLevel: "low" });
    assert.ok(corps.generationConfig.responseSchema);
  });

  it("avec une clé : en-tête x-goog-api-key ; une erreur HTTP lève", async () => {
    const entetes: Array<Record<string, string>> = [];
    const faux = ((_: unknown, init?: RequestInit) => {
      entetes.push(init?.headers as Record<string, string>);
      return Promise.resolve(new Response("quota", { status: 429 }));
    }) as typeof fetch;
    await assert.rejects(
      lireDesZones({
        image: unePage(),
        boites: [[0.1, 0.2, 0.4, 0.32]],
        protocole: "gemini",
        url: URL_VERTEX,
        acces: "cle",
        modele: "gemini-3.5-flash-lite",
        secret: "cle",
        fetch: faux,
      }),
      /Gemini 429/,
    );
    assert.equal(entetes[0]!["x-goog-api-key"], "cle");
    assert.equal(entetes[0]!["authorization"], undefined);
  });

  it("sans accès, rien ne part", async () => {
    await assert.rejects(
      lireDesZones({
        image: unePage(),
        boites: [[0.1, 0.2, 0.4, 0.32]],
        protocole: "gemini",
        url: URL_VERTEX,
        acces: "gcp",
        modele: "gemini-3.5-flash-lite",
        secret: undefined,
        fetch: (() => assert.fail("aucun appel attendu")) as typeof fetch,
      }),
      /accès absent/,
    );
  });
});

describe("la trace de ce que l'IA a lu", () => {
  const jeton = (ordinal: number, text: string): PageToken => ({
    page: 1,
    ordinal,
    text,
    x0: 0,
    y0: 0,
    x1: 0.1,
    y1: 0.1,
    confidence: 0.9,
  });

  it("une lecture remplace le texte, met la confiance à 0 et nomme le modèle ; null ne touche à rien", () => {
    const avant = [jeton(0, "1Z34"), jeton(1, "??"), jeton(2, "TVA")];
    const apres = avecLesLecturesDeLIa(
      avant,
      [0, 1],
      [{ texte: "1234" }, { texte: null }],
      "claude-haiku-5-5",
    );
    assert.deepEqual(apres[0], {
      ...avant[0],
      text: "1234",
      confidence: 0,
      luPar: "claude-haiku-5-5",
    });
    assert.equal(apres[1], avant[1]);
    assert.equal(apres[2], avant[2]);
  });

  it("une lecture identique ne marque rien", () => {
    const avant = [jeton(0, "1234")];
    const apres = avecLesLecturesDeLIa(avant, [0], [{ texte: "1234" }], "m");
    assert.equal(apres[0], avant[0]);
  });

  it("un champ qui cite un jeton lu par l'IA porte un drapeau LU_PAR_IA, une seule fois", () => {
    const tokens = [jeton(0, "A"), { ...jeton(1, "B"), luPar: "m" }, jeton(2, "C")];
    const citations = [
      { field: "issuer", page: 1, ordinal: 0, ordinalEnd: 2 },
      { field: "issuer", page: 1, ordinal: 1 },
      { field: "total_ttc", page: 1, ordinal: 2 },
    ] as FieldCitation[];
    assert.deepEqual(drapeauxLusParIa(citations, tokens), [
      { field: "issuer", code: "LU_PAR_IA", detail: "m" },
    ]);
    assert.deepEqual(
      champsLusParIa([
        { field: "issuer", code: "LU_PAR_IA" },
        { field: "issuer", code: "LU_PAR_IA" },
        { field: "x", code: "AUTRE" },
      ]),
      ["issuer"],
    );
  });
});
