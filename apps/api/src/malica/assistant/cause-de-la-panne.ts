/**
 * Nommer la cause d'une panne du conseil fiscal (AST-01).
 *
 * L'assistant répondait « La lecture a échoué côté serveur » pour TOUTE
 * exception de la chaîne `conseil_fiscal` → `conseilCite` → encodeur, et le
 * journal du serveur n'en disait guère plus : la cause réelle sur le pilote
 * reste à établir, et rien ici ne la devine. Cette fonction ne corrige rien
 * d'autre que le DIAGNOSTIC : elle range une exception dans une classe
 * connue, ou dans `autre` quand elle n'en connaît pas.
 *
 * Ce qui entre au journal est borné d'avance : la classe, une phrase fixe, le
 * statut HTTP d'un refus, le SQLSTATE, le NOM de l'erreur et le lieu d'où elle
 * part. JAMAIS son message (il peut citer une valeur du dossier ou la question
 * de la personne), jamais le corps d'une réponse du fournisseur, jamais une
 * clé ni une adresse (docs/journalisation.md).
 *
 * `diagnostic` est la seule phrase qui peut aussi sortir vers la personne : une
 * cause sans secret, ou `null` quand on ne sait pas — l'assistant dit alors
 * seulement que la lecture a échoué, sans inventer de motif.
 */

import { detailTechnique } from "../../refus.ts";
import { EncodeurEnEchec, type CauseDeLEncodeur } from "../conseil/corpus.ts";
import { JURIDICTION_ABSENTE } from "../conseil/conseil-cite.ts";

export type CauseDuConseil = CauseDeLEncodeur | "plafond_du_mois" | "juridiction_absente" | "autre";

export interface CauseNommee {
  classe: CauseDuConseil;
  /** Ce que la personne peut lire ; `null` quand la cause n'est pas connue. */
  diagnostic: string | null;
  /** La ligne du journal serveur, sans message d'erreur. */
  journal: string;
}

/** Le hint que la base pose sur le refus du plafond du mois (`conseil_budget_exiger`). */
const HINT_PLAFOND = "ia.plafond_atteint";

/** Le premier cadre de pile qui est dans le code du serveur : un lieu, aucun contenu. */
function lieuDe(e: unknown): string | null {
  if (!(e instanceof Error) || !e.stack) return null;
  const cadre = e.stack
    .split("\n")
    .slice(1)
    .find((l) => l.includes("/src/"));
  const m = cadre?.match(/\/src\/([^\s)]+:\d+):\d+/);
  return m?.[1] ?? null;
}

export function nommerLaCause(e: unknown): CauseNommee {
  if (e instanceof EncodeurEnEchec) {
    const statut = e.statut === null ? "" : ` http=${e.statut}`;
    const erreur = e.erreur === null ? "" : ` erreur=${e.erreur}`;
    return {
      classe: e.classe,
      diagnostic: e.diagnostic,
      journal: `cause=${e.classe}${statut}${erreur}`,
    };
  }
  if ((e as { hint?: unknown } | null)?.hint === HINT_PLAFOND) {
    return {
      classe: "plafond_du_mois",
      diagnostic: "plafond mensuel du conseil atteint pour ce dossier",
      journal: "cause=plafond_du_mois",
    };
  }
  if (e instanceof Error && e.message === JURIDICTION_ABSENTE) {
    return {
      classe: "juridiction_absente",
      diagnostic: "la juridiction du dossier n'est pas renseignée",
      journal: "cause=juridiction_absente",
    };
  }
  const t = detailTechnique(e);
  const lieu = lieuDe(e);
  return {
    classe: "autre",
    diagnostic: null,
    journal:
      `cause=autre erreur=${t.erreur}` +
      `${t.code_pg ? ` sqlstate=${t.code_pg}` : ""}${lieu ? ` lieu=${lieu}` : ""}`,
  };
}
