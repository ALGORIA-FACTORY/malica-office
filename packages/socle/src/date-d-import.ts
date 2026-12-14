/**
 * Une date dans le format qu'un logiciel comptable attend à l'import (13 décembre 2026) :
 * l'API l'écrit dans le fichier du lot, l'écran la montre en exemple dans l'éditeur du format.
 * Une seule écriture des cinq formats que `parametrage.formats_d_import` admet.
 */
import type { FormatDImport } from "./ports/repositories.ts";

export const FORMATS_DE_DATE = [
  "AAAAMMJJ",
  "JJMMAAAA",
  "JJ/MM/AAAA",
  "AAAA-MM-JJ",
  "JJ/MM/AA",
] as const satisfies readonly FormatDImport["formatDate"][];

/** Une date ISO (`AAAA-MM-JJ…`) dans le format donné. */
export function dateSelon(iso: string, format: FormatDImport["formatDate"]): string {
  const [a, m, j] = iso.slice(0, 10).split("-") as [string, string, string];
  switch (format) {
    case "AAAAMMJJ":
      return `${a}${m}${j}`;
    case "JJMMAAAA":
      return `${j}${m}${a}`;
    case "JJ/MM/AAAA":
      return `${j}/${m}/${a}`;
    case "AAAA-MM-JJ":
      return `${a}-${m}-${j}`;
    case "JJ/MM/AA":
      return `${j}/${m}/${a.slice(2)}`;
    default:
      throw new Error(`format de date inconnu : ${String(format satisfies never)}`);
  }
}
