/**
 * La couverture d'un dossier : sa période, son initiale, son nom, son avancement.
 *
 * La même tuile à l'accueil et à la bibliothèque de la société, et en tête d'un client dans la
 * bibliothèque de la comptabilité (maquette du 23 décembre 2026) : les deux rives voient les
 * mêmes chemises. Sa peau est `styles-pochettes.css`, que chaque surface charge.
 */

export function CouvertureDuDossier({
  etiquette,
  libelle,
  part,
}: {
  etiquette: string;
  libelle: string;
  /** L'avancement, de 0 à 100 ; `null` : inconnu, la barre ne se montre pas. */
  part: number | null;
}) {
  return (
    <span className="cv">
      <span className="mo">{etiquette}</span>
      <span className="ini" aria-hidden="true">
        {libelle.slice(0, 1)}
      </span>
      <b>{libelle}</b>
      {part === null ? null : (
        <span className="av">
          <i style={{ width: `${part}%` }} />
        </span>
      )}
    </span>
  );
}
