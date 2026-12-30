/**
 * L'émetteur des factures de la plateforme — le désigner, motif à l'appui (écran de la tour).
 *
 * Écran de l'opérateur ALGORIA : il montre l'organisation qui émet actuellement les
 * factures, permet d'en chercher une autre et de la désigner à partir d'une date. Choisir,
 * motiver, confirmer : jamais un clic seul, et l'émetteur en vigueur ne se propose pas à
 * lui-même. La base reste juge de la désignation ; l'écran en transmet le geste et dit son
 * retour.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useGesteUnique } from "@/hooks/use-geste-unique";
import { useI18n } from "@/i18n";
import { jourLocal } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { OrganisationEmettrice } from "@malica/socle/ports/repositories";

import { BOUTON, CARTE, CHAMP, TEXTE, TITRE, OU, useRetour } from "./commun";

export function DesignerLEmetteur() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const emetteur = useQuery({
    queryKey: ["tour-emetteur"],
    queryFn: () => office().tour.emetteur(),
  });
  const [texte, setTexte] = useState("");
  const [depuis, setDepuis] = useState(jourLocal(new Date()));
  const trouvees = useQuery({
    queryKey: ["tour-organisations", texte],
    queryFn: () => office().tour.chercherOrganisations(texte),
    enabled: texte.trim().length >= 2,
  });

  /*
   * Recette du 20 octobre 2026 : un clic désignait l'émetteur des factures de
   * la plateforme, sans motif. Désormais : choisir, motiver, confirmer — et
   * l'émetteur en vigueur ne se propose pas à lui-même.
   */
  const [choisie, setChoisie] = useState<OrganisationEmettrice | null>(null);
  const [motif, setMotif] = useState("");
  const designer = useGesteUnique({
    mutationFn: (o: OrganisationEmettrice) =>
      office().tour.designerEmetteur(o.organisation_id, depuis, motif.trim()),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setChoisie(null);
      setMotif("");
      await qc.invalidateQueries({ queryKey: ["tour-emetteur"] });
    },
    onError: echec,
  });

  const e = emetteur.data;
  // Tant que l'émetteur en vigueur n'est pas lu, aucun autre ne se propose.
  const candidates = (emetteur.isSuccess ? (trouvees.data ?? []) : []).filter(
    (o) => !e || o.organisation_id !== e.organisation_id,
  );
  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.emetteur")}</h2>
      <p className={TEXTE}>
        {e
          ? t("tour.emetteur.actuel", {
              nom: e.nom,
              matricule: e.matricule ?? "—",
              date: e.valide_des
                ? new Intl.DateTimeFormat(langueDesNombres(locale), {
                    dateStyle: "medium",
                    timeZone: "UTC",
                  }).format(new Date(`${e.valide_des}T00:00:00Z`))
                : "—",
            })
          : emetteur.isPending
            ? t("common.loading")
            : emetteur.isSuccess
              ? t("tour.emetteur.aucun")
              : null}
      </p>
      <LectureEnEchec lectures={[emetteur, trouvees]} ou={`${OU}/emetteur`} />
      <div className="mt-2 flex flex-col gap-2">
        <input
          value={texte}
          onChange={(ev) => setTexte(ev.target.value)}
          placeholder={t("tour.emetteur.chercher")}
          aria-label={t("tour.emetteur.chercher")}
          className={CHAMP}
        />
        <label className={TEXTE}>
          {t("tour.emetteur.depuis")}{" "}
          <input
            type="date"
            value={depuis}
            onChange={(ev) => setDepuis(ev.target.value)}
            className={CHAMP}
          />
        </label>
        {choisie === null
          ? candidates.map((o) => (
              <button
                key={o.organisation_id}
                type="button"
                className={BOUTON}
                onClick={() => setChoisie(o)}
              >
                {t("tour.emetteur.designer", { nom: `${o.nom} · ${o.matricule ?? "—"}` })}
              </button>
            ))
          : null}
        {choisie ? (
          <>
            <p className={TEXTE}>
              {t("tour.emetteur.confirmer", {
                nom: `${choisie.nom} · ${choisie.matricule ?? "—"}`,
              })}
            </p>
            <input
              value={motif}
              onChange={(ev) => setMotif(ev.target.value)}
              placeholder={t("common.motif")}
              aria-label={t("common.motif")}
              className={CHAMP}
            />
            <button
              type="button"
              className={BOUTON}
              disabled={designer.isPending || motif.trim() === ""}
              onClick={() => designer.mutate(choisie)}
            >
              {t("tour.enregistrer")}
            </button>
            <button
              type="button"
              className={BOUTON}
              disabled={designer.isPending}
              onClick={() => {
                setChoisie(null);
                setMotif("");
              }}
            >
              {t("common.cancel")}
            </button>
          </>
        ) : null}
      </div>
      {retour ? (
        <p className={classe} role={role}>
          {retour}
        </p>
      ) : null}
    </div>
  );
}
