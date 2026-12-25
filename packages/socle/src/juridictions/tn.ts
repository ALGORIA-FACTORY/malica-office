/**
 * Le refus d'un référentiel sans pack — R4 : « un seul moteur, N juridictions ».
 *
 * Ce fichier ne contient AUCUNE donnée réglementaire : ni taux, ni compte, ni
 * seuil, ni jour d'échéance, ni référence d'article. Tout cela vit en base
 * (`ref.jurisdiction_packs`, `ref.fiscal_obligations`, `ref.tva_rates`), versionné
 * par date d'effet. Faute de pack, on refuse de calculer plutôt que d'inventer.
 *
 * Le test `no-fiscal-literals.test.ts` interdit tout littéral fiscal sous
 * `socle/juridictions/**` : ne réintroduis rien ici.
 */
import { refusAvecValeurs } from "../refus-a-dire.ts";

/**
 * Aucun pack en vigueur pour la juridiction à la date : le plus souvent, une
 * date mal lue. Le refus se dit par sa clé, la juridiction et la date citées
 * (`refusAvecValeurs`) — la phrase française partait telle quelle à l'écran
 * (recette, pièce 042) ; `at` reste lisible pour qui le rattrape.
 */
export class PackUnavailable extends Error {
  readonly at: string;
  constructor(jurisdiction: string, at: string) {
    super(
      refusAvecValeurs("refus.referentiel.pack_absent_a_la_date", {
        juridiction: jurisdiction,
        date: at,
      }),
    );
    this.name = "PackUnavailable";
    this.at = at;
  }
}
