/**
 * Ce que la file du cabinet lit dans une pièce — hors de tout écran, pour
 * que plusieurs écrans le lisent pareil et qu'une épreuve le fixe.
 */
import type { EtatDeLaRevue } from "@malica/socle/etat-de-la-revue";
import type { AlerteDeLecture } from "@malica/socle/alerte-de-lecture";
import { sommeDecimale } from "@malica/socle/somme-decimale";
import { codeDuVerdict, VERDICTS_COMPTABILISABLES } from "@malica/socle/verdicts";
import {
  A_TRAITER,
  TON_CABINET,
  type StatutCabinet,
  type SuiviDEnvoi,
} from "@malica/socle/statut-d-envoi";

import type { Tone } from "@/components/malica/office-ui";
import type { MessageKey } from "@/i18n";
import { FEU_DU_TON } from "@/lib/statut";

/** Le feu d'un statut du cabinet : ambre à vous, bleu chez le client, vert pris en charge. */
export function feuDuStatut(statut: StatutCabinet): Tone {
  return FEU_DU_TON[TON_CABINET[statut]];
}

/**
 * Le montant que la file montre d'une pièce : la somme des débits de son
 * écriture ; à défaut, le TTC que la lecture a rendu (7 novembre 2026) ; à
 * défaut encore, le repli que l'appelant sait (la somme des débits de
 * l'écriture proposée, quand le lot est ouvert) ; sinon rien. Jamais
 * additionné ici : les chiffres viennent de l'API.
 */
export function montantDeLaPiece(
  p: { montant: string | null; montantLu: string | null },
  repli: string | null = null,
): string | null {
  return p.montant ?? p.montantLu ?? repli;
}

/**
 * Le montant que le titre d'une pièce ouverte dit (« ÉMETTEUR · montant »).
 *
 * Recette du 27 novembre 2026 (CAB-44) : la file disait « — » pour une pièce
 * arabe et le bandeau de retour 8 741,284 — le total BRUT de la lecture, que
 * le jugement n'avait pas retenu. Une pièce que la file connaît dit partout le
 * montant de la file ; le brut ne sert que pour une pièce que la file ne
 * montre pas (il n'y a alors rien à contredire).
 */
export function montantDuTitre(
  dansLaFile: { montant: string | null; montantLu: string | null } | null,
  totalLu: string | null | undefined,
): string | null {
  if (dansLaFile) return montantDeLaPiece(dansLaFile);
  return totalLu ? totalLu : null;
}

/**
 * Le total d'un lot : la somme des montants connus, par la même règle que la
 * colonne de chaque pièce (recette du 27 novembre 2026 : l'en-tête disait
 * « Total — » quand la pièce du lot portait 1 375,668 en colonne). `null`
 * quand aucune pièce n'a de montant : l'écran dit alors « — », il n'invente pas 0.
 */
export function totalDesPieces<P extends { montant: string | null; montantLu: string | null }>(
  pieces: readonly P[],
  repli: (p: P) => string | null = () => null,
): string | null {
  const montants = pieces
    .map((p) => montantDeLaPiece(p, repli(p)))
    .filter((m): m is string => m !== null);
  return montants.length > 0 ? sommeDecimale(montants) : null;
}

const JOUR_MS = 86_400_000;

/** L'attente d'une pièce, en jours entiers depuis son dépôt. Jamais négative. */
export function joursDAttente(createdAt: string, maintenant = Date.now()): number {
  const depuis = new Date(createdAt).getTime();
  if (!Number.isFinite(depuis)) return 0;
  return Math.max(0, Math.floor((maintenant - depuis) / JOUR_MS));
}

/**
 * Les pièces prises en charge (validées ou forcées) depuis un instant, comptées
 * à la date de la prise en charge, pas à celle de l'envoi : une pièce reçue
 * il y a trois jours et validée ce matin compte aujourd'hui. Une écriture
 * seulement proposée par le Socle n'est pas une prise en charge.
 */
export function prisesEnChargeDepuis(
  pieces: ReadonlyArray<{ suivi: SuiviDEnvoi | null }>,
  depuis: number,
): number {
  return pieces.filter((p) => {
    const s = p.suivi;
    return s?.prise != null && s.priseLe !== null && Date.parse(s.priseLe) >= depuis;
  }).length;
}

/**
 * Les filtres de la file, dans le vocabulaire du cabinet (« Malica sans
 * blocage », §2) : à traiter (reçue, vue, corrigée), retournée au client,
 * prise en charge (validée, forcée) — et, à part, les doublons probables.
 *
 * Le doublon n'est pas un statut : une pièce « à traiter » peut l'être. Le
 * filtre les rassemble pour que le cabinet les tranche d'un coup, au lieu de
 * les découvrir une à une dans la file (staging, 4 novembre 2026).
 */
export type FiltreDeLaFile = "tout" | "a_traiter" | "retournee" | "prise" | "doublons";

/** Le filtre de statut où tombe une pièce de la file. */
function filtreDuStatut(statut: StatutCabinet): "a_traiter" | "retournee" | "prise" {
  if (A_TRAITER.has(statut)) return "a_traiter";
  return statut === "retournee" ? "retournee" : "prise";
}

/** Une pièce de la file passe-t-elle ce filtre ? */
export function dansLeFiltre(
  piece: { statut: StatutCabinet; doublonDe: string | null },
  filtre: FiltreDeLaFile,
): boolean {
  if (filtre === "tout") return true;
  if (filtre === "doublons") return piece.doublonDe !== null;
  return filtreDuStatut(piece.statut) === filtre;
}

/**
 * Où en est la revue d'une pièce de chemise, tant que sa lecture ne le devance pas : une pièce que
 * le moteur n'a pas encore lue se dit « en lecture », sauf un relevé que la comptabilité a rempli
 * au crayon et qui se ferme.
 */
export function revueEnFile(p: {
  status: string;
  revue?: EtatDeLaRevue | null;
}): EtatDeLaRevue | null {
  const revue = p.revue ?? null;
  if (p.status !== "capturee") return revue;
  return revue === "a_rapprocher" || revue === "rapprochement_en_cours" ? revue : null;
}

/** Les piles de la file, dans l'ordre où le travail se fait. */
const PILES = ["demandes", "pretes", "a_completer", "retournees", "lecture", "prises"] as const;
export type PileDeLaFile = (typeof PILES)[number];

/**
 * La pile d'une pièce. « Prête » : une écriture existe, ou la dernière analyse
 * permet d'en proposer une sans réserve bloquante ; l'inscription reste jugée
 * par le serveur. Une pièce d'un doublon probable reste à compléter.
 */
export function pileDe(p: {
  statut: StatutCabinet;
  status: string;
  ecritureId: string | null;
  doublonDe: string | null;
  verdict?: string | null;
  /** Ce que la lecture doit dire : une pièce en alerte n'est jamais prête (CAB-42). */
  alerte?: AlerteDeLecture | null;
  demandeEnAttente?: "rappel" | "suppression" | null;
  sensEtabli?: boolean;
  natureAChoisir?: boolean;
  deviseAConfirmer?: boolean;
  revue?: EtatDeLaRevue | null;
}): PileDeLaFile {
  // Une société qui attend une réponse passe avant tout, quel que soit le statut.
  if (p.demandeEnAttente) return "demandes";
  if (!A_TRAITER.has(p.statut)) return p.statut === "retournee" ? "retournees" : "prises";
  if (p.status === "capturee" && !revueEnFile(p)) return "lecture";
  if (p.doublonDe !== null) return "a_completer";
  /*
   * Une valeur que la lecture n'a pas pu prouver, ou un avoir lu comme un achat, ne se range pas
   * « prête » : le verdict « avec réserve » comptabilise, il ne dit pas que le total est juste
   * (audit du 1er décembre 2026, CAB-42).
   */
  if (p.alerte) return "a_completer";
  const code = codeDuVerdict(p.verdict);
  const jugeeBonne = code !== null && VERDICTS_COMPTABILISABLES.has(code);
  /*
   * « Prête » est une promesse : une écriture s'inscrit d'un geste. Une pièce
   * dont ni le dirigeant ni la lecture n'ont dit le sens attend Achat / Vente ;
   * un achat dont la nature est inconnue attend son compte ;
   * une pièce dont rien ne prouve la devise attend qu'on la dise ;
   * une écriture ancienne que le dernier jugement met en anomalie se revoit.
   */
  const pret = p.ecritureId
    ? code === null || jugeeBonne
    : jugeeBonne && p.sensEtabli !== false && !p.natureAChoisir && !p.deviseAConfirmer;
  return pret ? "pretes" : "a_completer";
}

/** Une pile se lit par client et par fournisseur, les plus gros groupes d'abord. */
export function groupesDeLaPile<
  T extends { tenantId: string; clientName: string; tiers: string | null },
>(pieces: readonly T[]): Array<{ cle: string; client: string; tiers: string | null; pieces: T[] }> {
  const groupes = new Map<
    string,
    { cle: string; client: string; tiers: string | null; pieces: T[] }
  >();
  for (const p of pieces) {
    const cle = `${p.tenantId}|${(p.tiers ?? "").trim().toLocaleLowerCase("fr")}`;
    const g = groupes.get(cle) ?? { cle, client: p.clientName, tiers: p.tiers, pieces: [] };
    g.pieces.push(p);
    groupes.set(cle, g);
  }
  return [...groupes.values()].sort((a, b) => b.pieces.length - a.pieces.length);
}

/**
 * La priorité d'une pièce sur Aujourd'hui (maquette du 13 décembre 2026) : ce que la
 * comptabilité doit en faire. Lue de la pile, jamais d'un autre calcul ; une pièce prise en
 * charge n'attend plus rien (`null`) et ne s'affiche plus dans la journée.
 *
 * - « demande » : la société demande de rendre ou de supprimer la pièce ;
 * - « complement » : la pièce est retournée, le complément est attendu de la société ;
 * - « doublon » : elle répète une pièce arrivée avant ;
 * - « doute » : la lecture ou le sens doit être tranché avant l'écriture ;
 * - « nouvelle » : arrivée, lue ou en lecture, rien ne la retient.
 */
export const PRIORITES = ["nouvelle", "doute", "doublon", "complement", "demande"] as const;
export type PrioriteDeLaPiece = (typeof PRIORITES)[number];

export function prioriteDe(p: Parameters<typeof pileDe>[0]): PrioriteDeLaPiece | null {
  const pile = pileDe(p);
  if (pile === "prises") return null;
  if (pile === "demandes") return "demande";
  if (pile === "retournees") return "complement";
  if (pile === "a_completer") return p.doublonDe !== null ? "doublon" : "doute";
  return "nouvelle";
}

/** La pièce est-elle arrivée ce jour-là (heure locale du poste) ? */
export function arriveeLeJour(envoyeeLe: string, jour: Date = new Date()): boolean {
  const d = new Date(envoyeeLe);
  return (
    d.getFullYear() === jour.getFullYear() &&
    d.getMonth() === jour.getMonth() &&
    d.getDate() === jour.getDate()
  );
}

/** Le mot et le ton de chaque priorité, comme la maquette les montre. */
export const MOT_DE_LA_PRIORITE: Record<PrioriteDeLaPiece, MessageKey> = {
  nouvelle: "cab.prio.nouvelle",
  doute: "cab.prio.doute",
  doublon: "cab.prio.doublon",
  complement: "cab.prio.complement",
  demande: "cab.prio.demande",
};
export const TON_DE_LA_PRIORITE: Record<PrioriteDeLaPiece, "az" | "am" | "ko" | undefined> = {
  nouvelle: "az",
  doute: "am",
  doublon: "ko",
  complement: undefined,
  demande: "am",
};
