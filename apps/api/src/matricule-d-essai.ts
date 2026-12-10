/**
 * Un matricule fiscal d'essai, propre à chaque appel.
 *
 * Depuis le 20 octobre 2026, un matricule n'appartient qu'à UNE organisation
 * active de sa juridiction (`identity.un_matricule_une_societe`). Les épreuves
 * tournent en parallèle et semaient toutes « 1876543W/A/M/000 » : la seconde
 * à créer son organisation était refusée — à juste titre.
 *
 * Une épreuve qui ne JUGE pas le matricule en prend donc un à elle. La forme
 * reste celle du référentiel tunisien (sept chiffres, lettre de contrôle,
 * code de TVA, catégorie, établissement), pour que la création l'accepte.
 *
 * Le tirage est injectable : le jeu synthétique (`outils/jeu-synthetique/`)
 * doit rendre les MÊMES matricules à chaque génération, donc il passe son
 * générateur graine. Une seule forme de matricule fictif dans le dépôt.
 */
import { randomInt } from "node:crypto";

/** Un entier dans [min, max[ — la signature de `crypto.randomInt`. */
type Tirage = (min: number, max: number) => number;

let compteur = 0;

/**
 * Sans générateur graine, les sept chiffres sont tous tirés (le premier jamais nul, comme avant) (CI du 9 décembre 2026, lot 3/4 :
 * « refus.societe.matricule_archive ») : chaque fichier d'épreuve est un processus dont le
 * compteur repart de zéro, si bien que quatre chiffres tirés seulement (9 000 × 26 formes par
 * valeur du compteur) se recroisaient d'une épreuve à l'autre sur la même base, y compris avec
 * les sociétés déjà archivées. Avec un générateur graine (jeu synthétique), la forme reste celle
 * d'avant : ses matricules ne changent pas d'une génération à l'autre.
 */
export function matriculeDEssai(tva = "A", categorie = "M", tirer: Tirage = randomInt): string {
  compteur = (compteur + 1) % 1000;
  const chiffres =
    tirer === randomInt
      ? String(tirer(1_000_000, 10_000_000))
      : String(tirer(1_000, 9_999)).padStart(4, "0") + String(compteur).padStart(3, "0");
  const lettre = String.fromCharCode(65 + tirer(0, 26));
  return `${chiffres}${lettre}/${tva}/${categorie}/000`;
}

/**
 * L'adresse d'une société d'essai : la facture porte celle du payeur, et la base refuse de payer
 * sans elle ni son matricule (20261231310000).
 */
export const ADRESSE_D_ESSAI = "1 rue de l'Essai\n1000 Ville d'essai";
