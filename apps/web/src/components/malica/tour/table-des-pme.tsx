/**
 * Les PME et leurs abonnements, en lignes : la liste de la tour et l'onglet
 * « Abonnements » d'un cabinet lisent la même table. Une ligne s'ouvre d'un
 * geste (clic, Entrée) sur la fiche « Gérer ».
 *
 * Avec `choix`, chaque ligne porte sa case : la liste de la tour s'en sert pour
 * donner à plusieurs sociétés d'un coup ; avec `donner`, chaque ligne porte son bouton.
 *
 * Large : six colonnes alignées, chiffres en mono. Étroit (téléphone) : la
 * même ligne se replie en trois lignes de texte, sans défilement horizontal.
 */
import type { PmeDeLaTour } from "@malica/socle/ports/repositories";

import { useI18n } from "@/i18n";
import { etatDeLaPme, offreServie } from "@/lib/clients-de-la-tour";
import { cn } from "@/lib/utils";

import { dateCourte } from "./donnees";
import { Consommation, FOCUS, PastilleDEtat } from "./ui";

const COLONNES =
  "md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_8rem_7rem_7.5rem] md:items-center md:gap-4";

/** Une case de 44 px, dessinée à l'encre du thème. */
const CASE =
  "-ms-3 flex min-h-11 w-11 shrink-0 cursor-pointer items-center justify-center [&>input]:h-[18px] [&>input]:w-[18px] [&>input]:cursor-pointer [&>input]:accent-foreground dark:[&>input]:[color-scheme:dark]";

/** Le bouton « Donner » d'une ligne, et la place qu'il garde dans l'en-tête. */
const DONNER = "ms-3 h-11 w-[5.25rem] shrink-0";

/** Les sociétés choisies, et comment en changer. */
export interface ChoixDesPme {
  ids: ReadonlySet<string>;
  changer: (ids: readonly string[], choisies: boolean) => void;
}

export function TableDesPme({
  pme,
  ouvrir,
  sansCabinet = false,
  choix,
  donner,
}: {
  pme: readonly PmeDeLaTour[];
  ouvrir: (p: PmeDeLaTour) => void;
  /** La colonne du cabinet n'a pas d'objet dans la fiche d'un cabinet. */
  sansCabinet?: boolean;
  choix?: ChoixDesPme;
  donner?: (p: PmeDeLaTour) => void;
}) {
  const { t, locale } = useI18n();
  /*
   * Ce que « Sans facture » et un « Jusqu'au » vide veulent dire, sous la table,
   * seulement quand une ligne les montre (4 novembre 2026 : toutes les lignes
   * les portaient, sans un mot). Ce n'est pas une lecture manquée : « Sans
   * facture », c'est aucune facture émise pour la licence (ou toutes annulées,
   * `facturation.encours_v`) ; « Jusqu'au » est le dernier jour payé, offert ou
   * d'essai (`plateforme.abonnements_couverts`), « — » quand rien n'est couvert.
   */
  const legende = [
    pme.some((p) => etatDeLaPme(p) === "sans_facture") ? t("tour.legende.sansFacture") : null,
    pme.some((p) => p.licence_id && !p.couvert_au) ? t("tour.legende.jusquau") : null,
  ].filter(Boolean);
  const choisies = choix ? pme.filter((p) => choix.ids.has(p.id)).length : 0;
  const toutes = pme.length > 0 && choisies === pme.length;
  return (
    <div data-table-pme>
      <div className={cn("flex items-center", choix && "border-b border-border md:border-b-0")}>
        {choix ? (
          <label className={cn(CASE, "text-[12.5px] max-md:w-auto max-md:gap-3 max-md:ps-3")}>
            <input
              type="checkbox"
              aria-label={t("tour.avantage.tout")}
              checked={toutes}
              ref={(e) => {
                if (e) e.indeterminate = choisies > 0 && !toutes;
              }}
              onChange={(e) =>
                choix.changer(
                  pme.map((p) => p.id),
                  e.target.checked,
                )
              }
            />
            <span aria-hidden className="md:hidden">
              {t("tour.avantage.tout")}
            </span>
          </label>
        ) : null}
        <div
          aria-hidden
          className={cn(
            "hidden min-w-0 flex-1 border-b border-border pb-2 text-[11px] text-muted-foreground",
            COLONNES,
          )}
        >
          <span>{t("tour.col.pme")}</span>
          <span>{sansCabinet ? "" : t("tour.col.cabinet")}</span>
          <span>{t("tour.col.offre")}</span>
          <span>{t("tour.col.lectures")}</span>
          <span>{t("tour.avantage.jusquau")}</span>
          <span className="md:text-end">{t("tour.col.etat")}</span>
        </div>
        {donner ? <span aria-hidden className={cn(DONNER, "invisible max-md:hidden")} /> : null}
      </div>
      <ul aria-label={t("tour.menu.pme")} className="divide-y divide-border">
        {pme.map((p) => (
          <li
            key={p.id}
            data-pme={p.id}
            className={cn(
              "flex items-start md:items-center",
              choix?.ids.has(p.id) && "bg-accent/60",
            )}
          >
            {choix ? (
              <label className={CASE}>
                <input
                  type="checkbox"
                  aria-label={t("tour.avantage.choisir", { nom: p.nom })}
                  checked={choix.ids.has(p.id)}
                  onChange={(e) => choix.changer([p.id], e.target.checked)}
                />
              </label>
            ) : null}
            <button
              type="button"
              onClick={() => ouvrir(p)}
              className={cn(
                "grid w-full min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3.5 text-start hover:bg-accent/60 md:py-3",
                COLONNES,
                FOCUS,
              )}
            >
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-medium">{p.nom}</span>
                <span className="num block truncate text-[11px] text-muted-foreground">
                  <bdi>{p.matricule ?? "—"}</bdi>
                </span>
              </span>
              <span className="col-start-2 row-start-1 md:hidden">
                <PastilleDEtat etat={etatDeLaPme(p)} />
              </span>
              <span className="col-span-2 min-w-0 truncate text-[12.5px] text-muted-foreground md:col-span-1">
                {sansCabinet ? null : (p.cabinet_nom ?? t("tour.direct"))}
                <span className="md:hidden">
                  {sansCabinet ? "" : " · "}
                  <OffreDeLaPme pme={p} vide={t("tour.sansOffre")} />
                </span>
              </span>
              <span className="hidden truncate text-[12.5px] md:block">
                <OffreDeLaPme pme={p} vide="—" />
              </span>
              <span className="col-span-2 flex items-end gap-4 md:col-span-1 md:block">
                <Consommation lues={p.lectures_consommees} droit={p.lectures_droit} />
                <span className="num whitespace-nowrap text-[12px] text-muted-foreground md:hidden">
                  {p.couvert_au
                    ? t("tour.jusquau", { date: dateCourte(p.couvert_au, locale) })
                    : ""}
                </span>
              </span>
              <span className="num hidden text-[12.5px] md:block">
                {dateCourte(p.couvert_au, locale)}
              </span>
              <span className="hidden md:flex md:justify-end">
                <PastilleDEtat etat={etatDeLaPme(p)} />
              </span>
            </button>
            {donner ? (
              p.licence_id ? (
                <button
                  type="button"
                  aria-label={t("tour.don.a", { nom: p.nom })}
                  onClick={() => donner(p)}
                  className={cn(
                    DONNER,
                    "border border-border bg-card text-[12.5px] hover:bg-accent max-md:mt-2",
                    FOCUS,
                  )}
                >
                  {t("tour.don.donner")}
                </button>
              ) : (
                <span aria-hidden className={cn(DONNER, "invisible max-md:hidden")} />
              )
            ) : null}
          </li>
        ))}
      </ul>
      {legende.length > 0 ? (
        <p className="border-t border-border pt-2 text-[11px] text-muted-foreground">
          {legende.join(" ")}
        </p>
      ) : null}
    </div>
  );
}

/** L'offre servie aujourd'hui ; celle du client entre parenthèses quand une autre lui est offerte. */
export function OffreDeLaPme({ pme, vide }: { pme: PmeDeLaTour; vide: string }) {
  const { offre, sienne } = offreServie(pme);
  if (!offre) return <span className="text-muted-foreground">{vide}</span>;
  return (
    <>
      {offre}
      {sienne ? <span className="text-muted-foreground"> ({sienne})</span> : null}
    </>
  );
}
