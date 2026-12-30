/**
 * Retrouver, dans l'article entier, le passage sur lequel Malica s'est appuyée.
 *
 * L'extrait vient du même texte, mais ses blancs ont pu changer et ses coupures se disent « […] ».
 * Une ligne trop courte (un titre, un numéro) ne se cherche pas : elle se trouverait partout.
 */
export interface MorceauDuTexte {
  texte: string;
  cite: boolean;
}

const LONGUEUR_QUI_DESIGNE = 25;

const enMotif = (passage: string) =>
  new RegExp(
    passage
      .trim()
      .split(/\s+/)
      .map((mot) => mot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+"),
    "u",
  );

/** Le texte découpé, passages cités marqués ; `null` quand aucun ne s'y retrouve. */
export function passagesCites(texte: string, extrait: string): MorceauDuTexte[] | null {
  const places = extrait
    .split(/\n|\[…\]/)
    .filter((l) => l.trim().length >= LONGUEUR_QUI_DESIGNE)
    .flatMap((l) => {
      const m = enMotif(l).exec(texte);
      return m ? [{ debut: m.index, fin: m.index + m[0].length }] : [];
    })
    .sort((a, b) => a.debut - b.debut);
  if (places.length === 0) return null;
  const morceaux: MorceauDuTexte[] = [];
  let curseur = 0;
  for (const { debut, fin } of places) {
    if (fin <= curseur) continue;
    const depart = Math.max(debut, curseur);
    if (depart > curseur) morceaux.push({ texte: texte.slice(curseur, depart), cite: false });
    morceaux.push({ texte: texte.slice(depart, fin), cite: true });
    curseur = fin;
  }
  if (curseur < texte.length) morceaux.push({ texte: texte.slice(curseur), cite: false });
  return morceaux;
}
