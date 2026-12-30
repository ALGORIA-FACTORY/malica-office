/**
 * Le cadre de l'arrivée et des espaces — le style intuitif validé sur le canevas (6 décembre 2026).
 *
 * Un seul dessin pour l'accès, la connexion, la bienvenue, la société, l'offre, le paiement, la
 * comptabilité, le téléphone et le choix des espaces : en haut le retour (ou le logo), la langue et
 * la bascule clair / sombre ; puis une colonne. Aucun compteur d'étapes : l'entrée tient en trois
 * écrans. Sur poste de bureau, un panneau noir à gauche porte le logo.
 *
 * Le cadre est un écran plein (`fixed`, au-dessus de la mise en page de la société) : un écran
 * de l'arrivée ne montre ni la barre du bas ni le rail de la société. Sa feuille est
 * `styles-arrivee.css`.
 */
import type { ReactNode } from "react";

import malicaSourire from "@/assets/malica-sourire.avif";
import portraitMalica from "@/assets/malica.webp";
import { MarqueRg } from "@/components/malica/office-ui";
import { useApparence } from "@/components/malica/apparence";
import { LOCALES, LOCALE_NAMES, useI18n, type Locale } from "@/i18n";
import "@/styles-arrivee.css";

/**
 * Malica qui sourit. Elle s'anime, sauf pour qui a demandé moins de mouvement ; un navigateur qui
 * ne lit pas l'AVIF montre son portrait. Ce format pèse cinq fois moins que le WebP animé, et le
 * poids de l'application est compté (`scripts/budget-bundle.mjs`).
 */
export function MalicaSourit({ cote }: { cote: number }) {
  return (
    <picture>
      <source srcSet={portraitMalica} media="(prefers-reduced-motion: reduce)" />
      <source srcSet={malicaSourire} type="image/avif" />
      <img src={portraitMalica} alt="" width={cote} height={cote} />
    </picture>
  );
}

/** Malica en grand, en tête d'un écran qui accueille ou qui rassure. */
export function PortraitDeMalica() {
  return (
    <span className="arv-malica-portrait" data-grand>
      <MalicaSourit cote={132} />
    </span>
  );
}

/** La langue, en pilules : FR · EN · ع. */
export function PilulesDeLangue() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div className="arv-groupe" role="group" aria-label={t("nav.language")}>
      {LOCALES.map((l: Locale) => {
        const pilule = l === "ar" ? t("arrivee.langue.ar") : l.toUpperCase();
        return (
          <button
            key={l}
            type="button"
            lang={l}
            aria-pressed={locale === l}
            // Le nom dit d'abord ce qui se lit : à la voix, « FR » trouve le bouton.
            aria-label={`${pilule} · ${LOCALE_NAMES[l]}`}
            onClick={() => setLocale(l)}
          >
            {pilule}
          </button>
        );
      })}
    </div>
  );
}

/** Clair ou sombre, d'un geste — la même préférence que Réglages › Apparence. */
function BasculeDApparence() {
  const { t } = useI18n();
  const { apparence, choisir } = useApparence();
  const sombre =
    apparence === "ink" ||
    (apparence === "systeme" &&
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  return (
    <div className="arv-groupe" data-bascule role="group" aria-label={t("arrivee.apparence")}>
      <button
        type="button"
        aria-pressed={!sombre}
        aria-label={t("arrivee.apparence.clair")}
        onClick={() => choisir("paper")}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <button
        type="button"
        aria-pressed={sombre}
        aria-label={t("arrivee.apparence.sombre")}
        onClick={() => choisir("ink")}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <path
            d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );
}

function Marque() {
  const { t } = useI18n();
  return (
    <span className="arv-marque">
      <MarqueRg className="arv-sigle" aria-hidden />
      {t("brand.name")}
    </span>
  );
}

export function CadreArrivee({
  titre,
  retour,
  panneau = true,
  children,
}: {
  /** Le titre de la barre du haut ; sans titre, le logo, ou la flèche seule. */
  titre?: string | undefined;
  /** La flèche de retour, quand l'écran en a une. */
  retour?: (() => void) | undefined;
  /** Le panneau noir du poste de bureau ; le choix des espaces s'en passe. */
  panneau?: boolean | undefined;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="arv" data-panneau={panneau ? "" : undefined}>
      {panneau ? (
        <aside className="arv-panneau">
          <Marque />
          <p className="arv-principe">{t("auth.principle")}</p>
        </aside>
      ) : null}
      <div className="arv-corps">
        <header className="arv-haut">
          <div className="arv-haut-g">
            {retour ? (
              <button
                type="button"
                className="arv-retour"
                aria-label={t("pme.regler.retour")}
                onClick={retour}
              >
                <svg viewBox="0 0 16 16" aria-hidden>
                  <path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" />
                </svg>
              </button>
            ) : null}
            {titre ? <span className="arv-titre-barre">{titre}</span> : retour ? null : <Marque />}
          </div>
          <div className="arv-reglages">
            <PilulesDeLangue />
            <BasculeDApparence />
          </div>
        </header>
        <main className="arv-contenu">
          <div className="arv-colonne">{children}</div>
        </main>
      </div>
    </div>
  );
}
