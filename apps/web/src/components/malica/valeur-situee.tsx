/**
 * Une valeur qui montre où elle a été lue : la toucher éclaire sa zone sur la pièce, la toucher
 * encore l'éteint. Sans zone, elle reste un texte (maquette approuvée le 25 décembre 2026).
 */
import type { Citation, CorrectionDeLecture } from "@malica/socle/ports/repositories";
import type { ReactNode } from "react";

import { useI18n } from "@/i18n";
import { libelleDuChamp, valeurLisible } from "@/lib/champ-lisible";
import { champsDeLaFacture } from "@/lib/zone-de-la-valeur";

/** La zone éclairée sur la pièce, et le geste qui la change. */
export interface Reperage {
  readonly zone: Citation | null;
  readonly voir: (zone: Citation | null) => void;
}

export function ValeurSituee({
  nom,
  zone,
  reperage,
  children,
}: {
  nom: string;
  zone: Citation | null;
  reperage: Reperage;
  children: ReactNode;
}) {
  const { t } = useI18n();
  if (!zone) return <>{children}</>;
  const vue = reperage.zone?.field === zone.field;
  return (
    <button
      type="button"
      className="cb-situee"
      aria-pressed={vue}
      title={t("pme.famille.voir", { champ: nom })}
      onClick={() => reperage.voir(vue ? null : zone)}
    >
      {children}
    </button>
  );
}

/** L'en-tête et le pied d'une facture, chaque valeur à sa place sur le papier. */
export function CeQueDitLaFacture({
  payload,
  corrections,
  citations,
  reperage,
}: {
  payload: unknown;
  corrections: readonly CorrectionDeLecture[];
  citations: ReadonlyMap<string, Citation>;
  reperage: Reperage;
}) {
  const { t, locale } = useI18n();
  const champs = champsDeLaFacture(payload, corrections);
  if (champs.length === 0) return null;
  return (
    <div className="cb-rv-carte">
      <h3 className="cb-surtitre-maj">{t("cab.revue.piece")}</h3>
      <dl className="cb-rv-champs">
        {champs.map((c) => {
          const nom =
            c.nom ??
            // La clé d'une référence vient de la lecture, jamais du dictionnaire : c'est un numéro.
            (c.champ.startsWith("references.")
              ? t("cab.champ.numero")
              : libelleDuChamp(c.champ, t));
          return (
            <div key={c.champ} className="cb-rv-champ">
              <dt>{nom}</dt>
              <dd dir="auto">
                <ValeurSituee
                  nom={nom}
                  zone={c.saisie ? null : (citations.get(c.champ) ?? null)}
                  reperage={reperage}
                >
                  <span className="num">{valeurLisible(c.champ, c.valeur, locale)}</span>
                </ValeurSituee>
                {c.saisie ? (
                  <span className="cb-rv-note">
                    {" "}
                    {c.saisie.par
                      ? t("pme.crayon.etat.saisi", { nom: c.saisie.par })
                      : t("pme.crayon.etat.saisiSans")}
                  </span>
                ) : null}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
