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
 * - Il ne choisit pas son modèle : la chaîne réglée par la tour le lui donne (R8), avec son
 *   budget — Claude d'abord, DeepSeek en repli. Il ne porte ni tarif ni plafond.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";

import type { AppelApi } from "../appel-local.ts";

import {
  callDeepSeek,
  type DeepSeekMessage,
  type MessageAvecImages,
  type PartieDeMessage,
} from "../conseil/deepseek.ts";

import { envoyerAClaude } from "./claude.ts";
import { lireLaChaine, type MaillonDeDesignation } from "./designation.ts";
import type { LecteurDeZonesParIa } from "./sudoku.ts";
import { DELAI_DESIGNATION_MS, parseJsonLoose } from "./vision.ts";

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
/** La sortie : un texte court par zone. La borne couvre une page de cellules. */
const SORTIE_MAX_JETONS = 2048;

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

/** Les messages pour DeepSeek (format OpenAI) : la consigne, puis chaque découpe numérotée. */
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

/**
 * Lire des zones d'une page par un modèle de vision : UN appel pour toutes les zones. Rend les
 * lectures dans l'ordre des boîtes, et ce que l'appel a coûté. Le fournisseur dit le format :
 * l'API Messages d'Anthropic, ou celle, au format OpenAI, de DeepSeek.
 */
export async function lireDesZones(input: {
  image: Uint8Array;
  boites: readonly Boite[];
  fournisseur: MaillonDeDesignation["fournisseur"];
  modele: string;
  apiKey: string | undefined;
  signal?: AbortSignal;
  /** Injectable pour les épreuves : aucune épreuve n'appelle le réseau. */
  fetch?: typeof fetch;
}): Promise<{ lectures: LectureDeZone[]; usage: UsageDesZones }> {
  if (input.boites.length === 0)
    return {
      lectures: [],
      usage: { modele: input.modele, tokensIn: null, tokensOut: null, latencyMs: 0, zones: 0 },
    };
  const decoupes = await decouper(input.image, input.boites);
  const lu =
    input.fournisseur === "anthropic"
      ? await parClaude(input, decoupes)
      : await parDeepSeek(input, decoupes);
  return {
    lectures: lecturesDeLaReponse(lu.texte, input.boites.length),
    usage: { ...lu.usage, modele: input.modele, zones: input.boites.length },
  };
}

type Lu = {
  texte: string;
  usage: Pick<UsageDesZones, "tokensIn" | "tokensOut" | "latencyMs">;
};

async function parClaude(
  input: Parameters<typeof lireDesZones>[0],
  decoupes: readonly Uint8Array[],
): Promise<Lu> {
  const { reponse, latencyMs } = await envoyerAClaude<{
    content?: Array<{ type?: string; text?: string }>;
    stop_reason?: string;
    usage?: { input_tokens?: number; output_tokens?: number };
  }>({
    apiKey: input.apiKey,
    corps: corpsDeLaRequete(input.modele, decoupes),
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.fetch ? { fetch: input.fetch } : {}),
  });
  return {
    texte: (reponse.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join(""),
    usage: {
      tokensIn: reponse.usage?.input_tokens ?? null,
      tokensOut: reponse.usage?.output_tokens ?? null,
      latencyMs,
    },
  };
}

async function parDeepSeek(
  input: Parameters<typeof lireDesZones>[0],
  decoupes: readonly Uint8Array[],
): Promise<Lu> {
  const cle = input.apiKey?.trim();
  if (!cle) throw new Error("DEEPSEEK_API_KEY absente");
  const r = await callDeepSeek({
    apiKey: cle,
    role: "chat",
    model: input.modele,
    messages: messagesPourDeepSeek(decoupes),
    format: "json",
    ...(input.signal ? { signal: input.signal } : {}),
  });
  return {
    texte: r.answer,
    usage: { tokensIn: r.tokensIn, tokensOut: r.tokensOut, latencyMs: r.latencyMs },
  };
}

/** L'organe au journal : une ligne par appel, à son tarif (`agents_run_log`). */
export const AGENT_DES_ZONES = "malica.lecture.zones";
/** Le rôle tarifé : une lecture d'image, comme le relevé (`agents.model_pricing`). */
export const ROLE_DES_ZONES = "vision";

/** La clé de chaque fournisseur, lue dans l'environnement du serveur. */
const CLE_DU_FOURNISSEUR: Readonly<Record<MaillonDeDesignation["fournisseur"], string>> = {
  anthropic: "ANTHROPIC_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

/**
 * Le lecteur de zones BRANCHÉ : les maillons de la chaîne réglée par la tour
 * (`plateforme.reglages_designation`), dans l'ordre — Claude, puis DeepSeek —, chacun avec le
 * modèle de son fournisseur qui lit les images (`modele_vision`, déduit du tarif par la base),
 * tant que son budget n'est pas épuisé ; la dépense des zones compte sur ce même budget, celui du
 * fournisseur. Un maillon en panne passe la main au suivant. Chaque appel se journalise. Il ne
 * lève jamais : sans maillon, sans clé, toutes pannes, il rend `null` et la lecture continue
 * comme avant.
 */
export function lecteurDeZonesDeLaChaine(
  api: AppelApi,
  piece: { readonly pieceId: string; readonly tenantId: string },
  lire: typeof lireDesZones = lireDesZones,
): LecteurDeZonesParIa {
  const journaliser = (
    modele: string,
    status: "ok" | "error",
    usage: Pick<UsageDesZones, "latencyMs" | "tokensIn" | "tokensOut">,
    erreur: string | null,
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
    let chaine: MaillonDeDesignation[];
    try {
      chaine = lireLaChaine(await api.rpc<unknown>("capture", "chaineDeDesignation", []));
    } catch (e: unknown) {
      console.error(`zones par l'IA : chaîne illisible — pièce ${piece.pieceId} : ${message(e)}`);
      return null;
    }
    for (const m of chaine) {
      if (m.epuise || !m.modeleVision) continue;
      const modele = m.modeleVision;
      const debut = Date.now();
      try {
        const { lectures, usage } = await lire({
          image,
          boites,
          fournisseur: m.fournisseur,
          modele,
          apiKey: process.env[CLE_DU_FOURNISSEUR[m.fournisseur]],
          signal: AbortSignal.timeout(DELAI_DESIGNATION_MS[m.fournisseur]),
        });
        await journaliser(modele, "ok", usage, null);
        return { lectures, modele };
      } catch (e: unknown) {
        console.error(
          `zones par l'IA : ${modele} n'a rien lu — pièce ${piece.pieceId} : ${message(e)}`,
        );
        await journaliser(
          modele,
          "error",
          { latencyMs: Date.now() - debut, tokensIn: null, tokensOut: null },
          message(e),
        );
      }
    }
    return null;
  };
}

const message = (e: unknown) =>
  e instanceof Error ? `${e.name} : ${e.message}`.slice(0, 200) : String(e);
