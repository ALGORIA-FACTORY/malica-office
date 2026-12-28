/**
 * Le choix d'une personne se retient au libellé — clé déterministe.
 *
 * Décision du dirigeant (28 décembre 2026) : quand la comptabilité change la famille d'une ligne,
 * Malica retient ce choix et le propose aux prochaines lignes du même libellé, dans le même
 * dossier. La clé est le libellé réduit à ce qui ne change pas d'un mois à l'autre : sans accents,
 * sans les jetons à chiffres (numéros, dates, montants), sans les mots de date du référentiel.
 * Un libellé dont tous les mots sont généraux (« VIR RECU ») ne distingue personne : pas de clé,
 * et rien ne se retient. Les deux listes viennent de la base (`ref.socle_params`).
 *
 * Module pur : aucune base, aucun réseau.
 */
import { sansAccents } from "./frais-de-ligne.ts";

export function cleDuLibelle(
  libelle: string,
  mots: { generaux: readonly string[]; deDate: readonly string[] },
): string | null {
  const jetons = sansAccents(libelle)
    .toUpperCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((j) => j.length > 1 && !/\p{N}/u.test(j) && !mots.deDate.includes(j));
  return jetons.some((j) => !mots.generaux.includes(j)) ? jetons.join(" ") : null;
}
