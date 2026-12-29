/**
 * Tour › Support (TOU-13) : voir un client SANS le devenir. On cherche une société, on dit POURQUOI on la
 * consulte (le motif est obligatoire), et la base rend sa fiche en nombres : identité, offre, effectifs par rôle,
 * bibliothèque (nombre de pièces, dernier dépôt). Jamais un papier, un nom de membre ni un montant de pièce. Chaque
 * consultation est journalisée côté base (R7) ; l'écran l'annonce avant le geste, pas après. Lecture seule : aucun
 * accès à l'espace du client, aucune modification.
 */
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { libelleDOffre, useCatalogueDesOffres } from "@/hooks/use-offres";
import { useI18n, type MessageKey } from "@/i18n";
import { quantite } from "@/lib/lisible";
import { roleDuCabinet, roleLisible } from "@/lib/role-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { ClientVuParLeSupport, OrganisationEmettrice } from "@malica/socle/ports/repositories";

import { ChoisirUneOrganisation } from "./choisir-une-organisation";
import { ALERTE, BOUTON, CARTE, CHAMP, TEXTE, TITRE, OU, dateLisible, useRetour } from "./commun";

export function LeSupport() {
  const { t, locale } = useI18n();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const [choisie, setChoisie] = useState<OrganisationEmettrice | null>(null);
  const [motif, setMotif] = useState("");
  const [vue, setVue] = useState<ClientVuParLeSupport | null>(null);
  const consulter = useMutation({
    mutationFn: (o: OrganisationEmettrice) =>
      office().tour.consulterUnClient(o.organisation_id, motif.trim()),
    onMutate: () => setRetour(null),
    onSuccess: (v) => setVue(v),
    onError: echec,
  });
  const n = (v: number) => quantite(String(v), locale);
  // Le nom de l'offre et celui du rôle, jamais leur code : une comptabilité a ses propres rôles.
  const catalogue = useCatalogueDesOffres();
  const roleDe = (code: string) =>
    vue?.organisation.kind === "cabinet" ? roleDuCabinet(code, t) : roleLisible(code, t);
  const prete = choisie !== null && motif.trim() !== "" && !consulter.isPending;

  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.support.titre")}</h2>
      <p className={TEXTE}>{t("tour.support.aide")}</p>
      <p className={ALERTE}>{t("tour.support.journalise")}</p>
      <ChoisirUneOrganisation
        choisie={choisie}
        choisir={(o) => {
          setChoisie(o);
          setMotif("");
          setVue(null);
          setRetour(null);
        }}
      />
      {choisie !== null ? (
        <div className="space-y-2">
          <label className="block space-y-1 text-[12.5px]">
            <span>{t("common.motif")}</span>
            <input
              value={motif}
              onChange={(e) => setMotif(e.target.value)}
              className={`${CHAMP} w-full`}
            />
          </label>
          <button
            type="button"
            disabled={!prete}
            onClick={() => consulter.mutate(choisie)}
            className={`${BOUTON} min-h-[44px]`}
          >
            {t("tour.support.consulter")}
          </button>
        </div>
      ) : null}
      {retour !== null ? (
        <p role={role} className={classe}>
          {retour}
        </p>
      ) : null}
      {vue !== null ? (
        <section data-support-vue className="space-y-2 border border-border p-3 text-[12.5px]">
          <p className="font-medium">{t("tour.support.lectureSeule")}</p>
          <LectureEnEchec lectures={[catalogue]} ou={`${OU}/support`} />
          <p>
            {vue.organisation.nom}
            <span className="ms-2 text-muted-foreground" dir="ltr">
              {vue.organisation.matricule ?? "—"} · {vue.organisation.juridiction} ·{" "}
              {vue.organisation.devise}
            </span>
          </p>
          <p className="text-muted-foreground">
            {vue.licence
              ? t("tour.support.licence", {
                  offre: libelleDOffre(catalogue.data, vue.licence.offre_code),
                  statut: t(`tour.licences.statut.${vue.licence.statut}` as MessageKey),
                })
              : t("tour.support.sansLicence")}
          </p>
          <p className="text-muted-foreground">
            {Object.entries(vue.membres)
              .map(([code, nb]) => `${roleDe(code)} ${n(nb)}`)
              .join(" · ") || t("tour.support.sansMembre")}
          </p>
          {vue.bibliotheque ? (
            <p className="text-muted-foreground">
              {t("tour.support.bibliotheque", {
                documents: n(vue.bibliotheque.documents),
                mois: n(vue.bibliotheque.transmis_mois),
                dernier: vue.bibliotheque.dernier_depot_le
                  ? dateLisible(vue.bibliotheque.dernier_depot_le)
                  : "—",
              })}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
