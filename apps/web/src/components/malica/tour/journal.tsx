/**
 * Tour › Journal d'audit (TOU-10, recette du 27 novembre 2026) : tous les gestes de la plateforme, lus ensemble,
 * du plus récent. Trois journaux de la base y sont réunis : les gestes de la tour, ceux sur une licence, les actes
 * sans tenant. Lecture seule : aucune ligne ne se modifie ni ne s'efface (R7). La base refuse à qui n'est pas
 * opérateur ; l'écran montre ce qu'elle rend et dit le refus dans la langue.
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { RepereDeLaTour } from "@malica/socle/ports/repositories";

import { BOUTON, CARTE, CHAMP, OU, TEXTE, TITRE, dateLisible } from "./commun";
import { Squelette, Vide } from "./ui";

/** La taille d'une page du journal : une constante d'affichage, pas une règle métier. */
const PAGE = 50;

export function LeJournalDAudit() {
  const { t } = useI18n();
  const [prefixe, setPrefixe] = useState("");
  const filtre = prefixe.trim() === "" ? null : prefixe.trim();
  const journal = useInfiniteQuery({
    queryKey: ["tour-journal", filtre],
    initialPageParam: null as RepereDeLaTour | null,
    queryFn: ({ pageParam }) => office().tour.journal(pageParam, PAGE, filtre),
    getNextPageParam: (derniere) => {
      const fin = derniere.length === PAGE ? derniere.at(-1) : undefined;
      return fin ? { le: fin.le, id: fin.id } : null;
    },
  });
  const lignes = journal.data?.pages.flat() ?? [];
  const panne = journal.isError ? texteDeLErreur(journal.error, OU, t("common.error")) : null;

  return (
    <div className={CARTE}>
      <h2 className={TITRE}>{t("tour.journal.titre")}</h2>
      <p className={TEXTE}>{t("tour.journal.aide")}</p>
      <input
        type="search"
        value={prefixe}
        onChange={(e) => setPrefixe(e.target.value)}
        aria-label={t("tour.journal.filtre")}
        placeholder={t("tour.journal.filtre")}
        className={`${CHAMP} w-full`}
        dir="ltr"
      />
      {panne !== null ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {panne}
        </p>
      ) : journal.isPending ? (
        <Squelette lignes={4} />
      ) : lignes.length === 0 ? (
        <Vide titre={t("tour.journal.vide")} texte={t("tour.journal.videAide")} />
      ) : (
        <ol className="divide-y divide-border border border-border">
          {lignes.map((l) => (
            <li
              key={l.id}
              data-journal-ligne
              className="grid gap-x-4 gap-y-1 px-3 py-3 text-[12.5px] sm:grid-cols-[10rem_7rem_1fr]"
            >
              <time dateTime={l.le} dir="ltr" className="num text-muted-foreground">
                {dateLisible(l.le, true)}
              </time>
              <span className="w-fit bg-muted px-2 py-0.5 text-[11.5px] font-medium">
                {t(`tour.journal.source.${l.source}`)}
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="break-words font-mono text-[12.5px] font-medium" dir="ltr">
                  {l.action}
                </p>
                <p className="text-muted-foreground">
                  {l.par_nom ?? l.par_email ?? t("tour.journal.sansAuteur")}
                  {l.objet ? ` · ${l.objet}` : ""}
                </p>
                {l.motif ? <p className="break-words">{l.motif}</p> : null}
              </div>
            </li>
          ))}
        </ol>
      )}
      {journal.hasNextPage ? (
        <button
          type="button"
          onClick={() => void journal.fetchNextPage()}
          disabled={journal.isFetchingNextPage}
          className={`${BOUTON} min-h-[44px]`}
        >
          {t("tour.journal.plusAncien")}
        </button>
      ) : null}
    </div>
  );
}
