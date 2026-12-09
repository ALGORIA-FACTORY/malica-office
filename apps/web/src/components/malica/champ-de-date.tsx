/**
 * Un champ de date qui s'affiche dans la langue de la personne (jj/mm/aaaa en français).
 *
 * Recette du 8 décembre 2026 : le champ natif suit la langue du NAVIGATEUR, pas celle de
 * l'application — « 12/08/2026 » pour le 8 décembre, ordre américain, sur un téléphone réglé en
 * anglais. Une date de facture mal lue range la pièce dans le mauvais mois de TVA.
 *
 * La date se montre écrite par `dateEnChiffres` (la langue de l'application) ; le sélecteur natif
 * reste dessous, transparent, et c'est lui qu'on touche : le calendrier du téléphone, sans rien
 * réécrire. Au clavier, il redevient visible (`:focus-visible`) pour qu'on voie ce qu'on tape.
 * `enCours` cercle le champ d'Azure pendant l'enregistrement.
 */
import { useI18n } from "@/i18n";
import { dateEnChiffres } from "@/lib/lisible";

export function ChampDeDate({
  valeur,
  max,
  etiquette,
  enCours = false,
  desactive = false,
  onChange,
  onBlur,
}: {
  /** La date, `AAAA-MM-JJ` ; vide : rien n'est choisi. */
  valeur: string;
  max?: string;
  /** Le nom du champ, pour les lecteurs d'écran. */
  etiquette: string;
  enCours?: boolean;
  desactive?: boolean;
  onChange: (iso: string) => void;
  onBlur?: (iso: string) => void;
}) {
  const { t, locale } = useI18n();
  const affichee = valeur ? dateEnChiffres(valeur, locale) : "";
  return (
    <span className="champ-date" data-en-cours={enCours || undefined}>
      <span className="num affichee" aria-hidden>
        {affichee}
      </span>
      <span className="motif" aria-hidden>
        {t("pme.date.motif")}
      </span>
      <svg viewBox="0 0 24 24" className="g" aria-hidden>
        <rect x="4" y="5.5" width="16" height="14" rx="2" />
        <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
      </svg>
      <input
        type="date"
        aria-label={etiquette}
        value={valeur}
        max={max}
        disabled={desactive || enCours}
        aria-busy={enCours || undefined}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur ? (e) => onBlur(e.target.value) : undefined}
      />
    </span>
  );
}
