/**
 * Le matricule fiscal sur l'écran « Régime d'imposition » — montré, comparé à la carte, corrigé
 * sur un geste confirmé (7 décembre 2026).
 *
 * Le matricule inscrit se lit, verrouillé : il ne se saisit pas ici. Après une lecture de la
 * carte, le Socle compare (`memeMatricule`, sur la clé : sept chiffres et la lettre) avec la
 * forme de lecture du pack (`identite.formatDuMatricule`) — aucun format n'est écrit ici (R4).
 * Ce que la carte ne porte pas en entier ne se propose pas : un matricule illisible ou partiel
 * se dit, rien de plus. La correction n'est jamais silencieuse : un bouton, puis une
 * confirmation qui montre l'avant et l'après ; la porte (`organisation_corriger_matricule`)
 * vérifie, refuse ou journalise.
 *
 * Primitives de la famille « papiers » : `.pan`, `.pan p`, `.pan .fixe` (la mention qui ne
 * bouge pas : chasse fixe, cadenas), `.pan .b` pour les gestes, et `.etat` pour la pastille.
 */
import { useState } from "react";

import { useI18n } from "@/i18n";
import { etatDuMatricule, type CasesDuMatriculeLues } from "@/lib/etat-du-matricule";
import { isoleEnLtr } from "@/lib/lisible";
import type { FormatDuMatricule } from "@malica/socle/matricule";

const LIBELLE = {
  conforme: "fiche.mf.conforme",
  different: "fiche.mf.different",
  absent: "fiche.mf.aInscrire",
  illisible: "fiche.mf.illisible",
  partiel: "fiche.mf.partiel",
  cases: "fiche.mf.cases",
} as const;

export function MatriculeDeLaFiche({
  inscrit,
  lu,
  cases,
  format,
  lecture,
  enCours,
  onCorriger,
}: {
  /** Le matricule inscrit sur la société (`identity.organizations.legal_id`). */
  inscrit: string | null;
  /** Le matricule lu sur la carte ; `undefined` tant qu'aucune carte n'est lue. */
  lu: string | null | undefined;
  /** Les cases du matricule relues une à une, quand le numéro ne s'est pas composé. */
  cases?: CasesDuMatriculeLues | null;
  format: FormatDuMatricule | undefined;
  /** Société archivée : le matricule se lit, rien ne se corrige. */
  lecture: boolean;
  enCours: boolean;
  onCorriger: (matricule: string) => void;
}) {
  const { t } = useI18n();
  const [aConfirmer, setAConfirmer] = useState<string | null>(null);
  const etat = etatDuMatricule(inscrit, lu, format, cases);
  // Une confirmation ouverte sur une proposition qui a changé (une autre carte) ne vaut plus.
  const confirmation = etat?.proposition && aConfirmer === etat.proposition ? aConfirmer : null;

  return (
    <div className="pan fi-mf">
      <p>
        <b>{t("fiche.mf.titre")}</b>
      </p>
      <div className="fixe">
        <IconeCadenas />
        {inscrit ? <span dir="ltr">{inscrit}</span> : <span>{t("fiche.mf.absent")}</span>}
      </div>
      {etat ? (
        <p>
          <span className="etat" data-k={etat.statut === "conforme" ? "fait" : "attente"}>
            <i aria-hidden />
            {t(LIBELLE[etat.statut])}
          </span>
        </p>
      ) : null}
      {etat?.proposition ? (
        <p>{t("fiche.mf.surLaCarte", { mf: isoleEnLtr(etat.proposition) })}</p>
      ) : null}
      {etat?.lettre ? <p>{t("fiche.mf.lettre")}</p> : null}
      {etat?.proposition && !lecture ? (
        confirmation ? (
          <>
            <p role="status">
              {inscrit
                ? t("fiche.mf.confirmer", {
                    avant: isoleEnLtr(inscrit),
                    apres: isoleEnLtr(confirmation),
                  })
                : t("fiche.mf.confirmerInscrire", { apres: isoleEnLtr(confirmation) })}
            </p>
            <div className="b">
              <button type="button" disabled={enCours} onClick={() => onCorriger(confirmation)}>
                {t("fiche.mf.oui")}
              </button>
              <button type="button" className="sec" onClick={() => setAConfirmer(null)}>
                {t("fiche.mf.non")}
              </button>
            </div>
          </>
        ) : (
          <div className="b">
            <button type="button" onClick={() => setAConfirmer(etat.proposition)}>
              {t(etat.statut === "absent" ? "fiche.mf.inscrire" : "fiche.mf.corriger")}
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}

/** Le cadenas : la valeur se lit, elle ne se saisit pas. Taillé par `.pan .fixe svg`. */
function IconeCadenas() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden
    >
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
