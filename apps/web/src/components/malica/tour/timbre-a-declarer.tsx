/**
 * Tour › Factures : le droit de timbre à déclarer, mois par mois. La base compte les factures, les
 * avoirs et les avoirs émis sans timbre qui restent à régulariser ; l'écran montre.
 */
import { useQuery } from "@tanstack/react-query";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useNomDeLaPeriode } from "@/hooks/use-nom-de-la-piece";
import { useI18n } from "@/i18n";
import { isoleEnLtr, montant, montantEtDevise } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

import { CARTE, OU, TEXTE, TITRE } from "./commun";

/** Un avoir ou une facture qui s'émet change le mois en cours. */
export const CLE_DU_TIMBRE = ["tour-timbre-a-declarer"] as const;

export function LeTimbreADeclarer() {
  const { t, locale } = useI18n();
  const nomDuMois = useNomDeLaPeriode();
  const timbre = useQuery({
    queryKey: CLE_DU_TIMBRE,
    queryFn: () => office().tour.timbreADeclarer(),
  });
  const mois = timbre.data ?? [];
  const dans = (somme: string) => isoleEnLtr(montant(somme, locale));
  return (
    <div className={CARTE} data-timbre-a-declarer>
      <h2 className={TITRE}>{t("tour.timbre.titre")}</h2>
      <p className={TEXTE}>{t("tour.timbre.aide")}</p>
      <LectureEnEchec lectures={[timbre]} ou={`${OU}/timbre-a-declarer`} />
      {timbre.isSuccess && mois.length === 0 ? (
        <p className={TEXTE}>{t("tour.timbre.aucun")}</p>
      ) : null}
      <ul className="divide-y divide-border">
        {mois.map((m) => (
          <li
            key={`${m.mois} ${m.devise}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2"
            data-timbre-du-mois={m.mois}
          >
            <span className="min-w-[200px] flex-1">
              <span className="block text-foreground">{nomDuMois(m.mois.slice(0, 7))}</span>
              <span className={`${TEXTE} block`}>
                {[
                  m.factures > 0
                    ? t("tour.timbre.factures", {
                        count: m.factures,
                        montant: dans(m.timbre_des_factures),
                      })
                    : "",
                  m.avoirs > 0
                    ? t("tour.timbre.avoirs", {
                        count: m.avoirs,
                        montant: dans(m.timbre_des_avoirs),
                      })
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {m.a_regulariser.length > 0 ? (
                <>
                  <span className={`${TEXTE} block`}>
                    {t("tour.timbre.a_regulariser", {
                      count: m.a_regulariser.length,
                      montant: dans(m.timbre_a_regulariser),
                    })}
                  </span>
                  <span
                    className="block font-mono text-[12px] text-muted-foreground"
                    dir="ltr"
                    data-a-regulariser
                  >
                    {m.a_regulariser.join(", ")}
                  </span>
                </>
              ) : null}
            </span>
            <span className="font-mono text-[13px] text-foreground" dir="ltr">
              {montantEtDevise(montant(m.total, locale), m.devise)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
