/**
 * L'ordre des versions du dépôt (« 0.3.1 ») : l'API refuse une coque trop
 * ancienne, l'écran choisit la mise à jour qui suffit. Une seule règle pour les
 * deux.
 */

/** Vrai si `a` est strictement antérieure à `b`, composante par composante. */
export function versionInferieure(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}
