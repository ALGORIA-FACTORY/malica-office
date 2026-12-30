/**
 * L'horloge de la plateforme, côté programme.
 *
 * Le fuseau vit au référentiel, jamais ici : chaque transaction ouverte par `db.ts` le rapporte de
 * la base, et ce module le garde. « Aujourd'hui » calculé en TypeScript est ainsi le même jour que
 * `current_date` dans la transaction. Avant la première transaction, c'est l'heure du serveur.
 */
let fuseau = new Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Retient le fuseau que la base vient de donner à la transaction. */
export function retenirLeFuseau(lu: string): void {
  fuseau = lu;
}

export function fuseauDeLaPlateforme(): string {
  return fuseau;
}

/** Le jour d'un instant (par défaut, maintenant) à l'heure de la plateforme, AAAA-MM-JJ. */
export function jourDeLaPlateforme(instant: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: fuseau,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}
