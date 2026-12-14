/**
 * Les graphiques de la page Indicateurs, dessinés d'après les agrégats de l'API
 * (`supervision.indicateurs`, `supervision.statistiques`) : aucun chiffre n'est calculé ici
 * au-delà d'une proportion pour dessiner. Chaque graphique garde ses valeurs lisibles en texte
 * (étiquettes, `title`, liste) : rien ne se lit à la seule couleur.
 */
import type { ReactNode } from "react";

/** Une mini-série en bâtons, la dernière valeur appuyée. */
export function Etincelle({
  valeurs,
  ton,
}: {
  valeurs: readonly number[];
  ton?: "ok" | undefined;
}) {
  const derniers = valeurs.slice(-12);
  const max = Math.max(1, ...derniers);
  return (
    <span className="cb-etincelle" data-ton={ton} aria-hidden>
      {derniers.map((v, i) => (
        <span
          key={i}
          data-dernier={i === derniers.length - 1 || undefined}
          style={{ height: `${Math.max(12, Math.round((v / max) * 100))}%` }}
        />
      ))}
    </span>
  );
}

/** Des barres verticales étiquetées ; `appui` dit laquelle porter en couleur. */
export function Barres({
  barres,
  label,
  appui,
}: {
  barres: ReadonlyArray<{ cle: string; etiquette: string; valeur: number; ton?: "am" }>;
  label: string;
  appui: (index: number) => boolean;
}) {
  const max = Math.max(1, ...barres.map((b) => b.valeur));
  return (
    <ol className="cb-barres" aria-label={label}>
      {barres.map((b, i) => (
        <li
          key={b.cle}
          data-appui={appui(i) || undefined}
          data-ton={b.ton}
          title={`${b.etiquette} : ${b.valeur}`}
        >
          <b className="num-cb">{b.valeur}</b>
          <span style={{ height: `${Math.max(2, Math.round((b.valeur / max) * 100))}%` }} />
          <small>{b.etiquette}</small>
        </li>
      ))}
    </ol>
  );
}

/** Des barres horizontales : un libellé, une proportion, une valeur. */
export function Lignes({
  lignes,
  max,
  epaisse = false,
}: {
  lignes: ReadonlyArray<{ cle: string; libelle: string; valeur: number; ton?: "ok" }>;
  max: number;
  epaisse?: boolean;
}) {
  const borne = Math.max(1, max);
  return (
    <ul className="cb-lignes" data-epaisse={epaisse || undefined}>
      {lignes.map((l) => (
        <li key={l.cle} data-ton={l.ton}>
          <span>{l.libelle}</span>
          <span className="cb-lignes-barre" aria-hidden>
            <span style={{ width: `${Math.round((l.valeur / borne) * 100)}%` }} />
          </span>
          <b className="num-cb">{l.valeur}</b>
        </li>
      ))}
    </ul>
  );
}

/** Une carte de chaleur : une case par période, cinq nuances selon la part du maximum. */
export function Chaleur({
  cases,
  label,
}: {
  cases: ReadonlyArray<{ cle: string; titre: string; valeur: number }>;
  label: string;
}) {
  const max = Math.max(1, ...cases.map((c) => c.valeur));
  const niveau = (v: number) => (v === 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  return (
    <ol
      className="cb-chaleur"
      aria-label={label}
      style={{ gridTemplateColumns: `repeat(${Math.min(10, Math.max(1, cases.length))}, 1fr)` }}
    >
      {cases.map((c) => (
        <li key={c.cle} data-niveau={niveau(c.valeur)} title={`${c.titre} : ${c.valeur}`}>
          <span className="sr-only">{`${c.titre} : ${c.valeur}`}</span>
        </li>
      ))}
    </ol>
  );
}

/** Un anneau de parts, avec sa légende chiffrée. */
export function Parts({
  parts,
  centre,
  sousCentre,
}: {
  parts: ReadonlyArray<{ cle: string; libelle: string; valeur: number; ton: "ok" | "az" | "t2" }>;
  centre: ReactNode;
  sousCentre: string;
}) {
  const total = parts.reduce((n, p) => n + p.valeur, 0);
  const r = 40;
  const tour = 2 * Math.PI * r;
  let deja = 0;
  return (
    <div className="cb-parts">
      <span className="cb-parts-anneau">
        <svg viewBox="0 0 100 100" aria-hidden>
          <circle className="fond" cx="50" cy="50" r={r} />
          {total > 0
            ? parts.map((p) => {
                const longueur = (p.valeur / total) * tour;
                const arc = (
                  <circle
                    key={p.cle}
                    cx="50"
                    cy="50"
                    r={r}
                    data-ton={p.ton}
                    strokeDasharray={`${longueur} ${tour - longueur}`}
                    strokeDashoffset={-deja}
                  />
                );
                deja += longueur;
                return arc;
              })
            : null}
        </svg>
        <span>
          <b className="num-cb">{centre}</b>
          <small>{sousCentre}</small>
        </span>
      </span>
      <ul>
        {parts.map((p) => (
          <li key={p.cle} data-ton={p.ton}>
            <span className="cb-point" aria-hidden />
            <span>{p.libelle}</span>
            <b className="num-cb">{p.valeur}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
