/**
 * Ce qui reste à envoyer d'un élément, en requêtes prêtes à partir.
 *
 * L'application fermée, aucun JavaScript ne tourne : c'est l'appareil qui
 * envoie. Il ne connaît ni les types de document, ni ce qui se lit, ni le
 * protocole : il exécute cette liste, dans l'ordre, et s'arrête au premier
 * refus. La règle reste donc écrite une seule fois, ici et dans les
 * adaptateurs, et l'application rejoue sans doublon ce qui n'a pas abouti.
 */
import type { NouvellePiece } from "@malica/socle/ports/repositories";

import { requeteDuDepot } from "@/verticals/malica-office/adapters/http/capture";
import { requeteDeLecture } from "@/verticals/malica-office/adapters/http/malica";
import { requeteRpc, type Requete } from "@/verticals/malica-office/adapters/http/rpc";

import { partiraSeul, type Avance, type ElementDeFile } from "./file";
import { seLit, suiviDuPas } from "./vidage";

/** L'identifiant de la pièce, inconnu tant que l'API n'a pas répondu : l'appareil le pose. */
export const PIECE_A_VENIR = "{piece}";

export interface Etape {
  /** L'état de l'élément une fois l'étape faite. */
  etat: Avance["etat"];
  /** Absente : rien à demander, l'élément est arrivé. */
  requete?: Requete;
  /** Le corps est le fichier de l'élément. */
  octets?: true;
  /** Les réponses qui disent « déjà fait » : une réponse perdue, puis rejouée. */
  dejaFait?: number[];
}

export function pieceDeLElement(e: ElementDeFile): NouvellePiece {
  return {
    tenantId: e.tenantId,
    entityId: e.entityId,
    source: e.source,
    vis: e.vis,
    idempotencyKey: e.cle,
    contentType: e.contentType,
    documentKind: e.documentKind ?? null,
    coteDeclare: e.coteDeclare ?? null,
    sourcePieceId: e.sourcePieceId ?? null,
    paiementsAttestes: e.paiementsAttestes ?? null,
    remplace: e.remplace ?? null,
  };
}

/** Vide si l'élément ne part pas seul, ou si l'on ne sait pas de quel compte il est. */
export function requetesRestantes(e: ElementDeFile): Etape[] {
  if (!partiraSeul(e) || !e.compteId) return [];
  const piece = e.pieceId ?? PIECE_A_VENIR;
  const etapes: Etape[] = [];
  if (e.etat === "a_envoyer") {
    const suivi = suiviDuPas(e, "enregistrer");
    etapes.push({
      etat: "enregistree",
      requete: requeteRpc("capture", "enregistrer", [pieceDeLElement(e)], suivi),
    });
  }
  if (e.etat === "a_envoyer" || e.etat === "enregistree") {
    etapes.push({
      etat: "deposee",
      requete: requeteDuDepot(piece, e.contentType, suiviDuPas(e, "octets")),
      octets: true,
      dejaFait: [409],
    });
  }
  etapes.push({
    etat: "lecture_demandee",
    ...(seLit(e) ? { requete: requeteDeLecture(piece, suiviDuPas(e, "lecture")) } : {}),
  });
  return etapes;
}
