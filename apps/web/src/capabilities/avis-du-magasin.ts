/**
 * L'avis sur Google Play, demandé au bon moment — jamais au hasard.
 *
 * La fiche d'avis de Play (In-App Review) s'ouvre par-dessus l'application.
 * Google la montre ou non, selon un quota qu'il tient seul par personne, et ne
 * dit jamais si un avis a été laissé. Ce qui nous revient : ne la demander
 * qu'après un moment réussi, et rarement.
 *
 * Le moment réussi : une pièce vient d'arriver entière chez l'API, sa lecture
 * est demandée (`hors-ligne/vidage.ts`). La règle, ici et nulle part ailleurs :
 *
 *   · au moins PIECES_AVANT_LA_PREMIERE_DEMANDE pièces arrivées sur cet appareil ;
 *   · au moins JOURS_AVANT_LA_PREMIERE_DEMANDE jours depuis la première ;
 *   · au plus une demande tous les JOURS_ENTRE_DEUX_DEMANDES jours.
 *
 * Ce sont des réglages du produit, pas des règles du métier : ils vivent ici,
 * à côté de ce qu'ils gouvernent. Le compte reste sur l'appareil ; il ne dit
 * rien de la personne et ne part nulle part.
 */
import { CIBLE_COQUE, coque, estNatif } from "./coque";

export const PIECES_AVANT_LA_PREMIERE_DEMANDE = 5;
export const JOURS_AVANT_LA_PREMIERE_DEMANDE = 3;
export const JOURS_ENTRE_DEUX_DEMANDES = 120;

const JOUR_MS = 24 * 60 * 60 * 1000;
const CLE = "malica.avis.magasin";

export interface EtatDesAvis {
  /** Pièces arrivées depuis l'installation. */
  pieces: number;
  /** La première pièce arrivée (ms). */
  premiereLe: number | null;
  /** La dernière demande faite à Play (ms). */
  demandeLe: number | null;
}

const VIERGE: EtatDesAvis = { pieces: 0, premiereLe: null, demandeLe: null };

/** La règle seule : faut-il demander l'avis maintenant ? */
export function faudraitIlDemanderUnAvis(etat: EtatDesAvis, maintenant: number): boolean {
  if (etat.pieces < PIECES_AVANT_LA_PREMIERE_DEMANDE) return false;
  if (etat.premiereLe === null) return false;
  if (maintenant - etat.premiereLe < JOURS_AVANT_LA_PREMIERE_DEMANDE * JOUR_MS) return false;
  if (etat.demandeLe !== null && maintenant - etat.demandeLe < JOURS_ENTRE_DEUX_DEMANDES * JOUR_MS)
    return false;
  return true;
}

/** Compte une pièce arrivée ; rend l'état suivant et s'il faut demander l'avis. */
export function apresUnePieceArrivee(
  etat: EtatDesAvis,
  maintenant: number,
): { etat: EtatDesAvis; demander: boolean } {
  const compte: EtatDesAvis = {
    pieces: etat.pieces + 1,
    premiereLe: etat.premiereLe ?? maintenant,
    demandeLe: etat.demandeLe,
  };
  const demander = faudraitIlDemanderUnAvis(compte, maintenant);
  return { etat: demander ? { ...compte, demandeLe: maintenant } : compte, demander };
}

function lire(): EtatDesAvis {
  try {
    const brut = window.localStorage.getItem(CLE);
    if (!brut) return VIERGE;
    const lu = JSON.parse(brut) as Partial<EtatDesAvis>;
    return {
      pieces: typeof lu.pieces === "number" ? lu.pieces : 0,
      premiereLe: typeof lu.premiereLe === "number" ? lu.premiereLe : null,
      demandeLe: typeof lu.demandeLe === "number" ? lu.demandeLe : null,
    };
  } catch {
    return VIERGE;
  }
}

/** Le rappel de la file hors ligne : dans l'application installée seulement. */
export function noterUnePieceArrivee(): void {
  if (!CIBLE_COQUE || !estNatif()) return;
  const { etat, demander } = apresUnePieceArrivee(lire(), Date.now());
  try {
    window.localStorage.setItem(CLE, JSON.stringify(etat));
  } catch {
    // Stockage plein ou fermé : on ne demandera pas, rien d'autre ne change.
    return;
  }
  if (demander) void coque().avis.demander();
}
