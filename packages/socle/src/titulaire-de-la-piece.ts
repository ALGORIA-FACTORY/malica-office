/**
 * Une pièce est-elle au nom de la société du dossier ?
 *
 * ================================================================== POURQUOI
 *
 * Recette du 27 novembre 2026 (OCR-38) : une quittance adressée à une AUTRE société se lisait comme
 * celle du dossier — émetteur, date et montant s'affichaient, et « C'est bon » partait. Un
 * procès-verbal ou un relevé d'une autre société se rangeait de même. La règle ci-dessous est
 * déterministe (R3) : elle compare ce que la lecture a lu à la fiche du dossier ; elle ne tranche
 * aucun verdict juridique, elle dit seulement « ce n'est pas le nom de la société ».
 *
 * =================================================================== LA RÈGLE
 *
 *  - un matricule lu qui est celui du dossier (même clé, `memeMatricule`) : OUI ;
 *  - un nom lu qui est celui du dossier : OUI. Deux noms sont les mêmes quand, formes juridiques
 *    retirées (`motsDeForme`, de `ref.formes_juridiques`), ils portent les mêmes mots, sans accent
 *    ni casse. Un nom qui AJOUTE un mot (« ZELVARIA IMMOBILIERE ») est une autre société ;
 *  - des parties lues, aucune qui soit la société : NON ;
 *  - rien de lu, ou une fiche sans nom ni matricule : `null`, rien à dire.
 *
 * Module pur : le format du matricule et les mots de forme viennent de la base (R4).
 */
import { comparable } from "./mot-comparable.ts";
import { memeMatricule, type FormatDuMatricule } from "./matricule.ts";

export interface SocieteDuDossier {
  readonly nom: string | null;
  readonly matricule: string | null;
}

/** Les parties que la lecture a nommées sur la pièce (champs de `ref.grille_parties`). */
export interface PartiesLues {
  readonly noms: readonly string[];
  readonly matricules: readonly string[];
}

/** Les mots d'un nom, sans accent ni casse ni ponctuation, formes juridiques retirées. */
function motsDuNom(nom: string, motsDeForme: ReadonlySet<string>): string[] {
  return comparable(nom)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((m) => m !== "" && !motsDeForme.has(m));
}

function memeNom(a: string, b: string, motsDeForme: ReadonlySet<string>): boolean {
  const ma = motsDuNom(a, motsDeForme).sort();
  const mb = motsDuNom(b, motsDeForme).sort();
  return ma.length > 0 && ma.length === mb.length && ma.every((m, i) => m === mb[i]);
}

/**
 * `true` : au nom de la société ; `false` : au nom d'une autre ; `null` : rien à comparer.
 * `motsDeForme` : les formes juridiques du pack, comparables (« sarl », « societe »…).
 */
export function auNomDeLaSociete(
  societe: SocieteDuDossier,
  lues: PartiesLues,
  format: FormatDuMatricule,
  motsDeForme: ReadonlySet<string>,
): boolean | null {
  const aComparer = lues.noms.length + lues.matricules.length > 0;
  if (!aComparer || (societe.nom === null && societe.matricule === null)) return null;
  if (
    societe.matricule !== null &&
    lues.matricules.some((m) => memeMatricule(m, societe.matricule, format))
  )
    return true;
  const nom = societe.nom;
  if (nom !== null && lues.noms.some((n) => memeNom(n, nom, motsDeForme))) return true;
  return false;
}
