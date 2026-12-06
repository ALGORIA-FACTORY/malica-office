/**
 * Le bouton d'ajout en miniature — le petit carré vert et son « + » (maquette du
 * 6 décembre 2026). Il nomme le réglage « Bouton » là où le caractère « + » se lisait
 * mal : la ligne des Réglages et le titre de son écran montrent le bouton lui-même.
 *
 * Sa peau est `.ic-plus` dans `styles-pme.css` : la couleur d'accent et son encre, le
 * clair et le sombre suivent les jetons.
 */
export function IconeDuPlus() {
  return (
    <span className="ic-plus" aria-hidden>
      <svg viewBox="0 0 24 24">
        <path d="M12 6v12M6 12h12" />
      </svg>
    </span>
  );
}
