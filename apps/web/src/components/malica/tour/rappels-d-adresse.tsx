/**
 * La carte de la tour qui règle les rappels d'adresse à confirmer, et combien de comptes une même
 * connexion ouvre par jour : ces nombres vivent en base, jamais dans le code.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

import { BOUTON, CARTE, CHAMP, OU, TEXTE, TITRE, dateLisible, ltr, useRetour } from "./commun";

const ENTIER = /^\d+$/;

/** La base juge le réglage ; l'écran montre son refus. */
export function LesRappelsDAdresse() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const reglage = useQuery({
    queryKey: ["tour-adresse"],
    queryFn: () => office().tour.reglageDeLAdresse(),
  });
  const [jours, setJours] = useState("");
  const [comptes, setComptes] = useState("");
  const [motif, setMotif] = useState("");
  useEffect(() => {
    if (!reglage.data) return;
    setJours(reglage.data.rappels_jours.join(" "));
    setComptes(String(reglage.data.comptes_par_jour));
  }, [reglage.data]);

  const listeDesJours = jours.split(/[\s,;]+/).filter(Boolean);
  const valide = listeDesJours.every((j) => ENTIER.test(j)) && ENTIER.test(comptes.trim());
  const regler = useMutation({
    mutationFn: () =>
      office().tour.reglerLAdresse(listeDesJours.map(Number), Number(comptes), motif.trim()),
    onSuccess: (neuf) => {
      setRetour(t("tour.fait"));
      setMotif("");
      qc.setQueryData(["tour-adresse"], neuf);
    },
    onError: echec,
  });

  return (
    <section className={CARTE} data-rappels-d-adresse>
      <h2 className={TITRE}>{t("tour.adresse.titre")}</h2>
      <p className={TEXTE}>{t("tour.adresse.aide")}</p>
      <LectureEnEchec lectures={[reglage]} ou={`${OU}/rappels-d-adresse`} />
      {reglage.data ? (
        <p className={TEXTE}>
          {t("tour.adresse.depuis", { date: ltr(dateLisible(reglage.data.decide_le)) })}
        </p>
      ) : null}
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className={TEXTE}>
          {t("tour.adresse.jours")}
          <input
            value={jours}
            onChange={(e) => setJours(e.target.value)}
            inputMode="numeric"
            dir="ltr"
            className={`${CHAMP} mt-1 w-full`}
          />
          <span className="mt-1 block">{t("tour.adresse.jours.aide")}</span>
        </label>
        <label className={TEXTE}>
          {t("tour.adresse.comptes")}
          <input
            value={comptes}
            onChange={(e) => setComptes(e.target.value)}
            inputMode="numeric"
            dir="ltr"
            className={`${CHAMP} mt-1 w-full`}
          />
        </label>
      </div>
      <div className="mt-2 flex flex-col gap-2">
        <input
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
          placeholder={t("common.motif")}
          aria-label={t("common.motif")}
          className={CHAMP}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={BOUTON}
            disabled={regler.isPending || !reglage.isSuccess || motif.trim() === "" || !valide}
            onClick={() => regler.mutate()}
          >
            {t("tour.enregistrer")}
          </button>
        </div>
      </div>
      {retour ? (
        <p className={classe} role={role}>
          {retour}
        </p>
      ) : null}
    </section>
  );
}
