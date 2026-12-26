/**
 * LES ZONES PAR L'IA — lire, découpée seule, une zone que le moteur n'a pas su lire.
 *
 * ================================================================== LA DÉCISION
 *
 * 9 décembre 2026, le dirigeant : « Claude, mais pas en secours : pour lire ce que le moteur n'a
 * pas pu lire, en optimisant les jetons ». Et la règle d'ensemble :
 *
 *   le moteur échoue → le modèle lit la ZONE → le moteur vérifie ce qu'il a lu →
 *   prouvé (calcul, période, matricule) : on écrit ; sinon : affiché, « à vérifier ».
 *
 * ================================================================== CE QUI SE FAIT ICI
 *
 * Le même port que le second lecteur (`relireDesCellules`, `paddle.ts`) : une image de page et
 * des boîtes normalisées entrent, une lecture par boîte sort. Ce module découpe chaque boîte,
 * l'agrandit si elle est petite, et envoie TOUTES les découpes d'une page en UN appel à l'API
 * Messages. Une découpe de cellule coûte quelques dizaines de jetons, là où la page entière en
 * coûte mille six cents : c'est l'économie demandée.
 *
 * ================================================================== CE QUI NE SE FAIT PAS
 *
 * - Le modèle ne reçoit RIEN d'autre que les découpes : ni la page, ni le nom du champ, ni la
 *   valeur attendue, ni les autres montants. Sinon il pourrait « lire » le chiffre qui fait
 *   tomber le total juste, et la vérification du moteur ne prouverait plus rien. L'épreuve
 *   `zones-par-ia.test.ts` relit la requête envoyée pour le tenir.
 * - Il ne devine pas : une zone illisible rend `null`, et la case reste vide.
 * - Ce qu'il lit n'est jamais cru tel quel : le jeton porte `luPar`, le moteur le tient pour
 *   douteux, et seul le calcul ou un recoupement le prouve (`lecture-par-champ.ts`).
 * - Il ne choisit pas son modèle : la chaîne DES ZONES réglée par la tour le lui donne (R8), avec
 *   son fournisseur, son accès et son budget (`plateforme.reglages_zones`, 10 décembre 2026 :
 *   « quel que soit le modèle, géré par la tour, plug and play »). Il ne porte ni tarif ni
 *   plafond, ni URL ni clé : il parle trois protocoles — Messages d'Anthropic, chat/completions
 *   (DeepSeek, Mistral, OpenAI…) et generateContent de Google — et la tour dit qui parle lequel.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";

import type { AppelApi } from "../appel-local.ts";

import {
  callDeepSeek,
  type DeepSeekMessage,
  type MessageAvecImages,
  type PartieDeMessage,
} from "../conseil/deepseek.ts";

import {
  estChezGoogle,
  estUneCleDIa,
  secretDuFournisseur,
  type Acces,
} from "./acces-fournisseur.ts";
import { EFFORT, SORTIE_MAX_JETONS, envoyerAClaude } from "./claude.ts";
import { coupeEnRoute, type SurUsage, type Usage } from "./depense.ts";
import type { PorteDEnvoi } from "./envoi-externe.ts";
import type { LecteurDeZonesParIa } from "./sudoku.ts";
import { parseJsonLoose } from "./vision.ts";

/** Une boîte normalisée (0..1) dans l'image de la page : `[x0, y0, x1, y1]`. */
export type Boite = readonly [number, number, number, number];

/** Ce que le modèle a lu dans une zone : son texte, ou rien s'il ne l'a pas su lire. */
export interface LectureDeZone {
  readonly texte: string | null;
}

/** Ce qu'un appel a coûté, pour le journal (`agents_run_log`). */
export interface UsageDesZones {
  readonly modele: string;
  readonly tokensIn: number | null;
  readonly tokensOut: number | null;
  readonly latencyMs: number;
  readonly zones: number;
}

/*
 * La MARGE autour d'une boîte : le cadre de l'OCR colle à l'encre, et un chiffre rogné se lit
 * mal. Exprimée en hauteur de la boîte, pour suivre la taille de l'écriture. Ce n'est pas une
 * règle de lecture : c'est la géométrie de la découpe, comme `CHEVAUCHEMENT` des bandes.
 */
const MARGE_EN_HAUTEURS = 0.35;
/** La hauteur sous laquelle une découpe est agrandie : une ligne d'écriture lisible. */
const HAUTEUR_LISIBLE_PX = 64;
/** L'agrandissement le plus fort : au-delà, on agrandit du flou. */
const AGRANDISSEMENT_MAX = 4;

/**
 * La consigne. Elle ne nomme aucun champ et ne donne aucune valeur : le modèle transcrit ce
 * qu'il voit, et rien d'autre.
 */
export const CONSIGNE_DES_ZONES = `Tu transcris des fragments d'un document scanné. Chaque image est une petite zone découpée.
Pour chaque zone, recopie EXACTEMENT les caractères imprimés ou écrits : chiffres, lettres,
séparateurs, espaces, dans l'ordre où ils apparaissent. Ne corrige rien, ne complète rien, ne
reformule rien, ne convertis rien. Si un caractère est illisible, ou si la zone ne porte rien de
lisible, rends null pour cette zone : ne devine jamais.
Réponds STRICTEMENT en JSON : {"zones":[{"n":1,"texte":"..."},{"n":2,"texte":null}]}`;

/** La découpe d'une boîte, en pixels de l'image, marge comprise et bornée à l'image. */
export function decoupe(
  boite: Boite,
  largeur: number,
  hauteur: number,
): { x: number; y: number; l: number; h: number } {
  const [x0, y0, x1, y1] = boite;
  const marge = Math.max(0, y1 - y0) * MARGE_EN_HAUTEURS;
  const gauche = Math.max(0, Math.floor((x0 - marge * (hauteur / largeur)) * largeur));
  const haut = Math.max(0, Math.floor((y0 - marge) * hauteur));
  const droite = Math.min(largeur, Math.ceil((x1 + marge * (hauteur / largeur)) * largeur));
  const bas = Math.min(hauteur, Math.ceil((y1 + marge) * hauteur));
  return { x: gauche, y: haut, l: Math.max(1, droite - gauche), h: Math.max(1, bas - haut) };
}

/** Les découpes d'une page, en PNG, chacune agrandie jusqu'à une hauteur lisible. */
async function decouper(image: Uint8Array, boites: readonly Boite[]): Promise<Uint8Array[]> {
  const page = await loadImage(Buffer.from(image));
  return boites.map((b) => {
    const d = decoupe(b, page.width, page.height);
    const echelle = Math.min(AGRANDISSEMENT_MAX, Math.max(1, HAUTEUR_LISIBLE_PX / d.h));
    const toile = createCanvas(Math.round(d.l * echelle), Math.round(d.h * echelle));
    toile.getContext("2d").drawImage(page, d.x, d.y, d.l, d.h, 0, 0, toile.width, toile.height);
    return new Uint8Array(toile.toBuffer("image/png"));
  });
}

/** Le corps de la requête : la consigne, puis chaque découpe numérotée — rien d'autre. */
export function corpsDeLaRequete(modele: string, decoupes: readonly Uint8Array[]): unknown {
  return {
    model: modele,
    max_tokens: SORTIE_MAX_JETONS,
    // Un modèle réfléchit par défaut, et sa réflexion se compte dans la borne.
    output_config: { effort: EFFORT },
    system: CONSIGNE_DES_ZONES,
    messages: [
      {
        role: "user",
        content: decoupes.flatMap((png, i) => [
          { type: "text", text: `Zone ${String(i + 1)} :` },
          {
            type: "image",
            source: {
              type: "base64",
              media_type: "image/png",
              data: Buffer.from(png).toString("base64"),
            },
          },
        ]),
      },
    ],
  };
}

/** Les messages au format chat/completions : la consigne, puis chaque découpe numérotée. */
function messagesPourDeepSeek(
  decoupes: readonly Uint8Array[],
): [DeepSeekMessage, MessageAvecImages] {
  return [
    { role: "system", content: CONSIGNE_DES_ZONES },
    {
      role: "user",
      content: decoupes.flatMap((png, i): PartieDeMessage[] => [
        { type: "text", text: `Zone ${String(i + 1)} :` },
        {
          type: "image_url",
          image_url: { url: `data:image/png;base64,${Buffer.from(png).toString("base64")}` },
        },
      ]),
    },
  ];
}

/**
 * La réponse du modèle, zone par zone, dans l'ordre des boîtes. Une zone absente, vide ou d'un
 * autre type qu'un texte vaut `null` : rien lu. Rien n'est inventé pour combler un trou. Une
 * réponse qui n'est pas du JSON lève : c'est une panne, journalisée comme telle.
 */
export function lecturesDeLaReponse(reponse: string, nombre: number): LectureDeZone[] {
  const lu = parseJsonLoose(reponse) as { zones?: unknown } | null;
  const zones = Array.isArray(lu?.zones) ? (lu.zones as unknown[]) : [];
  const parNumero = new Map<number, string | null>();
  for (const z of zones) {
    if (typeof z !== "object" || z === null) continue;
    const { n, texte } = z as { n?: unknown; texte?: unknown };
    if (typeof n !== "number" || parNumero.has(n)) continue;
    parNumero.set(n, typeof texte === "string" && texte.trim() ? texte.trim() : null);
  }
  return Array.from({ length: nombre }, (_, i) => ({ texte: parNumero.get(i + 1) ?? null }));
}

/** Les protocoles que le serveur sait parler. Un fournisseur nouveau en choisit un dans la tour. */
export type Protocole = "anthropic" | "openai" | "gemini";

/**
 * Lire des zones d'une page par un modèle de vision : UN appel pour toutes les zones. Rend les
 * lectures dans l'ordre des boîtes, et ce que l'appel a coûté. Le protocole dit le format.
 */
export async function lireDesZones(input: {
  image: Uint8Array;
  boites: readonly Boite[];
  protocole: Protocole;
  url: string;
  acces: Acces["acces"];
  modele: string;
  /** La clé ou le jeton (`acces-fournisseur.ts`) ; absent, le maillon est en panne. */
  secret: string | undefined;
  signal?: AbortSignal;
  /** Injectable pour les épreuves : aucune épreuve n'appelle le réseau. */
  fetch?: typeof fetch;
  /** Reçoit la consommation de la réponse, qu'elle se lise ou non (`depense.ts`). */
  surUsage?: SurUsage;
}): Promise<{ lectures: LectureDeZone[]; usage: UsageDesZones }> {
  if (input.boites.length === 0)
    return {
      lectures: [],
      usage: { modele: input.modele, tokensIn: null, tokensOut: null, latencyMs: 0, zones: 0 },
    };
  const decoupes = await decouper(input.image, input.boites);
  const lu =
    input.protocole === "anthropic"
      ? await parClaude(input, decoupes)
      : input.protocole === "openai"
        ? await parChatCompletions(input, decoupes)
        : await parGemini(input, decoupes);
  return {
    lectures: lecturesDeLaReponse(lu.texte, input.boites.length),
    usage: { ...lu.usage, modele: input.modele, zones: input.boites.length },
  };
}

/**
 * Une réponse arrêtée par la borne de sortie n'est pas une réponse : son JSON se referme tout seul
 * (`parseJsonLoose`), et la dernière zone garde un montant tronqué. C'est une panne nommée, que la
 * chaîne journalise avant de passer au maillon suivant.
 */
function refuserUneReponseCoupee(coupee: boolean, modele: string): void {
  if (coupee) throw new Error(`réponse coupée à la borne de sortie (${modele})`);
}

interface ReponseDeClaude {
  content?: Array<{ type?: string; text?: string }>;
  stop_reason?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

const usageDeClaude = ({ usage }: ReponseDeClaude) => ({
  tokensIn: usage?.input_tokens ?? null,
  tokensOut: usage?.output_tokens ?? null,
});

type Lu = {
  texte: string;
  usage: Pick<UsageDesZones, "tokensIn" | "tokensOut" | "latencyMs">;
};

async function parClaude(
  input: Parameters<typeof lireDesZones>[0],
  decoupes: readonly Uint8Array[],
): Promise<Lu> {
  const { reponse, latencyMs } = await envoyerAClaude<ReponseDeClaude>({
    apiKey: input.secret,
    corps: corpsDeLaRequete(input.modele, decoupes),
    url: input.url,
    surReponse: (r) => input.surUsage?.(usageDeClaude(r)),
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.fetch ? { fetch: input.fetch } : {}),
  });
  refuserUneReponseCoupee(reponse.stop_reason === "max_tokens", input.modele);
  return {
    texte: (reponse.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join(""),
    usage: { ...usageDeClaude(reponse), latencyMs },
  };
}

/** Le format chat/completions : DeepSeek, et tout fournisseur qui le parle. */
async function parChatCompletions(
  input: Parameters<typeof lireDesZones>[0],
  decoupes: readonly Uint8Array[],
): Promise<Lu> {
  const cle = input.secret?.trim();
  if (!cle) throw new Error(`accès absent pour ${input.url}`);
  const r = await callDeepSeek({
    apiKey: cle,
    role: "chat",
    model: input.modele,
    url: input.url,
    messages: messagesPourDeepSeek(decoupes),
    format: "json",
    ...(input.surUsage ? { surUsage: input.surUsage } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });
  refuserUneReponseCoupee(r.coupee === true, input.modele);
  return {
    texte: r.answer,
    usage: { tokensIn: r.tokensIn, tokensOut: r.tokensOut, latencyMs: r.latencyMs },
  };
}

/*
 * Le schéma de la réponse, imposé à Gemini : sans lui, la mesure du 10 décembre 2026 a vu des
 * réponses tronquées en JSON invalide. Le même contenu que la consigne demande.
 */
const SCHEMA_DES_ZONES = {
  type: "OBJECT",
  required: ["zones"],
  properties: {
    zones: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["n", "texte"],
        properties: { n: { type: "INTEGER" }, texte: { type: "STRING", nullable: true } },
      },
    },
  },
} as const;

/*
 * La configuration MESURÉE le 10 décembre 2026 (banc des replis, 1 043 zones fictives, Gemini 3.5
 * Flash-Lite : 99,3 % justes, 0 panne) : réflexion basse, et une sortie large, parce que la
 * réflexion compte dans `maxOutputTokens` — à 2 048 sans réglage, des réponses tronquées.
 */
const REFLEXION_GEMINI = "low";
const SORTIE_MAX_JETONS_GEMINI = 8192;

/** Le corps generateContent : la consigne, puis chaque découpe numérotée — rien d'autre. */
function corpsPourGemini(decoupes: readonly Uint8Array[]): unknown {
  return {
    systemInstruction: { parts: [{ text: CONSIGNE_DES_ZONES }] },
    contents: [
      {
        role: "user",
        parts: decoupes.flatMap((png, i) => [
          { text: `Zone ${String(i + 1)} :` },
          { inlineData: { mimeType: "image/png", data: Buffer.from(png).toString("base64") } },
        ]),
      },
    ],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: SORTIE_MAX_JETONS_GEMINI,
      responseMimeType: "application/json",
      responseSchema: SCHEMA_DES_ZONES,
      thinkingConfig: { thinkingLevel: REFLEXION_GEMINI },
    },
  };
}

/** generateContent de Google (Vertex AI, ou l'API Gemini avec une clé). */
async function parGemini(
  input: Parameters<typeof lireDesZones>[0],
  decoupes: readonly Uint8Array[],
): Promise<Lu> {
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
    body: JSON.stringify(corpsPourGemini(decoupes)),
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
  refuserUneReponseCoupee(r.candidates?.[0]?.finishReason === "MAX_TOKENS", input.modele);
  return {
    texte: (r.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join(""),
    usage: { ...usage, latencyMs: Date.now() - debut },
  };
}

/** L'organe au journal : une ligne par appel, à son tarif (`agents_run_log`). */
export const AGENT_DES_ZONES = "malica.lecture.zones";
/** Le rôle tarifé : une lecture d'image, comme le relevé (`agents.model_pricing`). */
export const ROLE_DES_ZONES = "vision";

/** Un maillon de la chaîne des zones, tel que la base le sert (`app.chaine_des_zones`). */
export interface MaillonDesZones {
  readonly rang: number;
  readonly fournisseur: string;
  readonly modele: string;
  readonly epuise: boolean;
  readonly protocole: Protocole;
  readonly url: string;
  readonly acces: Acces;
  readonly delaiMs: number;
}

const PROTOCOLES: readonly Protocole[] = ["anthropic", "openai", "gemini"];

/**
 * La chaîne des zones, relue maillon par maillon. Un maillon mal formé, d'un protocole que le
 * serveur ne parle pas, ou dont l'accès ne doit pas partir vers son URL (une clé qui n'est pas
 * une clé d'IA, un jeton GCP hors de Google) est écarté et dit : jamais appelé.
 */
export function lireLaChaineDesZones(brute: unknown): MaillonDesZones[] {
  if (!Array.isArray(brute)) throw new Error("chaîne des zones illisible");
  const chaine: MaillonDesZones[] = [];
  for (const x of brute as Array<Record<string, unknown>>) {
    const protocole = PROTOCOLES.find((p) => p === x["protocole"]);
    const { rang, fournisseur, modele, url, cle_env: cleEnv, delai_ms: delaiMs } = x;
    const acces: Acces | null =
      x["acces"] === "cle" && typeof cleEnv === "string" && estUneCleDIa(cleEnv)
        ? { acces: "cle", cleEnv }
        : x["acces"] === "gcp" && typeof url === "string" && estChezGoogle(url)
          ? { acces: "gcp" }
          : null;
    if (
      !protocole ||
      !acces ||
      typeof rang !== "number" ||
      typeof fournisseur !== "string" ||
      typeof modele !== "string" ||
      typeof url !== "string" ||
      !url.startsWith("https://") ||
      typeof delaiMs !== "number" ||
      delaiMs <= 0
    ) {
      console.error(
        `zones par l'IA : maillon écarté (${String(fournisseur)}, ${String(modele)}) : réglage invalide`,
      );
      continue;
    }
    chaine.push({
      rang,
      fournisseur,
      modele,
      epuise: x["epuise"] === true,
      protocole,
      url,
      acces,
      delaiMs,
    });
  }
  return chaine.sort((a, b) => a.rang - b.rang);
}

/**
 * Le lecteur de zones BRANCHÉ : les maillons de la chaîne des zones réglée par la tour
 * (`plateforme.reglages_zones`), dans l'ordre, chacun chez son fournisseur, avec son accès et
 * son délai, tant que la dépense de son fournisseur n'atteint pas son plafond. Un maillon en
 * panne passe la main au suivant. Chaque appel se journalise. Il ne lève jamais : sans maillon,
 * sans accès, toutes pannes, il rend `null` et la lecture continue comme avant.
 */
export function lecteurDeZonesDeLaChaine(
  api: AppelApi,
  piece: { readonly pieceId: string; readonly tenantId: string },
  envoi: PorteDEnvoi,
  lire: typeof lireDesZones = lireDesZones,
  secret: typeof secretDuFournisseur = secretDuFournisseur,
): LecteurDeZonesParIa {
  const journaliser = (
    modele: string,
    status: "ok" | "error",
    usage: Pick<UsageDesZones, "latencyMs" | "tokensIn" | "tokensOut">,
    erreur: string | null,
    coupe = false,
  ) =>
    api
      .rpc<string | null>("capture", "journaliserAgent", [
        {
          tenantId: piece.tenantId,
          agent: AGENT_DES_ZONES,
          model: modele,
          role: ROLE_DES_ZONES,
          status,
          latencyMs: usage.latencyMs,
          tokensIn: usage.tokensIn,
          tokensOut: usage.tokensOut,
          pieceId: piece.pieceId,
          erreur,
          coupe,
        },
      ])
      .catch((e: unknown) => {
        // Fort : une dépense non mesurée est une dépense sans plafond.
        console.error(
          `coût NON journalisé — agent ${AGENT_DES_ZONES}, modèle ${modele} : ${
            e instanceof Error ? e.message.slice(0, 200) : String(e)
          }`,
        );
      });
  return async (image, boites) => {
    // Des pixels de la pièce : l'organisation doit les laisser partir (`envoi-externe.ts`).
    if (!envoi.permet("image")) return null;
    let chaine: MaillonDesZones[];
    try {
      chaine = lireLaChaineDesZones(await api.rpc<unknown>("capture", "chaineDesZones", []));
    } catch (e: unknown) {
      console.error(`zones par l'IA : chaîne illisible — pièce ${piece.pieceId} : ${message(e)}`);
      return null;
    }
    for (const m of chaine) {
      if (m.epuise) continue;
      const debut = Date.now();
      let paye: Usage = { tokensIn: null, tokensOut: null };
      try {
        const cle = await secret(m.acces, m.url);
        const { lectures, usage } = await envoi.envoyer("image", () =>
          lire({
            image,
            boites,
            protocole: m.protocole,
            url: m.url,
            acces: m.acces.acces,
            modele: m.modele,
            secret: cle,
            signal: AbortSignal.timeout(m.delaiMs),
            surUsage: (u) => (paye = u),
          }),
        );
        await journaliser(m.modele, "ok", usage, null);
        return { lectures, modele: m.modele };
      } catch (e: unknown) {
        console.error(
          `zones par l'IA : ${m.modele} n'a rien lu — pièce ${piece.pieceId} : ${message(e)}`,
        );
        await journaliser(
          m.modele,
          "error",
          { ...paye, latencyMs: Date.now() - debut },
          message(e),
          coupeEnRoute(e),
        );
      }
    }
    return null;
  };
}

const message = (e: unknown) =>
  e instanceof Error ? `${e.name} : ${e.message}`.slice(0, 200) : String(e);
