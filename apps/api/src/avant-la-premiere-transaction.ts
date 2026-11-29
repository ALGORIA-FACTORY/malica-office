/**
 * Le travail lourd qui se fait AVANT la première transaction, jamais pendant.
 *
 * PostgreSQL coupe une transaction restée muette plus de `ATTENTE_MAX_EN_TRANSACTION_MS`
 * (`delais.ts`). Un travail du processus — du calcul, pas une requête — qui se lance pendant la
 * transaction la laisse muette tout ce temps-là : les lexiques de lecture (dictionnaires
 * Hunspell français et anglais, 2,5 s sur un poste libre, 11 à 14 s sur une machine chargée)
 * se construisaient au premier jugement, DANS sa transaction. Sous charge, la base la tuait
 * (« Connection terminated unexpectedly »), et la première pièce jugée par un processus
 * pouvait échouer — en test comme en production.
 *
 * Un module qui a une telle construction l'inscrit ici à son chargement ; `sousClaims`
 * (db.ts) la déroule avant de prendre une connexion, et le démarrage de l'API avant d'écouter.
 * Elle ne se fait qu'une fois par processus. Elle est SYNCHRONE : deux premières transactions
 * simultanées ne peuvent pas la voir à moitié faite.
 */
const attendus = new Set<() => void>();

/** Inscrit un travail à faire une fois, avant la prochaine transaction du processus. */
export function avantLaPremiereTransaction(travail: () => void): void {
  attendus.add(travail);
}

/** Fait ce qui est inscrit, une seule fois ; ne fait rien s'il n'y a plus rien. */
export function faireLesPreparatifs(): void {
  for (const travail of [...attendus]) {
    attendus.delete(travail);
    travail();
  }
}
