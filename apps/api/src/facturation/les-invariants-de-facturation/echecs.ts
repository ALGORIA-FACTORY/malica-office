/**
 * La liste des échecs connus : ce que la facturation ne tient pas encore, nommé, avec le lot qui
 * le corrige. Le test la lit (`echecs-connus.json`) et exige trois choses :
 *
 *  - un cas en échec qui n'est pas dans la liste est un échec du test ;
 *  - un cas de la liste qui passe (tous ses invariants) est un échec du test : la correction est
 *    arrivée, la liste doit perdre cette ligne ;
 *  - un cas de la liste qui échoue sur un invariant que sa ligne ne déclare pas est un échec du
 *    test : une régression ne se cache pas derrière un défaut connu.
 *
 * Une ligne choisit ses cas par `selecteur` : chaque clé est comparée à l'attribut du même nom
 * (`famille`, `variante`, `payeur`, `avant_grille`…), une valeur ou une liste de valeurs. `quand`
 * restreint la ligne à une base qui porte (ou ne porte pas) une migration : le défaut d'une
 * montée sans facture n'est pas le même avant et après la migration qui la corrige.
 */
import { readFileSync } from "node:fs";

import type { Attributs, Invariant } from "./invariants.ts";

export type Echec = Invariant | "ERR";

export interface EntreeConnue {
  id: string;
  /** Le lot qui corrige, ou « aucun lot » avec la décision qu'il reste à prendre. */
  lot: string;
  titre: string;
  selecteur: Record<string, string | number | boolean | Array<string | number | boolean>>;
  invariants: Echec[];
  quand?: { migration: string; appliquee: boolean };
}

/** Toutes les lignes du fichier, sans filtre : la réception finale exige qu'il n'y en ait plus. */
export function lireToutesLesLignes(): EntreeConnue[] {
  const fichier = new URL("./echecs-connus.json", import.meta.url);
  return (JSON.parse(readFileSync(fichier, "utf8")) as { entrees: EntreeConnue[] }).entrees;
}

/**
 * La liste en vigueur. En mode STRICT (`INVARIANTS_STRICT=1`, la réception finale) elle est vide :
 * tout échec est un échec, aucun défaut n'est plus « connu ».
 */
export function lireLesEchecsConnus(
  migrationsAppliquees: Set<string>,
  strict = false,
): EntreeConnue[] {
  if (strict) return [];
  return lireToutesLesLignes().filter(
    (e) => !e.quand || migrationsAppliquees.has(e.quand.migration) === e.quand.appliquee,
  );
}

const correspond = (e: EntreeConnue, attributs: Attributs): boolean =>
  Object.entries(e.selecteur).every(([cle, voulu]) => {
    const valeur = attributs[cle];
    return Array.isArray(voulu) ? voulu.includes(valeur as never) : voulu === valeur;
  });

export type Statut =
  | { sorte: "ok" }
  | { sorte: "connu"; lots: string[] }
  | { sorte: "inconnu"; echecs: Echec[] }
  | { sorte: "nouveau"; echecs: Echec[]; lots: string[] }
  | { sorte: "a_retirer"; lots: string[] };

/** Range un résultat face à la liste. `echecs` : les invariants en échec, ou « ERR » si le cas a levé. */
export function classer(echecs: Echec[], attributs: Attributs, liste: EntreeConnue[]): Statut {
  const lignes = liste.filter((e) => correspond(e, attributs));
  const lots = [...new Set(lignes.map((e) => `${e.lot} (${e.id})`))];
  if (echecs.length === 0) return lignes.length ? { sorte: "a_retirer", lots } : { sorte: "ok" };
  if (lignes.length === 0) return { sorte: "inconnu", echecs };
  const permis = new Set(lignes.flatMap((e) => e.invariants));
  const nouveaux = echecs.filter((i) => !permis.has(i));
  return nouveaux.length ? { sorte: "nouveau", echecs: nouveaux, lots } : { sorte: "connu", lots };
}
