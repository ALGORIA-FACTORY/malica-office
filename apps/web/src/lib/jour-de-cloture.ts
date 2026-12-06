/**
 * Le jour de clôture de l'exercice, tel que la fiche le garde : « MM-JJ » (« 12-31 »). L'écran le
 * montre en jour et en mois, dans la langue du lecteur ; la donnée ne change pas de forme.
 */

/** « 12-31 » → { mois: 12, jour: 31 } ; tout autre texte → null (rien à montrer). */
export function lireJourEtMois(valeur: string): { mois: number; jour: number } | null {
  const m = /^(\d{2})-(\d{2})$/.exec(valeur);
  if (!m) return null;
  const mois = Number(m[1]);
  const jour = Number(m[2]);
  if (mois < 1 || mois > 12 || jour < 1 || jour > joursDuMois(mois)) return null;
  return { mois, jour };
}

/** { mois: 3, jour: 5 } → « 03-05 ». */
export function ecrireJourEtMois(mois: number, jour: number): string {
  return `${String(mois).padStart(2, "0")}-${String(jour).padStart(2, "0")}`;
}

/**
 * Les jours qu'un mois peut compter, sans année : février en a 29 (une clôture au 29 février
 * existe, l'année bissextile la porte).
 */
export function joursDuMois(mois: number): number {
  // 2000 est bissextile : février y compte 29 jours.
  return new Date(Date.UTC(2000, mois, 0)).getUTCDate();
}
