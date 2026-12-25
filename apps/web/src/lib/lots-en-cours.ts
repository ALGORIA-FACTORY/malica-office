/**
 * Les lots laissés en route : l'accueil propose de les reprendre là où la personne en était.
 *
 * Gardés sur l'appareil, par personne et par société. On n'y range que des identifiants et une
 * étape : ce qu'une pièce EST (lue, envoyée, gardée, supprimée) se relit toujours dans la base,
 * et un lot dont plus rien n'attend disparaît seul. Un stockage absent (navigation privée) ne
 * bloque rien : les pièces restent dans « À lire » et la bibliothèque.
 */
import type { PieceLue } from "@malica/socle/ports/repositories";

import { estLue, etatAuBilan, type EtatAuBilan } from "@/lib/bilan-du-lot";
import type { DestinationDEnvoi } from "@/lib/envoi";
import { estUnIdentifiant } from "@/lib/identifiant";
import { DERNIERE_ETAPE } from "@/lib/lot-de-capture";

export interface LotEnCours {
  pieces: readonly string[];
  etape: number;
  /** La pièce regardée à « Vérifier ». */
  vue: string | null;
  /** Les alertes confirmées (`cleDeConfirmation`) et les pièces déjà passées à « Vérifier ». */
  confirmees: readonly string[];
  passees: readonly string[];
}

/** Au-delà, les plus anciens sortent : leurs pièces restent dans la bibliothèque. */
const PLAFOND_DE_LOTS = 5;

export const cleDesLots = (personne: string, societe: string) =>
  `malica.pme.lots.${personne}.${societe}`;

const textes = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Ce qui est rangé vient de l'appareil : on n'en lit que ce qui a la forme attendue. */
function lotLu(v: unknown): LotEnCours[] {
  if (typeof v !== "object" || v === null) return [];
  const o = v as Record<string, unknown>;
  const pieces = textes(o["pieces"]).filter(estUnIdentifiant);
  const etape = o["etape"];
  if (pieces.length === 0 || typeof etape !== "number") return [];
  if (!Number.isInteger(etape) || etape < 1 || etape > DERNIERE_ETAPE) return [];
  const vue = o["vue"];
  return [
    {
      pieces,
      etape,
      vue: typeof vue === "string" && pieces.includes(vue) ? vue : null,
      confirmees: textes(o["confirmees"]),
      passees: textes(o["passees"]),
    },
  ];
}

export function lireLesLots(cle: string): LotEnCours[] {
  try {
    const brut: unknown = JSON.parse(window.localStorage.getItem(cle) ?? "[]");
    return Array.isArray(brut) ? brut.flatMap(lotLu) : [];
  } catch {
    return [];
  }
}

function ranger(cle: string, lots: readonly LotEnCours[]): void {
  try {
    if (lots.length === 0) window.localStorage.removeItem(cle);
    else window.localStorage.setItem(cle, JSON.stringify(lots.slice(0, PLAFOND_DE_LOTS)));
  } catch {
    /* stockage indisponible : rien ne se reprend, rien ne se perd */
  }
}

const sans = (lots: readonly LotEnCours[], ids: ReadonlySet<string>): LotEnCours[] =>
  lots.flatMap((l) => {
    const pieces = l.pieces.filter((id) => !ids.has(id));
    return pieces.length > 0 ? [{ ...l, pieces }] : [];
  });

/** Le lot courant passe en tête ; une pièce n'est que dans un lot. */
export function retenirLeLot(cle: string, lot: LotEnCours): void {
  if (lot.pieces.length === 0) return;
  ranger(cle, [lot, ...sans(lireLesLots(cle), new Set(lot.pieces))]);
}

/** Des pièces n'attendent plus ici : terminées, retirées, remplacées. */
export function oublierDesLots(cle: string, ids: readonly string[]): void {
  ranger(cle, sans(lireLesLots(cle), new Set(ids)));
}

/** Ce qu'on avait retenu de ces pièces, à la réouverture de leur lot. */
export function lotRetenu(cle: string, ids: readonly string[]): LotEnCours | null {
  return lireLesLots(cle).find((l) => l.pieces.some((id) => ids.includes(id))) ?? null;
}

export type AttenteDuLot = "en_lecture" | "a_envoyer" | "a_verifier" | "non_lues" | "a_lire";

export interface Reprise {
  pieces: readonly string[];
  etape: number;
  vue: string | null;
  attente: AttenteDuLot;
  /** Combien de pièces attendent cela. */
  nombre: number;
  /** Les pièces non lues du lot, quand la phrase parle d'autre chose : un échec ne se cache pas. */
  nonLues: number;
}

/** Plus rien à faire dans le parcours ; une pièce rendue a sa carte sur l'accueil et son geste sur sa fiche. */
const TERMINES: ReadonlySet<EtatAuBilan> = new Set([
  "envoyee",
  "envoyee_sans_date",
  "gardee",
  "retour",
]);

/** Un lot retenu, confronté à la base : ce qui reste à faire, et l'étape où cela se fait. */
export function reprisesDesLots(
  lots: readonly LotEnCours[],
  pieces: readonly PieceLue[],
  destination: DestinationDEnvoi | null,
): Reprise[] {
  const parId = new Map(pieces.map((p) => [p.id, p]));
  return lots.flatMap((l) => {
    const confirmees = new Set(l.confirmees);
    const etats = l.pieces.flatMap((id) => {
      const p = parId.get(id);
      if (!p || p.accompagne || p.jointe) return [];
      const etat = etatAuBilan(p, { destination, confirmees, restees: new Set() });
      return TERMINES.has(etat) ? [] : [{ p, etat }];
    });
    if (etats.length === 0) return [];
    const compte = (...e: EtatAuBilan[]) => etats.filter((x) => e.includes(x.etat)).length;
    const enLecture = compte("en_lecture");
    const nonLues = compte("non_lue");
    const pretes = compte("prete", "sans_date");
    const lues = etats.filter((x) => estLue(x.p)).length;
    const [attente, nombre]: [AttenteDuLot, number] =
      enLecture > 0
        ? ["en_lecture", enLecture]
        : l.etape >= 7 && pretes > 0
          ? ["a_envoyer", pretes]
          : lues > 0
            ? ["a_verifier", lues]
            : nonLues > 0
              ? ["non_lues", nonLues]
              : ["a_lire", etats.length];
    const etape =
      lues > 0 && (l.etape === 4 || (l.etape > 4 && pretes > 0))
        ? l.etape
        : enLecture + nonLues > 0
          ? 3
          : lues > 0
            ? 4
            : Math.min(l.etape, 2);
    const ids = etats.map((x) => x.p.id);
    return [
      {
        pieces: ids,
        etape,
        vue: etape === 4 && l.vue !== null && ids.includes(l.vue) ? l.vue : null,
        attente,
        nombre,
        nonLues: attente === "non_lues" ? 0 : nonLues,
      },
    ];
  });
}
