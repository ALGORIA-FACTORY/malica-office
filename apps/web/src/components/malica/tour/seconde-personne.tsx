/**
 * Tour › Factures : à partir de quel montant hors taxe un avoir attend un second opérateur. Vide :
 * jamais. La base refuse le réglage à un opérateur seul ; l'écran le dit avant, et le laisse retirer
 * un montant posé quand ils étaient deux.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { montantASaisir } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

import { ALERTE, BOUTON, CARTE, CHAMP, OU, TEXTE, TITRE, montantTape, useRetour } from "./commun";

const CLE = ["tour-seconde-personne"] as const;

export function LaSecondePersonne() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const reglage = useQuery({
    queryKey: CLE,
    queryFn: () => office().tour.secondePersonne(),
  });
  /** `null` : rien de saisi, le champ montre le réglage en vigueur. */
  const [saisi, setSaisi] = useState<string | null>(null);
  const [motif, setMotif] = useState("");

  const enVigueur = reglage.data?.des ?? null;
  const texte = saisi ?? (enVigueur === null ? "" : montantASaisir(enVigueur, locale));
  const vide = texte.trim() === "";
  const des = vide ? null : montantTape(texte, 3);
  const seul = reglage.isSuccess && reglage.data.operateurs < 2;
  const ferme = !reglage.isSuccess || (seul && enVigueur === null);

  const enregistrer = useMutation({
    mutationFn: () => office().tour.reglerSecondePersonne(des, motif.trim()),
    onSuccess: (r) => {
      qc.setQueryData(CLE, r);
      setSaisi(null);
      setMotif("");
      setRetour(t("tour.seconde.fait"));
    },
    onError: echec,
  });

  return (
    <div className={CARTE} data-seconde-personne>
      <h2 className={TITRE}>{t("tour.seconde.titre")}</h2>
      <p className={TEXTE}>{t("tour.seconde.aide")}</p>
      <LectureEnEchec lectures={[reglage]} ou={`${OU}/seconde-personne`} />
      <label className={`${TEXTE} flex flex-wrap items-center gap-2`}>
        <span className="w-full sm:w-[220px]">{t("tour.seconde.des")}</span>
        <input
          value={texte}
          onChange={(e) => setSaisi(e.target.value)}
          disabled={ferme}
          inputMode="decimal"
          className={CHAMP}
          dir="ltr"
        />
      </label>
      {seul ? <p className={ALERTE}>{t("tour.seconde.seul")}</p> : null}
      <input
        value={motif}
        onChange={(e) => setMotif(e.target.value)}
        disabled={ferme}
        placeholder={t("common.motif")}
        aria-label={t("common.motif")}
        className={`${CHAMP} w-full`}
      />
      <button
        type="button"
        className={BOUTON}
        disabled={
          ferme ||
          enregistrer.isPending ||
          motif.trim() === "" ||
          (!vide && des === null) ||
          (des === null ? enVigueur === null : Number(des) === Number(enVigueur ?? Number.NaN))
        }
        onClick={() => enregistrer.mutate()}
      >
        {t("tour.enregistrer")}
      </button>
      {retour ? (
        <p className={classe} role={role}>
          {retour}
        </p>
      ) : null}
    </div>
  );
}
