/**
 * Les raccourcis à une touche de la comptabilité (prototype « parcours organisé ») : chaque
 * touche presse le bouton qui porte son `data-raccourci`, s'il est à l'écran et actif. Rien ne
 * se déclenche dans un champ, sur un bouton ou un lien qui a le focus (Entrée y fait déjà son
 * travail), ni quand une fenêtre est ouverte par-dessus.
 */
export const RACCOURCIS_A_UNE_TOUCHE = {
  Enter: "valider",
  c: "complement",
  e: "ecriture-libre",
} as const;

export type Raccourci = (typeof RACCOURCIS_A_UNE_TOUCHE)[keyof typeof RACCOURCIS_A_UNE_TOUCHE];

/** Le bouton que la touche presse, ou `null` quand elle ne doit rien faire ici. */
export function boutonDuRaccourci(e: KeyboardEvent, racine: ParentNode): HTMLElement | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return null;
  const cle = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const nom = (RACCOURCIS_A_UNE_TOUCHE as Record<string, Raccourci | undefined>)[cle];
  if (!nom) return null;
  const cible = e.target instanceof Element ? e.target : null;
  if (
    cible?.closest("input, textarea, select, button, a, [contenteditable='true'], [role='dialog']")
  )
    return null;
  if (racine.querySelector("[role='dialog'], .cb-voile")) return null;
  const bouton = racine.querySelector<HTMLElement>(`[data-raccourci="${nom}"]`);
  if (!bouton || bouton.matches(":disabled, [aria-disabled='true']")) return null;
  return bouton;
}
