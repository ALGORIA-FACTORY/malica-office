/**
 * Le lecteur Google (Document AI) à la place de Qwen : ses mots remis dans la page que le moteur
 * lit, sa limite de pages tenue avant l'envoi, sa lecture gardée seulement si elle est prouvée.
 *
 * Le réseau est remplacé par un relevé des hôtes demandés, la clé de Qwen est posée : ce qui est
 * mesuré est ce qui SERAIT parti.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { avecOrientation, quartiers } from "../../photo-d-essai.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import {
  creerLecteurGoogle,
  jetonsDeGoogle,
  leverLaSuspension,
  motsDeLaReponse,
  type MotDeGoogle,
} from "./google-docai.ts";
import { refermerLeCoupeCircuit } from "./paddle.ts";
import { secondeRetenue } from "./read-flow.ts";
import { dansLaVue } from "./token-plan.ts";
import { relever, runVisionRead } from "./vision.ts";

const mot = (texte: string, x0: number, x1: number, y0 = 0.1, y1 = 0.12): MotDeGoogle => ({
  texte,
  x0,
  y0,
  x1,
  y1,
  confiance: 0.9,
});
const textes = (mots: MotDeGoogle[]) => jetonsDeGoogle(mots, 1).map((t) => t.text);

describe("les mots de Google, en jetons du moteur", () => {
  it("recolle la ponctuation détachée, jamais deux mots séparés d'un blanc", () => {
    assert.deepEqual(
      textes([
        mot("60", 0.1, 0.12),
        mot(",", 0.12, 0.122),
        mot("500 ", 0.122, 0.15),
        mot("TND", 0.16, 0.2),
      ]),
      ["60,500", "TND"],
    );
  });

  it("ne colle jamais une lettre arabe à un chiffre, latin ou oriental", () => {
    assert.deepEqual(textes([mot("عدد", 0.2, 0.25), mot("0894", 0.15, 0.2)]), ["عدد", "0894"]);
    assert.deepEqual(textes([mot("عدد", 0.2, 0.25), mot("٠٨٩٤", 0.15, 0.2)]), ["عدد", "٠٨٩٤"]);
  });

  it("réunit les milliers d'un montant, pas deux nombres éloignés", () => {
    assert.deepEqual(textes([mot("5 ", 0.1, 0.11), mot("650,000", 0.115, 0.17)]), ["5 650,000"]);
    assert.deepEqual(textes([mot("5 ", 0.1, 0.11), mot("650,000", 0.13, 0.17)]), ["5", "650,000"]);
  });

  it("laisse un blanc entre deux mots dont les cadres se touchent", () => {
    const [a, b] = jetonsDeGoogle([mot("Total ", 0.1, 0.15), mot("TTC", 0.15, 0.19)], 1);
    assert.ok(b!.x0 - a!.x1 > 0.004);
  });

  it("situe chaque mot dans la page redressée, et garde le chemin du retour", () => {
    // Une photo penchée et prise de biais : la page redressée vers la photo.
    const versLaPhoto = [0.95, -0.12, 0.08, 0.1, 0.9, 0.02, 0.05, 0.02, 1];
    const droite = { x0: 0.3, y0: 0.4, x1: 0.36, y1: 0.42 };
    const photo = dansLaVue(droite, versLaPhoto);
    const [t] = jetonsDeGoogle([{ texte: "TOTAL", ...photo, confiance: 1 }], 2, versLaPhoto);
    assert.equal(t!.page, 2);
    assert.deepEqual(t!.versLaPhoto, versLaPhoto);
    assert.ok(Math.abs((t!.x0 + t!.x1) / 2 - 0.33) < 0.002, String((t!.x0 + t!.x1) / 2));
    assert.ok(Math.abs((t!.y0 + t!.y1) / 2 - 0.41) < 0.002, String((t!.y0 + t!.y1) / 2));
  });

  it("garde la largeur et la hauteur des mots d'une photo couchée ou retournée", () => {
    // Les quarts de tour de `_QUART` (infra/ocr/redressement.py), de la page droite vers la photo.
    const quarts = {
      un: [0, -1, 1, 1, 0, 0, 0, 0, 1],
      deux: [-1, 0, 1, 0, -1, 1, 0, 0, 1],
      trois: [0, 1, 0, -1, 0, 1, 0, 0, 1],
      // Un quart de tour, sur une photo prise un peu de biais.
      "un, de biais": [0.05, -0.95, 0.97, 0.94, 0.06, 0.01, 0.01, 0.01, 1],
    };
    const total = { x0: 0.3, y0: 0.4, x1: 0.36, y1: 0.42 };
    const montant = { x0: 0.6, y0: 0.4, x1: 0.68, y1: 0.42 };
    for (const [nom, versLaPhoto] of Object.entries(quarts)) {
      const lus = jetonsDeGoogle(
        [
          { texte: "TOTAL\n", ...dansLaVue(total, versLaPhoto), confiance: 1 },
          { texte: "60,500\n", ...dansLaVue(montant, versLaPhoto), confiance: 1 },
        ],
        1,
        versLaPhoto,
      );
      assert.deepEqual(
        lus.map((t) => t.text),
        ["TOTAL", "60,500"],
      );
      for (const [i, attendu] of [total, montant].entries())
        for (const cote of ["x0", "y0", "x1", "y1"] as const)
          assert.ok(
            Math.abs(lus[i]![cote] - attendu[cote]) < 0.008,
            `${nom}, ${cote} : ${lus[i]![cote]} pour ${attendu[cote]}`,
          );
    }
  });

  it("lit la réponse de l'API : un zéro n'y est pas écrit", () => {
    const layout = (startIndex: string | undefined, endIndex: string, x: number) => ({
      layout: {
        confidence: 0.8,
        textAnchor: { textSegments: [{ ...(startIndex ? { startIndex } : {}), endIndex }] },
        boundingPoly: {
          normalizedVertices: [{ y: 0.1 }, { x, y: 0.1 }, { x, y: 0.2 }, { y: 0.2 }],
        },
      },
    });
    assert.deepEqual(
      motsDeLaReponse({
        document: {
          text: "NET 12",
          pages: [{ tokens: [layout(undefined, "4", 0.1), layout("4", "6", 0.2)] }],
        },
      }).map((m) => [m.texte, m.x0, m.x1]),
      [
        ["NET ", 0, 0.1],
        ["12", 0, 0.2],
      ],
    );
  });
});

const GOOGLE =
  "https://eu-documentai.googleapis.com/v1/projects/1/locations/eu/processors/x:process";
const IMAGE = { dataUrl: "data:image/png;base64,AA==", mime: "image/png", cote: 1600 };
const REPONSE = {
  document: {
    text: "TOTAL",
    pages: [
      {
        tokens: [
          {
            layout: {
              confidence: 0.9,
              textAnchor: { textSegments: [{ endIndex: "5" }] },
              boundingPoly: {
                normalizedVertices: [
                  { x: 0.1, y: 0.1 },
                  { x: 0.2, y: 0.12 },
                ],
              },
            },
          },
        ],
      },
    ],
  },
};

describe("une page ne part que réservée, et Qwen ne revient pas", () => {
  const CLES = {
    OCR_URL: "http://ocr.invalid",
    QWEN_API_KEY: "cle-d-essai",
    QWEN_BASE_URL: "http://vision.invalid",
  };
  const vraiFetch = globalThis.fetch;
  const avant = new Map(Object.keys(CLES).map((c) => [c, process.env[c]]));
  let hotes: string[] = [];
  let corps: Array<{ rawDocument: { content: string; mimeType: string } }> = [];
  let reserves: number[] = [];
  let pageLocale: string[] = [];
  let statut = 200;

  beforeEach(() => {
    Object.assign(process.env, CLES);
    [hotes, corps, reserves, pageLocale, statut] = [[], [], [], [], 200];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url instanceof Request ? url.url : url));
      if (u.host === "ocr.invalid") {
        const lignes = pageLocale.map((texte, i) => ({
          texte,
          boite: [0.1, i / 10, 0.3, i / 10 + 0.02],
          confiance: 1,
        }));
        return new Response(`${JSON.stringify({ vague: 2, lignes })}\n`);
      }
      hotes.push(u.host);
      if (init?.body) corps.push(JSON.parse(String(init.body)));
      return Response.json(REPONSE, { status: statut });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = vraiFetch;
    refermerLeCoupeCircuit();
    leverLaSuspension();
    for (const [c, v] of avant)
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
  });

  const lecteur = (o: { accorde?: boolean; restantes?: number; jeton?: string | undefined } = {}) =>
    creerLecteurGoogle(
      {
        rpc: async <T>(depot: string, methode: string, args: unknown[] = []) => {
          assert.deepEqual([depot, methode], ["capture", "reserverPagesGoogle"]);
          reserves.push(args[0] as number);
          return (o.accorde ?? true) as T;
        },
      },
      { url: GOOGLE, modele: "ocr-essai", delai_ms: 1000, rang: 1, restantes: o.restantes ?? 10 },
      { jeton: async () => ("jeton" in o ? o.jeton : "jeton-d-essai") },
    );
  const lire = (google: ReturnType<typeof lecteur>, plus: object = {}, niveau = "texte_et_image") =>
    relever({ ...IMAGE, envoi: porteDEnvoi(niveau), google, ...plus });

  it("notre lecteur a lu : rien ne part, rien ne se réserve", async () => {
    pageLocale = ["ATLAS"];
    assert.equal((await lire(lecteur())).lecteur, "paddle");
    assert.deepEqual([hotes, reserves], [[], []]);
  });

  it("notre lecteur n'a rien vu : Google lit, et sa lecture reste douteuse", async () => {
    const lu = await lire(lecteur());
    assert.deepEqual(
      [lu.lecteur, lu.source, lu.tokens.map((t) => t.text)],
      ["vision", "ocr-essai", ["TOTAL"]],
    );
    assert.deepEqual([hotes, reserves], [["eu-documentai.googleapis.com"], [1]]);
  });

  it("en relecture, la page se situe dans celle de notre lecteur", async () => {
    const appui = {
      tokens: [{ page: 1, ordinal: 0, text: "ATLAS", x0: 0, y0: 0, x1: 1, y1: 1 }],
      marques: [],
    };
    assert.equal((await lire(lecteur(), { sansPaddle: true, appui })).lecteur, "google");
    // La nuit, sans la première lecture : notre lecteur la refait d'abord.
    pageLocale = ["ATLAS"];
    assert.equal((await lire(lecteur(), { sansPaddle: true })).lecteur, "google");
    // Il ne la relit pas : aucune page ne part.
    pageLocale = [];
    await assert.rejects(lire(lecteur(), { sansPaddle: true }), /page non située/);
    assert.deepEqual(reserves, [1, 1]);
  });

  it("une facture sans preuve : gardée, sa relecture évite les modèles ; sinon ils suivent", async () => {
    pageLocale = ["FACTURE", "118,000"];
    const jouer = async (gardee: boolean) => {
      const appels: string[] = [];
      const lu = await runVisionRead({
        ...IMAGE,
        envoi: porteDEnvoi("texte_et_image"),
        taxCodes: [],
        autreLecteur: { rang: 1, relire: async () => (appels.push("google"), gardee) },
        designation: {
          chaine: async () => [
            {
              rang: 1,
              fournisseur: "anthropic",
              modele: "modele-d-essai",
              role: "chat",
              periode: "mois",
              plafond: 5,
              depense: 0,
              epuise: false,
            },
          ],
          appeler: async () => {
            appels.push("modèle");
            return { answer: "{}", tokensIn: 1, tokensOut: 1, latencyMs: 1 };
          },
        },
      });
      return { appels, sansModele: lu.sansModele };
    };
    assert.deepEqual(await jouer(true), {
      appels: ["google"],
      sansModele: "arret.autre_lecteur",
    });
    assert.deepEqual(await jouer(false), {
      appels: ["google", "modèle"],
      sansModele: undefined,
    });
  });

  it("limite atteinte, ou aucun jeton : rien ne part, ni chez Google ni chez Qwen", async () => {
    for (const g of [
      lecteur({ accorde: false }),
      lecteur({ restantes: 0 }),
      lecteur({ jeton: undefined }),
    ])
      await assert.rejects(lire(g), /lecture\.page_muette/);
    // Seule la première demande est allée jusqu'à la base.
    assert.deepEqual([hotes, reserves], [[], [1]]);
  });

  it("l'organisation n'envoie pas d'image : rien ne part", async () => {
    await assert.rejects(lire(lecteur(), {}, "texte"), /lecture\.page_muette/);
    assert.deepEqual([hotes, reserves], [[], []]);
  });

  it("un accès refusé suspend le lecteur : les pages suivantes ne se comptent pas", async () => {
    statut = 403;
    await assert.rejects(lire(lecteur()), /lecture\.page_muette/);
    await assert.rejects(lire(lecteur()), /lecture\.page_muette/);
    assert.deepEqual([hotes, reserves], [["eu-documentai.googleapis.com"], [1]]);
  });

  it("une panne n'est pas rejouée : la page n'est comptée, et envoyée, qu'une fois", async () => {
    statut = 503;
    await assert.rejects(lire(lecteur()), /lecture\.page_muette/);
    assert.deepEqual([hotes, reserves], [["eu-documentai.googleapis.com"], [1]]);
  });

  it("une photo de téléphone part droite, sans son segment EXIF", async () => {
    const photo = avecOrientation(await quartiers(), 6);
    assert.ok(photo.includes("Exif"));
    await lire(lecteur(), { dataUrl: `data:image/jpeg;base64,${photo.toString("base64")}` });
    const envoyee = Buffer.from(corps[0]!.rawDocument.content, "base64");
    assert.ok(!envoyee.includes("Exif"));
    assert.equal(corps[0]!.rawDocument.mimeType, "image/jpeg");
  });
});

describe("la lecture de Google ne remplace la première que prouvée", () => {
  it("sans preuve, jamais ; avec, à qualité égale au moins", () => {
    const google = { lecteur: "google" } as const;
    assert.equal(secondeRetenue(google, false, 0, 3), false);
    assert.equal(secondeRetenue(google, true, 1, 1), true);
    assert.equal(secondeRetenue(google, true, 2, 1), false);
  });

  it("un autre lecteur garde sa règle : strictement meilleur", () => {
    const vision = { lecteur: "vision" } as const;
    assert.equal(secondeRetenue(vision, false, 1, 2), true);
    assert.equal(secondeRetenue(vision, true, 1, 1), false);
  });
});
