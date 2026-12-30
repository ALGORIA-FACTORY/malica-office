/**
 * Honoraires (maquette du 13 décembre 2026, Dossiers › Honoraires) : la facture Malica du
 * cabinet, puis la facturation de ses clients et sa trésorerie. Les deux dernières suivent les
 * notes d'honoraires, que la tour allume ; éteintes, elles se disent « Bientôt ».
 *
 * La facture Malica est un module du web seulement (`COMMERCE`) : dans l'application
 * installée, la page n'a que les honoraires.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

import { useCabinet } from "@/components/malica/cabinet-context";
import {
  HonorairesDeLaComptabilite,
  type OngletDesHonoraires,
} from "@/components/malica/honoraires-de-la-comptabilite";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useI18n, type MessageKey } from "@/i18n";
import { estComptabiliteInterne } from "@/lib/comptabilite-interne";
import { useNotesDHonoraires } from "@/lib/notes-d-honoraires";

type Vue = "malica" | OngletDesHonoraires;

const FacturesMalica = __COMMERCE__
  ? lazy(() =>
      import("@/components/malica/clients/abonnement-du-client").then((m) => ({
        default: m.FacturesMalica,
      })),
    )
  : null;

const VUES: ReadonlyArray<{ cle: Vue; libelle: MessageKey }> = [
  { cle: "malica", libelle: "cab.abos.factureMalica" },
  { cle: "facturation", libelle: "cab.hono.tab.facturation" },
  { cle: "tresorerie", libelle: "cab.hono.tab.tresorerie" },
];

export const Route = createFileRoute("/_authenticated/cabinet/honoraires")({
  staticData: { titre: "cab.nav.honoraires" },
  validateSearch: (s: Record<string, unknown>): { vue?: Vue } =>
    VUES.some((v) => v.cle === s["vue"]) ? { vue: s["vue"] as Vue } : {},
  component: Honoraires,
});

function Honoraires() {
  const { t } = useI18n();
  const { org } = useCabinet();
  const navigate = useNavigate({ from: "/cabinet/honoraires" });
  const notes = useNotesDHonoraires();
  // La comptabilité interne ne facture pas d'honoraires : seule la facture Malica la concerne.
  const honoraires = notes.ouvertes && !estComptabiliteInterne(org);
  const ouverte = (v: Vue) => (v === "malica" ? FacturesMalica !== null : honoraires);
  // La facture Malica du cabinet ne se montre qu'à qui tient ses abonnements.
  const droits = useMonAcces(org.id).data?.droits ?? [];
  const vues = VUES.filter((v) => v.cle !== "malica" || droits.includes("cabinet.abonnements"));
  const demandee = Route.useSearch().vue;
  const vue: Vue | null =
    vues.find((v) => v.cle === demandee && ouverte(v.cle))?.cle ??
    vues.find((v) => ouverte(v.cle))?.cle ??
    null;

  return (
    <div className="cb-page">
      <header className="cb-entete">
        <div className="cb-entete-titre">
          <h1 className="cb-titre">{t("cab.nav.honoraires")}</h1>
          <div className="cb-seg" role="group" aria-label={t("cab.nav.honoraires")}>
            {vues.map((v) => (
              <button
                key={v.cle}
                type="button"
                aria-pressed={vue === v.cle}
                disabled={!ouverte(v.cle)}
                onClick={() => void navigate({ search: { vue: v.cle }, replace: true })}
              >
                {t(v.libelle)}
                {!ouverte(v.cle) && !notes.lecture.isError ? (
                  <span className="cb-etiq ko">{t("cab.hono.bientot")}</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      </header>
      <LectureEnEchec lectures={[notes.lecture]} ou="routes/_authenticated/cabinet.honoraires" />

      {vue === "malica" && FacturesMalica ? (
        <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
          <FacturesMalica />
        </Suspense>
      ) : vue === "facturation" || vue === "tresorerie" ? (
        <HonorairesDeLaComptabilite vue={vue} />
      ) : (
        <p className="cb-carte cb-bloc text-[14px] text-muted-foreground">{t("cab.hono.vide")}</p>
      )}
    </div>
  );
}
