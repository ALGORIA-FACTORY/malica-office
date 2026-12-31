/**
 * Le choix du mois de la carte de TVA de l'accueil (recette Play, 7 décembre 2026 : « un filtre
 * par mois et année »).
 *
 * Le libellé de la carte devient le bouton : il nomme le mois regardé et ouvre un panneau, une
 * année à la fois (les douze mois de l'exercice, `useMoisDeLExercice`), avec ses deux flèches.
 * Les mois à venir sont éteints ; ceux dont la série connaît un chiffre portent un point. Il ne
 * calcule rien : l'écran décide où vit le mois (`?mois=`) et quel chiffre la carte montre.
 */
import { useEffect, useId, useRef, useState } from "react";

import { useMoisDeLExercice } from "@/hooks/use-mois-de-l-exercice";
import { useI18n } from "@/i18n";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { moisDecale } from "@malica/socle/exercice";

export function ChoixDuMois({
  periode,
  moisCourant,
  libelle,
  avecChiffre,
  choisir,
}: {
  /** Le mois regardé (AAAA-MM). */
  periode: string;
  /** Le mois du jour : la borne des mois proposés. */
  moisCourant: string;
  /** Ce que dit le bouton (le libellé de la carte). */
  libelle: string;
  /** Les mois dont la série a un chiffre à montrer. */
  avecChiffre: ReadonlySet<string>;
  choisir: (periode: string) => void;
}) {
  const { t, locale } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  // L'année feuilletée, désignée par un mois qui lui appartient.
  const [vue, setVue] = useState(periode);
  const panneau = useId();
  const cadre = useRef<HTMLDivElement>(null);

  const mois = useMoisDeLExercice(vue);
  const premier = mois[0]!.periode;
  const dernier = mois[mois.length - 1]!.periode;
  const suivanteAVenir = moisDecale(dernier, -1) > moisCourant;

  useEffect(() => {
    if (!ouvert) return;
    const dehors = (e: PointerEvent) => {
      if (!cadre.current?.contains(e.target as Node)) setOuvert(false);
    };
    const echap = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOuvert(false);
    };
    document.addEventListener("pointerdown", dehors);
    document.addEventListener("keydown", echap);
    return () => {
      document.removeEventListener("pointerdown", dehors);
      document.removeEventListener("keydown", echap);
    };
  }, [ouvert]);

  const annee = (p: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), { year: "numeric", timeZone: "UTC" }).format(
      new Date(`${p}-01T00:00:00Z`),
    );
  const titre =
    annee(premier) === annee(dernier) ? annee(premier) : `${annee(premier)} – ${annee(dernier)}`;
  const court = (p: string) =>
    new Intl.DateTimeFormat(langueDesNombres(locale), { month: "short", timeZone: "UTC" }).format(
      new Date(`${p}-01T00:00:00Z`),
    );

  return (
    <div className="choix-mois" ref={cadre}>
      <button
        type="button"
        className="ouvrir"
        aria-expanded={ouvert}
        aria-controls={panneau}
        aria-haspopup="dialog"
        onClick={() => {
          setVue(periode);
          setOuvert((o) => !o);
        }}
      >
        <span className="k">{libelle}</span>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {ouvert ? (
        <div id={panneau} className="panneau" role="dialog" aria-label={t("pme.home.tva.choisir")}>
          <div className="annee">
            <button
              type="button"
              aria-label={t("pme.home.tva.anneePrecedente")}
              onClick={() => setVue(moisDecale(premier, 1))}
            >
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="m15 6-6 6 6 6" />
              </svg>
            </button>
            <b dir="ltr">{titre}</b>
            <button
              type="button"
              aria-label={t("pme.home.tva.anneeSuivante")}
              disabled={suivanteAVenir}
              onClick={() => setVue(moisDecale(dernier, -1))}
            >
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d="m9 6 6 6-6 6" />
              </svg>
            </button>
          </div>
          <div className="grille" role="group" aria-label={titre}>
            {mois.map((m) => (
              <button
                key={m.periode}
                type="button"
                className={m.periode === periode ? "on" : undefined}
                aria-pressed={m.periode === periode}
                disabled={m.aVenir}
                onClick={() => {
                  choisir(m.periode);
                  setOuvert(false);
                }}
              >
                {court(m.periode)}
                {avecChiffre.has(m.periode) ? (
                  <i aria-label={t("pme.home.tva.avecChiffre")} role="img" />
                ) : null}
              </button>
            ))}
          </div>
          {periode !== moisCourant ? (
            <button
              type="button"
              className="ce-mois"
              onClick={() => {
                choisir(moisCourant);
                setOuvert(false);
              }}
            >
              {t("pme.home.tva.ceMois")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
