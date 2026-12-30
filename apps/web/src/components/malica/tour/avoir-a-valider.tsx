/**
 * Ce qu'un second opérateur lit avant de trancher une demande d'avoir : la facture et la société, la
 * raison, ce que devient l'abonnement, et qui l'a demandée.
 */
import { useI18n } from "@/i18n";
import { dateEnChiffres, jourOuInstant } from "@/lib/lisible";
import type { AvoirAValider } from "@malica/socle/ports/repositories";

import { TEXTE, ltr } from "./commun";

export function LAvoirAValider({
  demande,
  depuis,
}: {
  demande: AvoirAValider;
  depuis: string | null;
}) {
  const { t, locale } = useI18n();
  const facture = ltr(demande.facture);
  return (
    <>
      <span className={`${TEXTE} block`}>
        {demande.societe
          ? t("tour.atraiter.avoir.facture_de", { numero: facture, societe: demande.societe })
          : t("tour.atraiter.avoir.facture", { numero: facture })}
      </span>
      <span className={`${TEXTE} block`}>
        {t("tour.atraiter.avoir.raison", { raison: demande.raison })}
      </span>
      {demande.suite ? (
        <span className={`${TEXTE} block`}>
          {t(`tour.atraiter.avoir.suite.${demande.suite}`, {
            date: demande.arret_le ? dateEnChiffres(demande.arret_le, locale) : "",
          })}
        </span>
      ) : null}
      <span className={`${TEXTE} block`}>
        {t(
          demande.demandee_par_moi
            ? "tour.atraiter.avoir.demande_par_moi"
            : demande.demandee_par
              ? "tour.atraiter.avoir.demande_par"
              : "tour.atraiter.avoir.demande_le",
          {
            qui: demande.demandee_par ?? "",
            date: depuis
              ? jourOuInstant(depuis, locale, {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                })
              : "",
          },
        )}
      </span>
    </>
  );
}
