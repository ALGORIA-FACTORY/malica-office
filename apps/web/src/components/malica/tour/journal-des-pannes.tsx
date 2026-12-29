/**
 * Le journal des pannes, dans la tour — pour tous les utilisateurs (le dirigeant, 23 novembre
 * 2026 : « sur la tour uniquement je dois voir ces problèmes et ce journal »).
 *
 * « Ce qui n'a pas marché » a quitté les Réglages de l'application : le client garde
 * « Signaler un problème », et ses refus lui sont dits au moment du geste. Ici, l'opérateur
 * lit tout, du plus récent : les pannes consignées dans un dossier, et les traces hors
 * dossier (panne d'écran, plantage, signalement d'une personne). Un dossier se marque
 * « tout est réglé », et une trace hors dossier se clôt, chacun après confirmation : rien n'est
 * effacé (R7), la liste ne montre plus que ce qui reste à traiter.
 * La base ne rend ce journal qu'à l'opérateur (`tour.pannes`).
 */
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";
import type { PanneDeLaTour, RepereDeLaTour } from "@malica/socle/ports/repositories";

import { BOUTON, CARTE, SECONDAIRE, TEXTE, TITRE, OU, dateLisible, ltr, useRetour } from "./commun";

const CLE = ["tour-pannes"] as const;
/** La taille d'une page du journal : une constante d'affichage, pas une règle métier. */
const PAGE = 50;

export function LeJournalDesPannes() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { retour, setRetour, echec, classe, role } = useRetour();
  const pannes = useInfiniteQuery({
    queryKey: CLE,
    initialPageParam: null as RepereDeLaTour | null,
    queryFn: ({ pageParam }) => office().tour.pannes(pageParam, PAGE),
    getNextPageParam: (derniere) => {
      const fin = derniere.length === PAGE ? derniere.at(-1) : undefined;
      return fin ? { le: fin.at, id: fin.id } : null;
    },
  });
  /** La ligne dont le geste attend sa confirmation. */
  const [ouverte, setOuverte] = useState<string | null>(null);
  const clore = useMutation({
    mutationFn: (p: PanneDeLaTour) =>
      p.source === "dossier" && p.tenant_id
        ? office().tour.reglerLesPannes(p.tenant_id)
        : office().tour.cloreLeSignalement(p.id),
    onSuccess: async () => {
      setRetour(t("tour.fait"));
      setOuverte(null);
      await qc.invalidateQueries({ queryKey: CLE });
    },
    onError: echec,
  });
  const lignes = pannes.data?.pages.flat() ?? [];
  // Un seul « tout est réglé » par dossier : sur sa panne la plus récente.
  const premieres = new Set(
    lignes
      .filter((p) => p.source === "dossier" && p.tenant_id)
      .map((p) => p.tenant_id)
      .map((id) => lignes.find((p) => p.tenant_id === id && p.source === "dossier")!.id),
  );
  const phrase = retour ? (
    <p className={classe} role={role}>
      {retour}
    </p>
  ) : null;

  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.pannes")}</h2>
      <p className={TEXTE}>{t("tour.pannes.sous")}</p>
      <LectureEnEchec lectures={[pannes]} ou={`${OU}/journal-des-pannes`} />
      {pannes.isSuccess && lignes.length === 0 ? (
        <p className={TEXTE}>{t("tour.pannes.aucune")}</p>
      ) : null}
      {lignes.map((p) => {
        const societe = p.societe ?? "—";
        const dossier = p.source === "dossier";
        return (
          <div
            key={`${p.source}-${p.id}`}
            className="border-t border-border pt-2"
            data-panne={p.id}
          >
            {/* Le message technique tel quel : la tour est l'outil des opérateurs, pas du client. */}
            <p className="break-words text-[13px] font-medium">{p.message}</p>
            <p className={TEXTE}>
              {t(`tour.pannes.source.${p.source}`)} ·{" "}
              <bdi>{p.societe ?? t("tour.pannes.horsDossier")}</bdi>
              {" · "}
              {ltr(dateLisible(p.at, true))}
            </p>
            <p className={`${TEXTE} break-all`}>
              <bdi dir="ltr">
                {p.ou}
                {p.version ? ` · ${p.version}` : ""}
                {p.plateforme ? ` · ${p.plateforme}` : ""}
              </bdi>
            </p>
            {ouverte === p.id ? (
              <div className="mt-2 flex flex-col gap-2">
                <p className="text-[13px] font-medium text-foreground">
                  {dossier
                    ? t("tour.pannes.effet.dossier", { societe })
                    : t("tour.pannes.effet.signalement")}
                </p>
                <span className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={`${BOUTON} min-h-11`}
                    disabled={clore.isPending}
                    onClick={() => clore.mutate(p)}
                  >
                    {t("tour.licences.confirmer")}
                  </button>
                  <button
                    type="button"
                    className={`${SECONDAIRE} min-h-11`}
                    disabled={clore.isPending}
                    onClick={() => {
                      setOuverte(null);
                      setRetour(null);
                    }}
                  >
                    {t("common.cancel")}
                  </button>
                </span>
                {phrase}
              </div>
            ) : !dossier || premieres.has(p.id) ? (
              <button
                type="button"
                className={`${SECONDAIRE} mt-1 min-h-11`}
                disabled={clore.isPending}
                onClick={() => {
                  setOuverte(p.id);
                  setRetour(null);
                }}
              >
                {dossier ? t("tour.pannes.regler", { societe }) : t("tour.pannes.clore")}
              </button>
            ) : null}
          </div>
        );
      })}
      {pannes.hasNextPage ? (
        <button
          type="button"
          onClick={() => void pannes.fetchNextPage()}
          disabled={pannes.isFetchingNextPage}
          className={`${BOUTON} min-h-[44px]`}
        >
          {t("tour.pannes.plusAncien")}
        </button>
      ) : null}
      {ouverte === null ? phrase : null}
    </div>
  );
}
