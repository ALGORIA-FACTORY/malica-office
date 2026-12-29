/**
 * Tour › PME et leurs abonnements (2 novembre 2026, maquette 5).
 *
 * Toutes les PME, avec ou sans cabinet : le résumé d'abord (quelques chiffres,
 * qui sont aussi les filtres), puis la liste, sa recherche collée en haut. Une
 * ligne ouvre « Gérer ». Le filtre, le cabinet et la PME ouverte vivent dans
 * l'adresse : un lien depuis la fiche d'un cabinet rouvre la même vue. Une ou
 * plusieurs lignes cochées ouvrent « Donner », et chaque ligne a le sien.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";

import type { PmeDeLaTour } from "@malica/socle/ports/repositories";

import { PanneauDAvantage } from "@/components/malica/tour/avantage";
import { FicheDeLaPme } from "@/components/malica/tour/fiche-pme";
import { useClientsDeLaTour } from "@/components/malica/tour/donnees";
import { SocietesArchivees } from "@/components/malica/tour/societes-archivees";
import { TableDesPme } from "@/components/malica/tour/table-des-pme";
import {
  BandeauDeChiffres,
  BarreCollante,
  EnTeteDeLaTour,
  FOCUS,
  PuceDeFiltre,
  Squelette,
  Vide,
} from "@/components/malica/tour/ui";
import { useI18n, type MessageKey } from "@/i18n";
import {
  compterParFiltre,
  filtreDeLAdresse,
  FILTRES_PME,
  offresPortees,
  pmeRetenues,
  type FiltrePme,
} from "@/lib/clients-de-la-tour";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { cn } from "@/lib/utils";

interface Recherche {
  filtre?: FiltrePme | undefined;
  cabinet?: string | undefined;
  offre?: string | undefined;
  pme?: string | undefined;
}

export const Route = createFileRoute("/_authenticated/tour/pme")({
  staticData: { titre: "tour.menu.pme" },
  validateSearch: (s: Record<string, unknown>): Recherche => ({
    ...(filtreDeLAdresse(s["filtre"]) !== "tous" ? { filtre: filtreDeLAdresse(s["filtre"]) } : {}),
    ...(typeof s["cabinet"] === "string" ? { cabinet: s["cabinet"] } : {}),
    ...(typeof s["offre"] === "string" ? { offre: s["offre"] } : {}),
    ...(typeof s["pme"] === "string" ? { pme: s["pme"] } : {}),
  }),
  component: LesPmeDeLaTour,
});

const LIBELLE_DU_FILTRE: Record<FiltrePme, MessageKey> = {
  tous: "tour.filtre.tous",
  sans_cabinet: "tour.filtre.sans_cabinet",
  impayes: "tour.filtre.impayes",
  offertes: "tour.filtre.offertes",
  au_quota: "tour.filtre.au_quota",
  suspendus: "tour.filtre.suspendus",
};

function LesPmeDeLaTour() {
  const { t, locale } = useI18n();
  const choix = Route.useSearch();
  const navigate = Route.useNavigate();
  const clients = useClientsDeLaTour();
  const [recherche, setRecherche] = useState("");

  const filtre = choix.filtre ?? "tous";
  const cabinet = choix.cabinet ?? null;
  const offre = choix.offre ?? null;
  const toutes = useMemo(() => clients.data?.pme ?? [], [clients.data]);
  const comptes = useMemo(() => compterParFiltre(toutes), [toutes]);
  const lignes = useMemo(
    () => pmeRetenues(toutes, { filtre, cabinet, offre, recherche }),
    [toutes, filtre, cabinet, offre, recherche],
  );
  const offres = useMemo(() => offresPortees(toutes), [toutes]);
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const [lot, setLot] = useState<PmeDeLaTour[] | null>(null);
  const choisies = useMemo(() => toutes.filter((p) => ids.has(p.id)), [toutes, ids]);
  const cocher = useCallback(
    (qui: readonly string[], oui: boolean) =>
      setIds((avant) => {
        const apres = new Set(avant);
        for (const id of qui)
          if (oui) apres.add(id);
          else apres.delete(id);
        return apres;
      }),
    [],
  );
  const ouverte = choix.pme ? (toutes.find((p) => p.id === choix.pme) ?? null) : null;

  const changer = useCallback(
    (suite: Recherche) => void navigate({ search: (s) => ({ ...s, ...suite }), replace: true }),
    [navigate],
  );
  const fermer = useCallback(() => changer({ pme: undefined }), [changer]);
  const n = new Intl.NumberFormat(locale);
  // Une liste jamais lue ne se compte pas : ni zéro, ni « aucune ».
  const echoue = clients.isError && !clients.data;

  return (
    <div data-tour-pme className={cn("space-y-6", choisies.length > 0 && "pb-20")}>
      <EnTeteDeLaTour surtitre={t("tour.menu.clients")} titre={t("tour.menu.pme")} />

      {clients.isError ? (
        <p role="alert" className="text-[13px] text-etat-stop">
          {texteDeLErreur(clients.error, "routes/_authenticated/tour.pme", t("common.error"))}
        </p>
      ) : null}

      {echoue ? null : (
        <BandeauDeChiffres
          chiffres={FILTRES_PME.map((f) => ({
            cle: f,
            libelle: t(LIBELLE_DU_FILTRE[f]),
            valeur: clients.isPending ? "—" : n.format(comptes[f]),
            ton: f === "impayes" ? "stop" : f === "au_quota" ? "warn" : undefined,
            actif: filtre === f,
            onClick: () => changer({ filtre: f === "tous" || filtre === f ? undefined : f }),
          }))}
        />
      )}

      <div>
        <BarreCollante
          recherche={recherche}
          setRecherche={setRecherche}
          libelle={t("tour.chercher.pme")}
        >
          <select
            value={cabinet ?? ""}
            onChange={(e) => changer({ cabinet: e.target.value || undefined })}
            aria-label={t("tour.filtre.cabinet")}
            className={cn(
              "h-11 max-w-[14rem] border border-border bg-card px-2.5 text-[12.5px]",
              FOCUS,
            )}
          >
            <option value="">{t("tour.filtre.tousCabinets")}</option>
            {(clients.data?.cabinets ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.nom}
              </option>
            ))}
          </select>
          <select
            value={offre ?? ""}
            onChange={(e) => changer({ offre: e.target.value || undefined })}
            aria-label={t("tour.filtre.offre")}
            className={cn("h-11 border border-border bg-card px-2.5 text-[12.5px]", FOCUS)}
          >
            <option value="">{t("tour.filtre.toutesOffres")}</option>
            {offres.map((o) => (
              <option key={o.code} value={o.code}>
                {o.libelle}
              </option>
            ))}
          </select>
          {filtre !== "tous" ? (
            <PuceDeFiltre
              libelle={`${t(LIBELLE_DU_FILTRE[filtre])} ×`}
              actif
              onClick={() => changer({ filtre: undefined })}
            />
          ) : null}
        </BarreCollante>

        <div className="pt-2">
          {clients.isPending ? (
            <Squelette />
          ) : echoue ? null : toutes.length === 0 ? (
            <Vide titre={t("tour.pme.vide.titre")} texte={t("tour.pme.vide.texte")} />
          ) : lignes.length === 0 ? (
            <Vide titre={t("tour.filtre.rien.titre")} texte={t("tour.filtre.rien.texte")} />
          ) : (
            <>
              <TableDesPme
                pme={lignes}
                ouvrir={(p) => changer({ pme: p.id })}
                choix={{ ids, changer: cocher }}
                donner={(p) => setLot([p])}
              />
              <p className="num pt-3 text-[11px] text-muted-foreground">
                {t("tour.decompte", { n: lignes.length, total: toutes.length })}
              </p>
            </>
          )}
        </div>
      </div>

      <SocietesArchivees />

      {choisies.length > 0 && !lot ? (
        <div
          role="region"
          aria-label={t("tour.don.selection")}
          data-barre-de-choix
          className="fixed inset-x-4 bottom-4 z-30 mx-auto flex max-w-[560px] items-center gap-2 border border-border bg-foreground p-2 ps-4 text-background"
        >
          <span className="min-w-0 flex-1 truncate text-[13px]">
            {t("tour.don.choisies", { count: choisies.length })}
          </span>
          <button
            type="button"
            onClick={() => setIds(new Set())}
            className="h-11 px-3 text-[13px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-background"
          >
            {t("tour.avantage.effacer")}
          </button>
          <button
            type="button"
            onClick={() => setLot(choisies)}
            className="h-11 bg-background px-4 text-[13px] font-medium text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-background"
          >
            {t("tour.don.donner")}
          </button>
        </div>
      ) : null}
      {lot ? (
        <PanneauDAvantage
          pme={lot}
          fermer={(accorde) => {
            setLot(null);
            if (accorde)
              cocher(
                lot.map((p) => p.id),
                false,
              );
          }}
        />
      ) : null}
      {ouverte ? <FicheDeLaPme key={ouverte.id} pme={ouverte} fermer={fermer} /> : null}
    </div>
  );
}
