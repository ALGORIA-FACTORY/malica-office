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
      messages: Array<{ role: string; content: Array<{ type: string; text?: string }> }>;
    };
    assert.equal(corps.model, "claude-haiku-5-5");
    assert.equal(corps.system, CONSIGNE_DES_ZONES);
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
      fournisseur: "anthropic",
      modele: "claude-haiku-5-5",
      apiKey: "cle-d-epreuve",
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
      fournisseur: "anthropic",
      modele: "m",
      apiKey: "k",
      fetch: faux,
    });
    assert.deepEqual(r.lectures, []);
  });
});

describe("DeepSeek, en repli : le même contenu, au format OpenAI", () => {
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
        fournisseur: "deepseek",
        modele: "deepseek-flash",
        apiKey: "cle-d-epreuve",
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
      fournisseur: "anthropic",
      modele: "m",
      apiKey: "k",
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

describe("le lecteur branché sur la chaîne", () => {
  const maillon = (fournisseur: string, epuise = false) => ({
    rang: 1,
    fournisseur,
    modele: fournisseur === "anthropic" ? "claude-haiku-5-5" : "deepseek-x",
    role: "designation",
    periode: "mois",
    plafond: 500,
    depense: 0,
    epuise,
    modele_vision: fournisseur === "anthropic" ? "claude-haiku-5-5" : "deepseek-flash",
  });
  const api = (chaine: unknown[], journal: unknown[]): AppelApi => ({
    rpc: <T>(_: string, methode: string, args?: unknown[]) => {
      if (methode === "chaineDeDesignation") return Promise.resolve(chaine as T);
      journal.push(args?.[0]);
      return Promise.resolve(null as T);
    },
    contenu: () => Promise.reject(new Error("inutile")),
  });

  it("tous les maillons épuisés, ou sans modèle qui lise une image : rien ne part", async () => {
    const journal: unknown[] = [];
    const lire = (() => assert.fail("aucun appel attendu")) as never;
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic", true), { ...maillon("deepseek"), modele_vision: null }], journal),
      { pieceId: "p", tenantId: "t" },
      lire,
    );
    assert.equal(await l(new Uint8Array(), [[0, 0, 1, 1]]), null);
    assert.equal(journal.length, 0);
  });

  it("Claude épuisé : DeepSeek lit, avec son modèle de vision", async () => {
    const journal: Array<Record<string, unknown>> = [];
    const appels: string[] = [];
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic", true), { ...maillon("deepseek"), rang: 2 }], journal as unknown[]),
      { pieceId: "p", tenantId: "t" },
      (input) => {
        appels.push(`${input.fournisseur}:${input.modele}`);
        return Promise.resolve({
          lectures: [{ texte: "7" }],
          usage: { modele: input.modele, tokensIn: 1, tokensOut: 1, latencyMs: 1, zones: 1 },
        });
      },
    );
    assert.deepEqual(await l(new Uint8Array(), [[0, 0, 1, 1]]), {
      lectures: [{ texte: "7" }],
      modele: "deepseek-flash",
    });
    assert.deepEqual(appels, ["deepseek:deepseek-flash"]);
    assert.equal(journal[0]!["model"], "deepseek-flash");
  });

  it("Claude en panne : la panne se journalise, et DeepSeek prend la main", async () => {
    const journal: Array<Record<string, unknown>> = [];
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic"), { ...maillon("deepseek"), rang: 2 }], journal as unknown[]),
      { pieceId: "p", tenantId: "t" },
      (input) =>
        input.fournisseur === "anthropic"
          ? Promise.reject(new Error("surcharge"))
          : Promise.resolve({
              lectures: [{ texte: "7" }],
              usage: { modele: input.modele, tokensIn: 1, tokensOut: 1, latencyMs: 1, zones: 1 },
            }),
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
      (input) =>
        Promise.resolve({
          lectures: [{ texte: "12" }],
          usage: { modele: input.modele, tokensIn: 50, tokensOut: 5, latencyMs: 9, zones: 1 },
        }),
    );
    assert.deepEqual(await l(new Uint8Array(), [[0, 0, 1, 1]]), {
      lectures: [{ texte: "12" }],
      modele: "claude-haiku-5-5",
    });
    assert.equal(journal.length, 1);
    assert.equal(journal[0]!["agent"], AGENT_DES_ZONES);
    assert.equal(journal[0]!["role"], ROLE_DES_ZONES);
    assert.equal(journal[0]!["status"], "ok");
  });

  it("toutes en panne : il rend null et journalise l'erreur", async () => {
    const journal: Array<Record<string, unknown>> = [];
    const l = lecteurDeZonesDeLaChaine(
      api([maillon("anthropic")], journal as unknown[]),
      { pieceId: "p", tenantId: "t" },
      () => Promise.reject(new Error("surcharge")),
    );
    assert.equal(await l(new Uint8Array(), [[0, 0, 1, 1]]), null);
    assert.equal(journal[0]!["status"], "error");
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
