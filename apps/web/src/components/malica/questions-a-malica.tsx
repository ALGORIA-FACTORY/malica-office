/**
 * Ce que l'écran dit des questions à Malica : combien il en reste, et pourquoi la saisie est fermée
 * (maquettes approuvées le 31 décembre 2026). Une seule écriture pour la société et la comptabilité.
 */
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { COMMERCE } from "@/capabilities/coque";
import type { useQuestionsAMalica } from "@/hooks/use-questions-a-malica";
import { useI18n } from "@/i18n";
import { dateEnLettres } from "@/lib/lisible";

type Solde = NonNullable<ReturnType<typeof useQuestionsAMalica>["solde"]>;

/** « Il vous reste **2 questions sur 5** ce mois ». */
export function QuestionsRestantes({ solde }: { solde: Solde }) {
  const { t } = useI18n();
  const phrase = solde.essai
    ? "malica.questions.essai"
    : solde.reprise
      ? "malica.questions.mois"
      : "malica.questions.reste";
  const [avant, apres] = t(phrase, { nombre: "\n" }).split("\n");
  return (
    <>
      {avant}
      <b>{t("malica.questions.nombre", { count: solde.restantes, sur: solde.sur })}</b>
      {apres}
    </>
  );
}

function usePhrases(solde: Solde) {
  const { t, locale } = useI18n();
  const finies = solde.essai
    ? t("malica.questions.finies.essai")
    : solde.reprise
      ? t("malica.questions.finies.mois", { count: solde.sur })
      : t("malica.questions.finies");
  const reprise = solde.reprise
    ? t("malica.questions.reprise", {
        count: solde.parMois,
        date: dateEnLettres(solde.reprise, locale),
      })
    : null;
  return { finies, reprise };
}

/** La saisie fermée d'une comptabilité ; `suite` dit ce qui reste ouvert à cet endroit. */
export function QuestionsFermeesAuCabinet({ solde, suite }: { solde: Solde; suite: string }) {
  const { t } = useI18n();
  const { finies, reprise } = usePhrases(solde);
  const phrases =
    solde.sur === 0 ? [t("refus.questions.fermees_comptabilite")] : [`${finies}.`, reprise];
  return <>{[...phrases, suite].filter(Boolean).join(" ")}</>;
}

/**
 * La saisie fermée d'une société, en carte à la place de la barre. Le bouton qui mène aux offres ou aux
 * recharges n'existe que sur le site, pour la personne qui paie : l'application Android n'en dit rien.
 */
export function QuestionsFermees({ solde, principal }: { solde: Solde; principal: boolean }) {
  const { t, locale } = useI18n();
  const { finies, reprise } = usePhrases(solde);
  const premiere = solde.offres?.[0];

  let titre = finies;
  let texte: ReactNode = [reprise, t("malica.questions.lisibles")].filter(Boolean).join(" ");
  if (solde.sur === 0 && COMMERCE && premiere) {
    titre = t("malica.questions.ouvrent", { offre: premiere.libelle });
    texte = `${[
      t("malica.questions.parMois", { count: premiere.questions, offre: premiere.libelle }),
      ...solde
        .offres!.slice(1)
        .map((o) => t("malica.questions.dans", { n: o.questions, offre: o.libelle })),
    ].join(locale === "ar" ? "، " : ", ")}.`;
  } else if (solde.sur === 0) {
    titre = t("refus.questions.fermees_offre").replace(/\.$/, "");
    texte = t("malica.questions.lisibles");
  }
  return (
    <div className="fini" role="status">
      <b>{titre}</b>
      <span>{texte}</span>
      {COMMERCE && principal ? (
        <Link to="/pme/reglages" search={{ page: "abonnement" }} className="btn mt-1">
          {t(solde.lots ? "malica.questions.ajouter" : "pme.societe.voirLesOffres")}
        </Link>
      ) : null}
    </div>
  );
}
