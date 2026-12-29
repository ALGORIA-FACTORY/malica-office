/**
 * Le cadre de l'arrivée et des espaces — le style intuitif validé sur le canevas (6 décembre 2026).
 *
 * Un seul dessin pour l'accès, la connexion, la bienvenue, la reprise, la société, l'offre, le
 * paiement, la comptabilité, le téléphone et le choix des espaces : en haut le retour (ou le
 * logo), la langue et la bascule clair / sombre ; sous l'en-tête, la barre des cinq étapes ;
 * puis une colonne. Sur poste de bureau, un panneau noir à gauche porte le logo et les étapes.
 *
 * Le cadre est un écran plein (`fixed`, au-dessus de la mise en page de la société) : un écran
 * de l'arrivée ne montre ni la barre du bas ni le rail de la société. Sa feuille est
 * `styles-arrivee.css`.
 */
import type { ReactNode } from "react";

import { MarqueRg } from "@/components/malica/office-ui";
import { useApparence } from "@/components/malica/apparence";
import { LOCALES, LOCALE_NAMES, useI18n, type Locale, type MessageKey } from "@/i18n";
import "@/styles-arrivee.css";

/** Les cinq étapes de l'arrivée, dans l'ordre où elles s'enchaînent. */
const ETAPES = {
  acces: "arrivee.etape.acces",
  societe: "arrivee.etape.societe",
  offre: "arrivee.etape.offre",
  comptabilite: "arrivee.etape.comptabilite",
  telephone: "arrivee.etape.telephone",
} as const satisfies Record<string, MessageKey>;

export type EtapeDArrivee = keyof typeof ETAPES;

const ORDRE = Object.keys(ETAPES) as EtapeDArrivee[];

function etatDe(i: number, rang: number): "fait" | "courante" | "a-venir" {
  return i < rang ? "fait" : i === rang ? "courante" : "a-venir";
}

/** La coche d'une étape faite. */
function Coche() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Les étapes en liste, un rond par étape : le panneau du poste de bureau et la reprise. */
export function ListeDesEtapes({
  courante,
  className,
}: {
  courante: EtapeDArrivee;
  className?: string;
}) {
  const { t } = useI18n();
  const rang = ORDRE.indexOf(courante);
  return (
    <ol className={className} aria-label={t("arrivee.etapes")}>
      {ORDRE.map((e, i) => (
        <li key={e} data-etat={etatDe(i, rang)} aria-current={i === rang ? "step" : undefined}>
          <span className="arv-pas">{i < rang ? <Coche /> : null}</span>
          {t(ETAPES[e])}
        </li>
      ))}
    </ol>
  );
}

function BarreDesEtapes({ courante }: { courante: EtapeDArrivee }) {
  const { t } = useI18n();
  const rang = ORDRE.indexOf(courante);
  return (
    <div className="arv-etapes">
      <ol aria-hidden>
        {ORDRE.map((e, i) => (
          <li key={e} data-etat={etatDe(i, rang)} />
        ))}
      </ol>
      <p>
        {t("arrivee.etape.sur", {
          n: String(rang + 1),
          total: String(ORDRE.length),
          nom: t(ETAPES[courante]),
        })}
      </p>
    </div>
  );
}

/** La langue, en pilules : FR · EN · ع. */
export function PilulesDeLangue() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div className="arv-groupe" role="group" aria-label={t("nav.language")}>
      {LOCALES.map((l: Locale) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={locale === l}
          aria-label={LOCALE_NAMES[l]}
          onClick={() => setLocale(l)}
        >
          {l === "ar" ? t("arrivee.langue.ar") : l.toUpperCase()}
        </button>
      ))}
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
  etape,
  panneau = true,
  children,
}: {
  /** Le titre de la barre du haut ; sans titre, le logo. */
  titre?: string | undefined;
  /** La flèche de retour, quand l'écran en a une. */
  retour?: (() => void) | undefined;
  /** L'étape de l'arrivée ; sans étape, ni barre ni liste. */
  etape?: EtapeDArrivee | undefined;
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
          {etape ? <ListeDesEtapes courante={etape} /> : null}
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
            {titre ? <span className="arv-titre-barre">{titre}</span> : <Marque />}
          </div>
          <div className="arv-reglages">
            <PilulesDeLangue />
            <BasculeDApparence />
          </div>
        </header>
        {etape ? <BarreDesEtapes courante={etape} /> : null}
        <main className="arv-contenu" data-haut={etape ? undefined : ""}>
          <div className="arv-colonne">{children}</div>
        </main>
      </div>
    </div>
  );
}
