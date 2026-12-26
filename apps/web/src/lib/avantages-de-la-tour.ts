/**
 * Donner depuis la tour : ce que la personne choisit, et à qui.
 *
 * Aucune règle ici : la base dit ce que chaque avantage change (l'aperçu joue le geste, puis
 * l'annule). Ce module ne fait que NOMMER la saisie et grouper les sociétés par abonnement.
 */
import { plusJours, plusMois } from "@malica/socle/engines/regles-de-grille/lier";
import type {
  AvantageDeLaTour,
  EffetDUnAvantage,
  PmeDeLaTour,
  ResultatDUnAvantage,
} from "@malica/socle/ports/repositories";

import type { MessageKey } from "@/i18n";

export const GESTES_D_AVANTAGE = ["package", "offrir", "essai", "delai", "lectures"] as const;
export type GesteDAvantage = (typeof GESTES_D_AVANTAGE)[number];

/** Les raccourcis de durée ; un package garde toujours ses deux dates. */
export const MOIS_D_UN_PACKAGE = [1, 3, 6, 12] as const;
export const MOIS_GRATUITS = [1, 2, 3, 6, 12] as const;
export const JOURS_D_ESSAI = [7, 15, 30] as const;

/** Le dernier jour d'une durée en mois commencée ce jour-là. */
export function finEnMois(du: string, mois: number): string {
  return plusJours(plusMois(du, mois), -1);
}

export interface SaisieDAvantage {
  offre: string;
  du: string;
  au: string;
  /** Les mois gratuits, et les jours d'un essai. */
  mois: number;
  jours: number;
  /** Le dernier jour d'un délai de paiement. */
  delai: string;
  nombre: string;
  moisDesLectures: string;
}

/** La saisie complète, dans la forme du port ; `null` tant qu'il y manque quelque chose. */
export function avantageSaisi(geste: GesteDAvantage, s: SaisieDAvantage): AvantageDeLaTour | null {
  switch (geste) {
    case "package":
      return s.offre && s.du && s.au ? { geste, offre: s.offre, du: s.du, jusqu_au: s.au } : null;
    case "offrir":
      return s.du ? { geste, duree: { mois: s.mois }, offre: null, du: s.du } : null;
    case "essai":
      return s.offre && s.du ? { geste, offre: s.offre, du: s.du, jours: s.jours } : null;
    case "delai":
      return s.delai ? { geste, jusqu_au: s.delai } : null;
    case "lectures":
      return /^[1-9]\d{0,4}$/.test(s.nombre.trim()) && s.moisDesLectures !== ""
        ? { geste, nombre: Number(s.nombre), mois: s.moisDesLectures }
        : null;
  }
}

/** Un moment de la frise : payé, donné, ou à payer. */
export interface MomentDeLaFrise {
  ton: "paye" | "offert" | "a_payer";
  cle: MessageKey;
  dates: { du?: string; au?: string };
  offre: string;
}

/**
 * Ce qu'une durée donnée change, dans l'ordre des jours : ce qui est couvert reste, ce qui est donné
 * ne se paie pas, et payer reprend. Toutes les dates viennent de la base ; rien n'est décidé ici.
 */
export function friseDe(
  e: Extract<EffetDUnAvantage, { du: string }>,
  aujourdhui: string,
): MomentDeLaFrise[] {
  const { du, au, couvert_au: couvert, couvert_par: par, offre } = e;
  const frise: MomentDeLaFrise[] = [];
  const deja = (cle: "avant" | "inchange") => {
    if (couvert && par)
      frise.push({
        ton: par === "paye" ? "paye" : "offert",
        cle: `tour.avantage.frise.${cle}.${par}`,
        dates: { au: couvert },
        offre,
      });
  };
  if (couvert && couvert < du) deja("avant");
  const trou = couvert ? plusJours(couvert, 1) : aujourdhui;
  if (trou < du)
    frise.push({
      ton: "a_payer",
      cle: couvert ? "tour.avantage.frise.trou" : "tour.avantage.frise.trou.jusque",
      dates: { du: trou, au: plusJours(du, -1) },
      offre,
    });
  frise.push({
    ton: "offert",
    cle: e.nature === "essai" ? "tour.avantage.frise.essai" : "tour.avantage.frise.offert",
    dates: { du, au },
    offre: e.offerte ?? offre,
  });
  if (couvert && couvert >= du) deja(couvert > au ? "avant" : "inchange");
  frise.push({
    ton: "a_payer",
    cle: "tour.avantage.frise.puis",
    dates: { du: e.a_payer_le },
    offre,
  });
  return frise;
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
