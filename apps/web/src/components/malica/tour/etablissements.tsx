/**
 * Tour › fiche d'une société : ses établissements, et la fermeture de l'un d'eux (maquette approuvée le
 * 25 décembre 2026). La base refuse le dernier établissement ouvert, et rend le nombre de pièces en cours
 * quand il en reste ; l'écran le dit et renvoie vers le suivi des lectures.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { quantite } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import type { EtablissementDeLaTour } from "@malica/socle/ports/repositories";

import { BOUTON, CHAMP, SECONDAIRE, TEXTE, OU, dateLisible, ltr, useRetour } from "./commun";

const cleDe = (organisation: string) => ["tour-etablissements", organisation] as const;

export function LesEtablissements({ organisation }: { organisation: string }) {
  const { t } = useI18n();
  const etablissements = useQuery({
    queryKey: cleDe(organisation),
    queryFn: () => office().tour.etablissements(organisation),
  });
  const data = etablissements.data ?? [];
  if (data.length === 0 && !etablissements.isError) return null;
  const ouverts = data.filter((e) => e.ferme_le === null).length;
  return (
    <section aria-labelledby="etablissements-titre" className="space-y-2">
      <h3 id="etablissements-titre" className="text-[13px] font-semibold">
        {t("tour.etablissements.titre")}
      </h3>
      <LectureEnEchec lectures={[etablissements]} ou={`${OU}/etablissements`} />
      {data.length > 0 ? (
        <ul className="divide-y divide-border border-y border-border">
          {data.map((e) => (
            <UnEtablissement
              key={e.id}
              etablissement={e}
              organisation={organisation}
              seul={ouverts <= 1}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function UnEtablissement({
  etablissement: e,
  organisation,
  seul,
}: {
  etablissement: EtablissementDeLaTour;
  organisation: string;
  seul: boolean;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const [ouvert, setOuvert] = useState(false);
  const [motif, setMotif] = useState("");
  const fermer = useGesteUnique({
    mutationFn: () => office().tour.fermerEtablissement(e.id, motif.trim()),
    onSuccess: async (r) => {
      setOuvert(false);
      setMotif("");
      // Des pièces arrivées entre-temps : la base n'a rien fermé, et la ligne relue le dit.
      if (r.archive) setRetour(t("tour.fait"));
      await qc.invalidateQueries({ queryKey: cleDe(organisation) });
    },
    onError: echec,
  });
  const occupe = e.ferme_le === null && !seul && e.pieces_en_cours > 0;
  return (
    <li className="space-y-3 py-3" data-etablissement={e.id}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{e.nom}</p>
          <p className={occupe ? "text-[12.5px] text-etat-warn" : TEXTE}>
            {e.ferme_le
              ? t("tour.etablissements.ferme", { date: ltr(dateLisible(e.ferme_le)) })
              : occupe
                ? t("tour.etablissements.enCours", {
                    count: quantite(String(e.pieces_en_cours), locale),
                  })
                : t(e.principal ? "tour.etablissements.principal" : "tour.etablissements.ouvert")}
          </p>
        </div>
        {occupe ? (
          <Link
            to="/tour/$section"
            params={{ section: "suivi" }}
            className={`${SECONDAIRE} inline-flex min-h-[44px] items-center`}
          >
            {t("tour.etablissements.suivi")}
          </Link>
        ) : e.ferme_le === null && !seul && !ouvert ? (
          <button
            type="button"
            onClick={() => {
              setRetour(null);
              setOuvert(true);
            }}
            className={`${SECONDAIRE} min-h-[44px]`}
          >
            {t("tour.etablissements.fermer")}
          </button>
        ) : null}
      </div>
      {ouvert ? (
        <form
          className="space-y-3 border border-border p-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (motif.trim() !== "" && !fermer.isPending) fermer.mutate();
          }}
        >
          <p className="text-[13px] font-medium">
            {t("tour.etablissements.confirmer", { nom: e.nom })}
          </p>
          <p className={TEXTE}>{t("tour.etablissements.aide")}</p>
          <label className="block text-[12.5px]">
            {t("common.motif")}
            <input
              value={motif}
              onChange={(ev) => setMotif(ev.target.value)}
              className={`${CHAMP} mt-1 min-h-[44px] w-full`}
            />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setOuvert(false)}
              className={`${SECONDAIRE} min-h-[44px]`}
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={motif.trim() === "" || fermer.isPending}
              className={`${BOUTON} min-h-[44px]`}
            >
              {t("tour.etablissements.fermer.confirmer")}
            </button>
          </div>
        </form>
      ) : null}
      {retour ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
    </li>
  );
}
