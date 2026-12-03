/**
 * La base HT et la TVA d'une facture lue, telles que le calcul d'une retenue les prend.
 *
 * ================================================================== POURQUOI
 *
 * Quand la retenue à la source n'est pas lue, la personne désigne un taux dans la liste du
 * référentiel ; le montant se CALCULE (`montantDeLaRetenueChoisie`, Socle) sur HT + TVA ou sur la
 * TVA. Or une facture dont le net imprimé ne ferme pas sans retenue est « incohérente » pour le
 * moteur : il ne rend alors AUCUN montant. La base et la TVA, elles, sont imprimées : on les relit
 * sur le texte imprimé de la normalisation, jamais sur une valeur devinée.
 *
 * Un montant retenu par le moteur l'emporte ; à défaut, le texte imprimé, s'il n'a qu'UNE lecture
 * (`candidatsMontant`). Deux lectures possibles, ou aucune : la base est inconnue, et rien ne se
 * calcule. Fonction pure : la devise (décimales, séparateur) vient du référentiel, par l'appelant.
 */
import type { DeviseLue } from "@malica/socle/montant-imprime";
import type { BaseDeLaRetenue } from "@malica/socle/use-cases/retenue-au-reglement";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";

import { candidatsMontant, type ResultatNormalisation } from "./normaliser-montants.ts";

/** Un montant imprimé, en unités mineures, s'il n'a qu'une seule lecture. */
function unSeulMontant(imprime: string | null, devise: DeviseLue): number | null {
  if (imprime === null || imprime.trim() === "") return null;
  const lectures = candidatsMontant(imprime, devise);
  return lectures.length === 1 ? lectures[0]!.mineur : null;
}

export function baseDeLaRetenue(n: ResultatNormalisation, devise: DeviseLue): BaseDeLaRetenue {
  const { bases, tva } = n.montants;
  const htRetenus = bases.length > 0 && bases.every((b) => b.ht !== null);
  const htImprimes = n.imprime.bases.map((b) => unSeulMontant(b, devise));
  const ht = htRetenus
    ? bases.reduce((s, b) => s + b.ht!, 0)
    : htImprimes.length > 0 && htImprimes.every((b) => b !== null)
      ? htImprimes.reduce<number>((s, b) => s + b!, 0)
      : null;
  const tvaMineure = tva ?? unSeulMontant(n.imprime.tva, devise);
  const decimales = devise.decimales;
  return {
    ht: ht === null ? null : depuisUniteMineure(ht, decimales),
    tva: tvaMineure === null ? null : depuisUniteMineure(tvaMineure, decimales),
    decimales,
  };
}
