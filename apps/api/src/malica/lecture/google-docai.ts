/**
 * Le lecteur Google (Document AI), notre seul lecteur extérieur, quand la tour le met en marche.
 *
 * Il lit une page que notre lecteur ne suffit pas à lire, jamais la première. Mesuré le 26 décembre
 * 2026 sur 123 images fictives : 84 pièces prouvées par notre lecteur seul, 76 par Google seul, 91
 * quand Google ne relit que ce qui n'est pas prouvé et n'est gardé que si le moteur prouve.
 *
 * LA LIMITE EST EN BASE (`plateforme.reglages_lecteur_google`) : Google ne sait pas refuser une page
 * au-delà d'un nombre. Chaque page se réserve donc AVANT de partir (`reserverPagesGoogle`), et sans
 * réservation rien ne part. Pas de nouvel essai : il enverrait une page qui n'a pas été comptée.
 *
 * LES POSITIONS. Notre lecteur redresse la photo avant de la lire ; Google situe ses mots sur la
 * photo reçue. Le moteur raisonne sur des lignes droites : chaque mot est ramené dans la page
 * redressée par l'inverse de l'homographie de la première lecture (`versLaPhoto`), que ses jetons
 * gardent pour se surligner au bon endroit. Sans cette remise à plat, Google tombait à 49 preuves.
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";

import { PanneFournisseur } from "../../fabrique/travaux-execution.ts";
import type { AppelApi } from "../appel-local.ts";
import { jetonDeLaMachine } from "./acces-fournisseur.ts";
import type { SurUsage } from "./depense.ts";
import type { PageToken } from "./token-plan.ts";

/** Le lecteur en marche, tel que la base le rend (`public.lecture_google`) ; nul : arrêté. */
export interface ReglageDuLecteurGoogle {
  url: string;
  modele: string;
  delai_ms: number;
  /** Sa place parmi les trois IA de secours (`designerEnChaine`). */
  rang: number;
  /** Ce qui reste de pages ce mois-ci : de quoi choisir un chemin, jamais de quoi envoyer. */
  restantes: number;
}

export interface LecteurGoogle {
  readonly modele: string;
  readonly rang: number;
  /** Reste-t-il des pages, et Google ne nous a-t-il pas refusés depuis peu ? */
  disponible(): boolean;
  /** Réserver des pages avant de les envoyer. Faux : aucune ne part. */
  reserver(pages: number): Promise<boolean>;
  /** Lire UNE page déjà réservée. `versLaPhoto` : l'homographie de la première lecture. */
  lire(
    image: { dataUrl: string; page: number },
    versLaPhoto: readonly number[] | undefined,
    surUsage: SurUsage,
  ): Promise<PageToken[]>;
}

/** Un accès refusé suspend le lecteur : les pages suivantes ne se comptent pas pour rien. */
const SUSPENSION_MS = 15 * 60_000;
let suspenduJusqua = 0;

/** Un mot tel que Google le situe, en fractions de l'image reçue. */
export interface MotDeGoogle {
  /** Son texte, avec le blanc qui le suit : c'est ce blanc qui dit où un mot finit. */
  texte: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  confiance: number;
}

/** Ce que l'API rend d'une page, réduit à ce qu'on lui demande (`CHAMPS`). */
interface ReponseDeGoogle {
  document?: {
    text?: string;
    pages?: Array<{
      tokens?: Array<{
        layout?: {
          confidence?: number;
          textAnchor?: { textSegments?: Array<{ startIndex?: string; endIndex?: string }> };
          boundingPoly?: { normalizedVertices?: Array<{ x?: number; y?: number }> };
        };
      }>;
    }>;
  };
}
const CHAMPS = "text,pages.pageNumber,pages.tokens";

/** Les mots de la réponse, dans l'ordre de Google. */
export function motsDeLaReponse(r: ReponseDeGoogle): MotDeGoogle[] {
  const texte = r.document?.text ?? "";
  return (r.document?.pages ?? []).flatMap((p) =>
    (p.tokens ?? []).flatMap(({ layout }) => {
      const coins = layout?.boundingPoly?.normalizedVertices ?? [];
      if (coins.length === 0) return [];
      // proto3 : une coordonnée nulle et un premier indice nul ne s'écrivent pas.
      const xs = coins.map((c) => c.x ?? 0);
      const ys = coins.map((c) => c.y ?? 0);
      return [
        {
          texte: (layout?.textAnchor?.textSegments ?? [])
            .map((s) => texte.slice(Number(s.startIndex ?? 0), Number(s.endIndex ?? 0)))
            .join(""),
          x0: Math.min(...xs),
          y0: Math.min(...ys),
          x1: Math.max(...xs),
          y1: Math.max(...ys),
          confiance: layout?.confidence ?? 0,
        },
      ];
    }),
  );
}

/** L'inverse d'une homographie 3×3, ou `null` si elle n'en a pas. */
function inverse(h: readonly number[]): number[] | null {
  const [a, b, c, d, e, f, g, i, j] = h as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const m = [
    e * j - f * i,
    c * i - b * j,
    b * f - c * e,
    f * g - d * j,
    a * j - c * g,
    c * d - a * f,
    d * i - e * g,
    b * g - a * i,
    a * e - b * d,
  ];
  const k = a * m[0]! + b * m[3]! + c * m[6]!;
  return Number.isFinite(k) && Math.abs(k) > 1e-12 ? m.map((x) => x / k) : null;
}

/**
 * La boîte d'un mot dans la page redressée : ses milieux de côté sont portés, pas ses coins. La
 * boîte droite d'un mot penché ne gonfle donc pas jusqu'à mordre sur la ligne voisine.
 */
function redressee(m: MotDeGoogle, h: readonly number[]) {
  const [cx, cy] = [(m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2];
  const point = (x: number, y: number) => {
    const w = h[6]! * x + h[7]! * y + h[8]!;
    return [(h[0]! * x + h[1]! * y + h[2]!) / w, (h[3]! * x + h[4]! * y + h[5]!) / w] as const;
  };
  const [gauche, droite] = [point(m.x0, cy), point(m.x1, cy)];
  const [haut, bas] = [point(cx, m.y0), point(cx, m.y1)];
  // Une photo couchée échange les axes : la largeur du mot y vient de sa hauteur sur la photo.
  const couchee =
    Math.abs((droite[0] - gauche[0]) * (bas[1] - haut[1])) <
    Math.abs((droite[1] - gauche[1]) * (bas[0] - haut[0]));
  const [enX, enY] = couchee
    ? [
        [haut, bas],
        [gauche, droite],
      ]
    : [
        [gauche, droite],
        [haut, bas],
      ];
  const xs = enX.map((p) => p[0]);
  const ys = enY.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const LETTRE_ARABE = /[\u0621-\u064a]/;
/** Un chiffre, latin ou oriental. */
const CHIFFRE = /\p{Nd}/u;
/** Une lettre arabe et un chiffre ne font jamais un seul mot. */
const melange = (a: string, b: string): boolean =>
  (LETTRE_ARABE.test(a) && CHIFFRE.test(b)) || (CHIFFRE.test(a) && LETTRE_ARABE.test(b));

/** Deux mots de la même ligne : au moins cette part de hauteur commune… */
const HAUTEUR_COMMUNE = 0.5;
/** … et un blanc plus petit que cette part de leur hauteur. */
const BLANC_DE_LIGNE = 1.2;
/** Le blanc étroit qui sépare des milliers, en part de la hauteur de ligne. */
const BLANC_DES_MILLIERS = 0.45;
/** Le blanc rendu de chaque côté d'un mot : les cadres de Google se touchent. */
const BLANC_ENTRE_MOTS = 0.12;

/** Les mots de Google, en jetons comme le moteur les attend de notre lecteur. */
export function jetonsDeGoogle(
  mots: readonly MotDeGoogle[],
  page: number,
  versLaPhoto?: readonly number[],
): PageToken[] {
  const h = versLaPhoto?.length === 9 ? inverse(versLaPhoto) : null;
  type Mot = { text: string; x0: number; y0: number; x1: number; y1: number; confidence: number };

  // Google détache la ponctuation : elle se recolle au mot qui la précède sans blanc.
  const entiers: Mot[] = [];
  let fini = true;
  for (const m of mots) {
    const text = m.texte.trim();
    if (text) {
      const b = h ? redressee(m, h) : { x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1 };
      const p = entiers.at(-1);
      if (p && !fini && !melange(p.text.at(-1)!, text[0]!)) {
        p.text += text;
        p.x0 = Math.min(p.x0, b.x0);
        p.y0 = Math.min(p.y0, b.y0);
        p.x1 = Math.max(p.x1, b.x1);
        p.y1 = Math.max(p.y1, b.y1);
      } else entiers.push({ text, ...b, confidence: m.confiance });
    }
    fini = m.texte !== m.texte.trimEnd();
  }

  // Les morceaux de ligne : même hauteur, petit blanc, dans l'ordre de Google.
  const lignes: Mot[][] = [];
  for (const m of entiers) {
    const p = lignes.at(-1)?.at(-1);
    if (p) {
      const [hp, hm] = [p.y1 - p.y0, m.y1 - m.y0];
      const commune = Math.min(p.y1, m.y1) - Math.max(p.y0, m.y0);
      const blanc = Math.max(m.x0 - p.x1, p.x0 - m.x1);
      if (
        commune > HAUTEUR_COMMUNE * Math.min(hp, hm) &&
        blanc < BLANC_DE_LIGNE * Math.max(hp, hm)
      ) {
        lignes.at(-1)!.push(m);
        continue;
      }
    }
    lignes.push([m]);
  }

  const borne = (v: number) => Math.max(0, Math.min(1, v));
  const jetons: PageToken[] = [];
  for (const ligne of lignes) {
    const y0 = Math.min(...ligne.map((m) => m.y0));
    const y1 = Math.max(...ligne.map((m) => m.y1));
    const hauteur = y1 - y0;
    const poses: Mot[] = [];
    for (const m of ligne) {
      const p = poses.at(-1);
      if (p && m.text === ":") {
        p.text += ":";
        p.x0 = Math.min(p.x0, m.x0);
        p.x1 = Math.max(p.x1, m.x1);
      } else if (
        p &&
        /^\p{Nd}{1,3}( \p{Nd}{3})*$/u.test(p.text) &&
        /^\p{Nd}{3}[.,]\p{Nd}{2,3}$/u.test(m.text) &&
        m.x0 - p.x1 < BLANC_DES_MILLIERS * hauteur
      ) {
        p.text += ` ${m.text}`;
        p.x1 = m.x1;
      } else poses.push(m);
    }
    const blanc = BLANC_ENTRE_MOTS * hauteur;
    for (const m of poses) {
      const marge = m.x1 - m.x0 > 4 * blanc ? blanc : 0;
      jetons.push({
        page,
        ordinal: jetons.length,
        text: m.text,
        x0: borne(m.x0 + marge),
        y0: borne(y0),
        x1: borne(m.x1 - marge),
        y1: borne(y1),
        confidence: m.confidence,
        ...(h ? { versLaPhoto: versLaPhoto! } : {}),
      });
    }
  }
  return jetons;
}

/**
 * L'image à envoyer. Une photo de téléphone porte un segment EXIF : son orientation, que notre
 * lecteur applique, et parfois le lieu de la prise. Elle se redessine droite, sans ce segment ;
 * toute autre image part telle quelle.
 */
async function imageAEnvoyer(dataUrl: string): Promise<{ content: string; mimeType: string }> {
  const [, mimeType = "image/jpeg", content = ""] =
    /^data:([^;,]+)[^,]*,(.*)$/s.exec(dataUrl) ?? [];
  const debut = Buffer.from(content.slice(0, 4 * 65_536), "base64");
  if (!debut.includes("Exif\0\0")) return { content, mimeType };
  const image = await loadImage(Buffer.from(content, "base64"));
  const toile = createCanvas(image.width, image.height);
  toile.getContext("2d").drawImage(image, 0, 0);
  return { content: toile.toBuffer("image/jpeg", 95).toString("base64"), mimeType: "image/jpeg" };
}

/** Le lecteur que la base a mis en marche, sous l'identité de l'appelant. */
export function creerLecteurGoogle(
  api: Pick<AppelApi, "rpc">,
  reglage: ReglageDuLecteurGoogle,
  deps: { fetch?: typeof fetch; jeton?: (url: string) => Promise<string | undefined> } = {},
): LecteurGoogle {
  const jeton = deps.jeton ?? jetonDeLaMachine;
  return {
    modele: reglage.modele,
    rang: reglage.rang,
    disponible: () => reglage.restantes > 0 && Date.now() >= suspenduJusqua,
    async reserver(pages) {
      // Sans jeton, rien ne partirait : aucune page ne se compte.
      if (!(await jeton(reglage.url))) return false;
      return api.rpc<boolean>("capture", "reserverPagesGoogle", [pages]);
    },
    async lire(image, versLaPhoto, surUsage) {
      const secret = await jeton(reglage.url);
      if (!secret) throw new PanneFournisseur("lecture.lecteur_indisponible : Google sans jeton");
      const rawDocument = await imageAEnvoyer(image.dataUrl);
      const r = await (deps.fetch ?? fetch)(reglage.url, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ rawDocument, skipHumanReview: true, fieldMask: CHAMPS }),
        signal: AbortSignal.timeout(reglage.delai_ms),
      });
      if (!r.ok) {
        if (r.status === 401 || r.status === 403) suspenduJusqua = Date.now() + SUSPENSION_MS;
        await r.body?.cancel();
        throw new PanneFournisseur(`lecture.lecteur_indisponible : Google ${r.status}`);
      }
      const reponse = (await r.json()) as ReponseDeGoogle;
      // Document AI se paie à la page : aucun jeton de modèle à déclarer.
      surUsage({ tokensIn: null, tokensOut: null });
      return jetonsDeGoogle(motsDeLaReponse(reponse), image.page, versLaPhoto);
    },
  };
}

/** Pour les épreuves : lever la suspension d'un accès refusé. */
export function leverLaSuspension(): void {
  suspenduJusqua = 0;
}
