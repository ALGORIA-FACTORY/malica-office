/**
 * Garde le résultat d'un calcul un court instant, et le partage : des appels rapprochés ou
 * simultanés ne coûtent qu'un calcul. Pour une route ouverte à tous qui travaille à chaque appel
 * (`/sante/profonde`). Un calcul en échec ne se garde pas : l'appel suivant recommence.
 */
export function garderUnInstant<T>(
  calculer: () => Promise<T>,
  dureeMs: number,
  maintenant: () => number = () => performance.now(),
): () => Promise<T> {
  let garde: { valeur: Promise<T>; jusqua: number } | null = null;
  return () => {
    if (garde && maintenant() < garde.jusqua) return garde.valeur;
    // Pendant le calcul, tous l'attendent ; sa durée court à partir de sa fin.
    const enCours = { valeur: calculer(), jusqua: Number.POSITIVE_INFINITY };
    garde = enCours;
    enCours.valeur.then(
      () => {
        enCours.jusqua = maintenant() + dureeMs;
      },
      () => {
        if (garde === enCours) garde = null;
      },
    );
    return enCours.valeur;
  };
}
