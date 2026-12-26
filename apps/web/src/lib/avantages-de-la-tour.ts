/**
 * Accorder un avantage depuis la tour : ce que la personne choisit, et à qui.
 *
 * Aucune règle ici : la base dit ce que chaque avantage change (l'aperçu joue le geste, puis
 * l'annule). Ce module ne fait que NOMMER la saisie et grouper les sociétés par abonnement.
 */
import type {
  AvantageDeLaTour,
  PmeDeLaTour,
  ResultatDUnAvantage,
} from "@malica/socle/ports/repositories";

import type { MessageKey } from "@/i18n";

export const GESTES_D_AVANTAGE = ["offrir", "delai", "lectures"] as const;
export type GesteDAvantage = (typeof GESTES_D_AVANTAGE)[number];

export const LIBELLE_DE_L_AVANTAGE: Record<GesteDAvantage, MessageKey> = {
  offrir: "tour.geste.offrir",
  delai: "tour.geste.delai",
  lectures: "tour.geste.lectures",
};

/** Les durées proposées d'un geste ; toute autre se donne par sa date de fin. */
export const DUREES = [
  { jours: 15 },
  { mois: 1 },
  { mois: 3 },
  { mois: 6 },
  { mois: 12 },
] as const satisfies ReadonlyArray<{ jours: number } | { mois: number }>;

export interface SaisieDAvantage {
  geste: GesteDAvantage;
  /** Le rang de la durée choisie dans `DUREES`, ou `null` : jusqu'à la date donnée. */
  duree: number | null;
  jour: string;
  offre: string;
  nombre: string;
  mois: string;
}

/** La saisie complète, dans la forme du port ; `null` tant qu'il y manque quelque chose. */
export function avantageSaisi(s: SaisieDAvantage): AvantageDeLaTour | null {
  if (s.geste === "lectures")
    return /^[1-9]\d{0,4}$/.test(s.nombre.trim()) && s.mois !== ""
      ? { geste: "lectures", nombre: Number(s.nombre), mois: s.mois }
      : null;
  if (s.geste === "delai") return s.jour ? { geste: "delai", jusqu_au: s.jour } : null;
  const duree = s.duree === null ? (s.jour ? { jusqu_au: s.jour } : null) : DUREES[s.duree];
  return duree ? { geste: "offrir", duree, offre: s.offre || null } : null;
}

/** Les abonnements des sociétés choisies, chacun une fois : deux sociétés peuvent en partager un. */
export function licencesDe(pme: readonly PmeDeLaTour[]): string[] {
  return [...new Set(pme.flatMap((p) => (p.licence_id ? [p.licence_id] : [])))];
}

/** Les abonnements d'une requête : un lot se partage, chaque part tient dans le temps d'un appel. */
const PAR_REQUETE = 100;

/** Le même appel, part après part ; les résultats se lisent comme un seul lot. */
export async function parParts(
  licences: readonly string[],
  appeler: (part: string[]) => Promise<ResultatDUnAvantage[]>,
): Promise<ResultatDUnAvantage[]> {
  const tous: ResultatDUnAvantage[] = [];
  for (let i = 0; i < licences.length; i += PAR_REQUETE)
    tous.push(...(await appeler(licences.slice(i, i + PAR_REQUETE))));
  return tous;
}

export interface EffetSurUnePme {
  pme: PmeDeLaTour;
  /** La première société choisie du même abonnement : l'effet se lit une fois, chez elle. */
  meme: PmeDeLaTour | null;
  resultat: ResultatDUnAvantage | null;
}

/** L'effet rendu par la base, en face de chaque société choisie. */
export function effetsParPme(
  pme: readonly PmeDeLaTour[],
  resultats: readonly ResultatDUnAvantage[],
): EffetSurUnePme[] {
  const parLicence = new Map(resultats.map((r) => [r.licence, r]));
  const premiere = new Map<string, PmeDeLaTour>();
  return pme.map((p) => {
    const meme = p.licence_id ? (premiere.get(p.licence_id) ?? null) : null;
    if (p.licence_id && !meme) premiere.set(p.licence_id, p);
    return { pme: p, meme, resultat: (p.licence_id && parLicence.get(p.licence_id)) || null };
  });
}
