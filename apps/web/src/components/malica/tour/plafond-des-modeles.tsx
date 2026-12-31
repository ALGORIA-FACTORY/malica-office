import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

import { ALERTE, BOUTON, CARTE, CHAMP, TEXTE, TITRE, OU, useRetour, montantTape } from "./commun";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";

/**
 * Le plafond de dépense des modèles, par organisation et par mois (ANO-029).
 * Au-delà, le conseil de Malica refuse jusqu'au mois suivant ; le plafond
 * propre d'une organisation peut l'abaisser, jamais le relever.
 */
export function ReglerLePlafondIa() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const reglage = useQuery({ queryKey: ["tour-ia"], queryFn: () => office().tour.reglageIa() });
  const [plafond, setPlafond] = useState("");
  const [motif, setMotif] = useState("");

  useEffect(() => {
    if (reglage.data) setPlafond(String(reglage.data.plafond_usd_par_org_mois));
  }, [reglage.data]);

  const lu = montantTape(plafond, 4);
  const regler = useMutation({
    mutationFn: () => office().tour.reglerIa(lu ?? "", motif),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setMotif("");
      await qc.invalidateQueries({ queryKey: ["tour-ia"] });
    },
    onError: echec,
  });

  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.ia")}</h2>
      <p className={TEXTE}>{t("tour.ia.aide")}</p>
      <LectureEnEchec lectures={[reglage]} ou={`${OU}/plafond-des-modeles`} />
      {reglage.data?.decide_le ? (
        <p className={TEXTE}>
          {t("tour.ia.enVigueur", {
            plafond: String(reglage.data.plafond_usd_par_org_mois),
            date: new Intl.DateTimeFormat(langueDesNombres(locale), { dateStyle: "long" }).format(
              new Date(reglage.data.decide_le),
            ),
          })}
        </p>
      ) : null}
      {reglage.data?.atteints.length ? (
        <p className={ALERTE}>
          {t("tour.ia.atteint", {
            noms: new Intl.ListFormat(locale).format(reglage.data.atteints),
          })}
        </p>
      ) : null}
      <div className="mt-2 flex flex-col gap-2">
        <label className={TEXTE}>
          {t("tour.ia.plafond")}
          <input
            value={plafond}
            onChange={(e) => setPlafond(e.target.value)}
            inputMode="decimal"
            aria-label={t("tour.ia.plafond")}
            className={`${CHAMP} mt-1 w-full`}
          />
        </label>
        {reglage.isSuccess && lu === null ? (
          <p className={ALERTE}>{t("tour.ia.plafond.borne")}</p>
        ) : null}
        <input
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
          placeholder={t("common.motif")}
          aria-label={t("common.motif")}
          className={CHAMP}
        />
        <button
          type="button"
          className={BOUTON}
          disabled={regler.isPending || !reglage.isSuccess || motif.trim() === "" || lu === null}
          onClick={() => regler.mutate()}
        >
          {t("tour.enregistrer")}
        </button>
      </div>
      {retour ? (
        <p className={classe} role={role}>
          {retour}
        </p>
      ) : null}
    </div>
  );
}
