/**
 * Ce qui doit repartir seul : tout de suite, au retour du réseau, et au retour
 * au premier plan (un téléphone verrouillé pendant l'envoi). Rend la fonction
 * qui arrête d'écouter.
 */
export function auRetour(geste: () => void): () => void {
  const surVisibilite = () => {
    if (document.visibilityState === "visible") geste();
  };
  geste();
  window.addEventListener("online", geste);
  document.addEventListener("visibilitychange", surVisibilite);
  return () => {
    window.removeEventListener("online", geste);
    document.removeEventListener("visibilitychange", surVisibilite);
  };
}
