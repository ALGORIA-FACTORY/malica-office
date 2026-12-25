/**
 * Is an expected field on the document? A field read badly is not a missing one: only a field the
 * grid knows how to announce, and that nothing on the page announces, is said missing.
 */
import type { Noeud } from "./langage.ts";
import { juger, type Contexte, type Jugement } from "./evaluer.ts";

export type Presence =
  | "lu"
  /** Announced on the page, its value not read. */
  | "illisible"
  | "manquant"
  /** The grid holds no word that announces it. */
  | "non_cherche"
  | "sans_objet"
  | "non_evaluable";

export interface ChampAttendu {
  readonly code: string;
  /** When the field is expected; null: always. */
  readonly condition: Noeud | null;
}

export function presenceDe(
  attendu: ChampAttendu,
  contexte: Contexte,
): { presence: Presence; raisons: Jugement["raisons"] } {
  const dire = (presence: Presence, raisons: Jugement["raisons"] = []) => ({ presence, raisons });
  const { piece } = contexte;
  const lues = piece.valeurs.filter((v) => v.champ === attendu.code && v.statut !== "absent");
  if (lues.some((v) => v.valeur !== null)) return dire("lu");
  if (attendu.condition) {
    const j = juger(attendu.condition, contexte);
    if (j.issue === "non_evaluable") return dire("non_evaluable", j.raisons);
    if (j.issue !== "respectee") return dire("sans_objet");
  }
  if (lues.length > 0 || piece.annonces?.has(attendu.code)) return dire("illisible");
  const d = contexte.definitions.get(piece.grille)?.get(attendu.code);
  if (!d) throw new Error(`regle.champ_inconnu: ${piece.grille}.${attendu.code}`);
  return dire(piece.annonces === null || !d.annonce ? "non_cherche" : "manquant");
}
