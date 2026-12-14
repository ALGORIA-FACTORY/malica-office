/**
 * Clients — la page unique de la comptabilité (8 novembre 2026).
 *
 * ============================================================== POURQUOI
 *
 * Le dirigeant d'ALGORIA l'a demandé : « client, mandat, honoraires,
 * abonnement et facturation, et leur édition, dans une seule page — il ne faut
 * pas s'éparpiller ». Les pages « Honoraires » et « Abonnements des clients »
 * n'existent plus : leurs gestes vivent ici.
 *
 *  - Vue Clients : une ligne par société, regroupées par propriétaire
 *    principal ; des filtres comptés disent ce qui reste à faire ; cocher
 *    plusieurs lignes ouvre les actions en lot ; « Ouvrir » ouvre la fiche à
 *    cinq onglets (société et fiche fiscale, propriétaire et places, mandat et
 *    honoraires, abonnement, factures).
 *  - Vue Facturation : les honoraires à émettre et à encaisser, et la facture
 *    Malica que la comptabilité règle.
 *  - Importer une liste, ou ajouter un client : trois champs suffisent ; rien
 *    n'est facturé tant que le dirigeant n'a pas rejoint (A2).
 *
 * Tout vient de l'API ; chaque geste passe par une porte de la base.
 */
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Plus, Upload } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";

import { COMMERCE } from "@/capabilities/coque";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { estComptabiliteInterne } from "@/lib/comptabilite-interne";
import {
  CHAMP,
  FicheClient,
  NouveauClient,
  type OngletFiche,
} from "@/components/malica/clients/fiche-client";
import { ImportClients } from "@/components/malica/clients/import-clients";
import { HonorairesDeLaComptabilite } from "@/components/malica/honoraires-de-la-comptabilite";
import { MalicaNote } from "@/components/malica/office-ui";
import { DemandesDeMandat } from "@/components/malica/DemandesDeMandat";
import { aLeDroit, useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import {
  aFaire,
  correspond,
  couverturesParLicence,
  ficheComplete,
  filtresDe,
  peutAttribuer,
  regrouperParProprietaire,
  type AFaire,
  type FiltreClients,
  type LigneClient,
} from "@/lib/etat-des-clients";
import { initialesDe } from "@/lib/initiales";
import { montant } from "@/lib/lisible";
import { useNotesDHonoraires } from "@/lib/notes-d-honoraires";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { ClientSummary } from "@malica/socle/ports/repositories";

type Vue = "clients" | "facturation";

interface Recherche {
  vue?: "facturation";
  client?: string;
  onglet?: OngletFiche;
}

/** La facture Malica : un module du web seulement (`COMMERCE`). */
const FacturesMalica = __COMMERCE__
  ? lazy(() =>
      import("@/components/malica/clients/abonnement-du-client").then((m) => ({
        default: m.FacturesMalica,
      })),
    )
  : null;

const ONGLETS: readonly OngletFiche[] = ["societe", "acces", "mandat", "abo", "factures"];

export const Route = createFileRoute("/_authenticated/cabinet/clients")({
  head: () => ({
    meta: [
      { title: "Clients de la comptabilité — Malica Office" },
      {
        name: "description",
        content:
          "Les clients de la comptabilité sur une seule page : fiche fiscale, dirigeant et places, mandat et honoraires, abonnement et facturation.",
      },
      { property: "og:title", content: "Clients de la comptabilité — Malica Office" },
      {
        property: "og:description",
        content:
          "Les clients de la comptabilité sur une seule page : fiche fiscale, dirigeant et places, mandat et honoraires, abonnement et facturation.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): Recherche => ({
    ...(s["vue"] === "facturation" ? { vue: "facturation" as const } : {}),
    ...(typeof s["client"] === "string" ? { client: s["client"] } : {}),
    ...(ONGLETS.includes(s["onglet"] as OngletFiche) ? { onglet: s["onglet"] as OngletFiche } : {}),
  }),
  component: CabinetClients,
});

const FILTRE_CLE: Record<FiltreClients, MessageKey> = {
  tous: "cab.cli.filtre.tous",
  fiche: "cab.cli.filtre.fiche",
  relancer: "cab.cli.filtre.relancer",
  sanscollab: "cab.cli.filtre.sanscollab",
  sansabo: "cab.cli.filtre.sansabo",
};

function CabinetClients() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const recherche = Route.useSearch();
  const navigate = useNavigate({ from: "/cabinet/clients" });
  // Les notes d'honoraires s'allument à la tour (éteintes le 12 novembre 2026) :
  // sans elles, la vue Facturation ne porte que la facture de Malica — et rien
  // du tout dans l'application installée, où elle disparaît donc.
  const notes = useNotesDHonoraires();
  const acces = useMonAcces(org.id);
  // Les abonnements et la facture Malica : à qui le référentiel ouvre `cabinet.abonnements`.
  const aUneFacturation =
    (notes.ouvertes || FacturesMalica !== null) && aLeDroit(acces.data, "cabinet.abonnements");
  // La comptabilité interne ne tient pas les honoraires : la vue reste grisée.
  const interne = estComptabiliteInterne(org);
  const vue: Vue =
    recherche.vue === "facturation" && aUneFacturation && !interne ? "facturation" : "clients";

  const expert = acces.data?.role === "expert";

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const etats = useQuery({
    queryKey: ["cab-etat-clients", org.id],
    queryFn: () => office().identity.etatDesClients(org.id),
  });
  const mandats = useQuery({
    queryKey: ["cab-hono-mandats", org.id],
    queryFn: () => office().honoraires.mandats(org.id),
  });
  const membres = useQuery({
    queryKey: ["cab-members", org.id],
    queryFn: () => office().collab.members(org.id),
  });
  const affectations = useQuery({
    queryKey: ["cab-assignments", org.id],
    queryFn: () => office().collab.assignments(org.id),
  });
  // Les noms des offres, sans prix : les prix restent dans le module du web.
  const offres = useQuery({
    queryKey: ["catalogue-offres"],
    queryFn: () => office().facturation.catalogueDesOffres(),
  });

  useMalicaPanel(<MalicaNote>{t("cab.cli.panel")}</MalicaNote>, [locale]);

  const actifs = useMemo(
    () => (clients.data ?? []).filter((c) => c.engagementStatus !== "termine"),
    [clients.data],
  );
  const termines = useMemo(
    // L'archive seule : un refus n'est pas une archive (13 novembre 2026, A6).
    () => (clients.data ?? []).filter((c) => c.engagementStatus === "termine" && c.archive),
    [clients.data],
  );
  const fiches = useQueries({
    queries: actifs.map((c) => ({
      queryKey: ["fiche", c.tenantId],
      queryFn: () => office().identity.ficheCourante(c.tenantId),
    })),
  });

  const collabDe = useMemo(() => {
    // Le collaborateur se nomme ; son adresse seulement à défaut (4.4).
    const parUser = new Map((membres.data ?? []).map((m) => [m.userId, m.nom ?? m.email]));
    const carte = new Map<string, string>();
    for (const a of (affectations.data ?? []).filter((x) => x.active)) {
      const email = parUser.get(a.collaboratorId);
      if (email && !carte.has(a.clientTenantId)) carte.set(a.clientTenantId, email);
    }
    return carte;
  }, [membres.data, affectations.data]);

  const lignes: LigneClient[] = useMemo(() => {
    const etatDe = new Map((etats.data ?? []).map((e) => [e.tenantId, e]));
    const mandatDe = new Map((mandats.data ?? []).map((m) => [m.clientTenantId, m]));
    return couverturesParLicence(
      actifs.map((c, i) => ({
        client: c,
        etat: etatDe.get(c.tenantId),
        fiche: fiches[i]?.isSuccess ? (fiches[i]!.data ?? null) : undefined,
        mandat: mandatDe.get(c.tenantId),
        // Absent tant que les affectations ne sont pas lues : le filtre ne ment pas.
        ...(affectations.data ? { collaborateur: collabDe.get(c.tenantId) ?? null } : {}),
      })),
    );
  }, [actifs, etats.data, mandats.data, fiches, affectations.data, collabDe]);

  const [filtre, setFiltre] = useState<FiltreClients>("tous");
  const [voirTermines, setVoirTermines] = useState(false);
  const [choisis, setChoisis] = useState<Set<string>>(new Set());
  const [nouveau, setNouveau] = useState(false);
  const [importer, setImporter] = useState(false);
  const [annonce, setAnnonce] = useState<string | null>(null);
  const minuterie = useRef<ReturnType<typeof setTimeout> | null>(null);
  const annoncer = (texte: string) => {
    setAnnonce(texte);
    if (minuterie.current) clearTimeout(minuterie.current);
    minuterie.current = setTimeout(() => setAnnonce(null), 3200);
  };
  useEffect(
    () => () => {
      if (minuterie.current) clearTimeout(minuterie.current);
    },
    [],
  );

  const visibles = lignes.filter((l) => correspond(l, filtre));
  const groupes = regrouperParProprietaire(visibles);
  const ouvert = recherche.client
    ? lignes.find((l) => l.client.tenantId === recherche.client)
    : undefined;

  const ouvrir = (tenantId: string, onglet?: OngletFiche) =>
    void navigate({
      search: (s: Recherche) => ({ ...s, client: tenantId, ...(onglet ? { onglet } : {}) }),
    });
  const fermerFiche = () =>
    void navigate({ search: (s: Recherche) => ({ ...(s.vue ? { vue: s.vue } : {}) }) });
  const allerVue = (v: Vue) =>
    void navigate({ search: v === "facturation" ? { vue: "facturation" as const } : {} });

  const libelleOffre = (code: string | null) =>
    (offres.data ?? []).find((o) => o.code === code)?.libelle ?? code ?? "";

  const sources = [clients, etats, mandats];
  const panne = sources.find((s) => s.error)?.error;
  const chargement = sources.some((s) => s.isPending);
  const premierJour = !chargement && !panne && actifs.length === 0;

  return (
    <div className="cab-library cb-page">
      {/* ---- l'en-tête */}
      <header className="cb-entete">
        <h1 className="cb-titre">{t("cab.cli.titre")}</h1>
        {expert && !premierJour ? (
          <div className="cb-biblio-outils">
            {termines.length > 0 ? (
              <button
                type="button"
                className="cb-bouton"
                aria-expanded={voirTermines}
                onClick={() => {
                  setVoirTermines(true);
                  requestAnimationFrame(() =>
                    document
                      .getElementById("cb-mandats-termines")
                      ?.scrollIntoView({ block: "start", behavior: "smooth" }),
                  );
                }}
              >
                {t("cab.clients.termines.titre")} · <span className="num">{termines.length}</span>
              </button>
            ) : null}
            <button type="button" onClick={() => setImporter(true)} className="cb-bouton">
              <Upload className="h-4 w-4" aria-hidden />
              {t("cab.cli.importer")}
            </button>
            <button type="button" onClick={() => setNouveau(true)} className="cb-bouton" data-plein>
              <Plus className="h-4 w-4" aria-hidden />
              {t("cab.cli.ajouter")}
            </button>
          </div>
        ) : null}
      </header>
      {/* ---- les sociétés qui demandent un mandat : visibles dès l'arrivée */}
      <DemandesDeMandat cabinetId={org.id} />

      {panne ? (
        <div role="alert" className="rounded-xl border border-border bg-card p-4">
          <p>{texteDeLErreur(panne, "cabinet.clients", t("common.error"))}</p>
          <button
            type="button"
            className="mt-2 min-h-[44px] underline"
            onClick={() => {
              for (const s of sources) void s.refetch();
            }}
          >
            {t("doc.retry")}
          </button>
        </div>
      ) : chargement ? (
        <p role="status">{t("common.loading")}</p>
      ) : premierJour ? (
        <div className="space-y-6">
          <PremierJour
            expert={expert}
            confie={Boolean(acces.data) && !expert}
            importer={() => setImporter(true)}
            ajouter={() => setNouveau(true)}
          />
          {/* Plus aucun client actif : l'archive des mandats terminés reste à portée (F-07). */}
          {termines.length > 0 ? <Termines termines={termines} /> : null}
        </div>
      ) : (
        <>
          {/* ---- les deux vues */}
          <div
            role="tablist"
            className={cn(
              "flex gap-1 border-b border-border",
              !(aUneFacturation || interne) && "hidden",
            )}
          >
            {(["clients", "facturation"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={vue === v}
                onClick={() => (v === "facturation" && interne ? undefined : allerVue(v))}
                disabled={v === "facturation" && interne}
                title={v === "facturation" && interne ? t("cab.cli.grise.externe") : undefined}
                className={cn(
                  "-mb-px h-10 border-b-2 px-3 text-[14px]",
                  vue === v
                    ? "border-foreground font-semibold text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t(v === "clients" ? "cab.cli.vue.clients" : "cab.cli.vue.facturation")}
              </button>
            ))}
          </div>

          {vue === "clients" ? (
            <div className="cab-entre space-y-3">
              <div className="cb-biblio-outils" role="group" aria-label={t("cab.cli.filtres")}>
                {filtresDe(interne).map((f) => {
                  const n = lignes.filter((l) => correspond(l, f)).length;
                  return (
                    <button
                      key={f}
                      type="button"
                      className="cb-puce"
                      aria-pressed={filtre === f}
                      onClick={() => setFiltre(f)}
                    >
                      {t(FILTRE_CLE[f])}
                      <span className="num cb-puce-n">{n}</span>
                    </button>
                  );
                })}
              </div>

              <div className="cb-table-clients" role="table" aria-label={t("cab.cli.titre")}>
                <div className="cb-table-clients-tete" role="row">
                  <span role="columnheader" />
                  <span role="columnheader">{t("cab.cli.col.client")}</span>
                  <span role="columnheader">{t("cab.cli.col.dirigeant")}</span>
                  <span role="columnheader">{t("cab.cli.col.collab")}</span>
                  <span role="columnheader">{t("cab.cli.col.abo")}</span>
                  <span role="columnheader">{t("cab.cli.col.aFaire")}</span>
                  <span role="columnheader" />
                </div>
                {groupes.map((g) => (
                  <div key={g.licenceId ?? g.lignes[0]!.client.tenantId} role="rowgroup">
                    {g.licenceId ? (
                      <div className="cb-table-clients-groupe">
                        <span>
                          <strong>{g.titulaire ?? "—"}</strong> · {t("cab.cli.groupe.proprietaire")}
                        </span>
                        <span>
                          {t("cab.cli.groupe.detail", {
                            offre: libelleOffre(g.lignes[0]!.etat?.forfaitOffre ?? null),
                            societes: g.lignes[0]!.etat?.organisations ?? g.lignes.length,
                            places: `${g.lignes[0]!.etat?.siegesOccupes ?? 0} / ${g.lignes[0]!.etat?.siegesInclus ?? 0}`,
                          })}
                        </span>
                      </div>
                    ) : null}
                    {g.lignes.map((l) => (
                      <Ligne
                        key={l.client.tenantId}
                        l={l}
                        offre={libelleOffre(l.etat?.accesOffre ?? null)}
                        libelleOffre={libelleOffre}
                        coche={choisis.has(l.client.tenantId)}
                        cocher={() => {
                          const s = new Set(choisis);
                          if (s.has(l.client.tenantId)) s.delete(l.client.tenantId);
                          else s.add(l.client.tenantId);
                          setChoisis(s);
                        }}
                        ouvrir={(o) => ouvrir(l.client.tenantId, o)}
                        expert={expert}
                      />
                    ))}
                  </div>
                ))}
                {visibles.length === 0 ? (
                  <p className="cb-note cb-table-clients-vide">{t("cab.cli.filtre.vide")}</p>
                ) : null}
              </div>

              {termines.length > 0 ? <Termines termines={termines} ouvert={voirTermines} /> : null}
            </div>
          ) : (
            <div className="cab-entre space-y-8">
              {notes.ouvertes ? <HonorairesDeLaComptabilite /> : null}
              {FacturesMalica ? (
                <section className="space-y-2">
                  <h2 className="text-[17px] font-semibold">{t("cab.cli.malica.titre")}</h2>
                  <p className="max-w-[70ch] text-[12.5px] text-muted-foreground">
                    {t("cab.cli.malica.lede")}
                  </p>
                  <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
                    <FacturesMalica />
                  </Suspense>
                </section>
              ) : null}
            </div>
          )}
        </>
      )}

      {/* ---- les actions en lot */}
      {expert && choisis.size > 0 && !ouvert && !importer && !nouveau ? (
        <BarreDeLot
          choisis={lignes.filter((l) => choisis.has(l.client.tenantId))}
          offres={offres.data ?? []}
          membres={membres.data ?? []}
          vider={() => setChoisis(new Set())}
          annoncer={annoncer}
        />
      ) : null}

      {ouvert ? (
        <FicheClient
          key={ouvert.client.tenantId}
          client={ouvert.client}
          etat={ouvert.etat}
          mandat={ouvert.mandat}
          offres={offres.data ?? []}
          expert={expert}
          ongletInitial={
            recherche.onglet ??
            (ouvert.fiche !== undefined && !ficheComplete(ouvert.fiche) ? "societe" : "abo")
          }
          fermer={fermerFiche}
          annoncer={annoncer}
          parLaLicence={ouvert.parLaLicence ?? null}
          societesDeLaLicence={
            ouvert.etat?.licenceId
              ? lignes
                  .filter((x) => x.etat?.licenceId === ouvert.etat?.licenceId)
                  .map((x) => x.client.name)
              : []
          }
        />
      ) : null}
      {nouveau ? (
        <NouveauClient
          fermer={() => setNouveau(false)}
          ouvrir={(id, onglet) => {
            setNouveau(false);
            ouvrir(id, onglet);
          }}
          annoncer={annoncer}
        />
      ) : null}
      {importer ? (
        <ImportClients
          fermer={() => setImporter(false)}
          offres={offres.data ?? []}
          commerce={COMMERCE}
        />
      ) : null}

      {annonce ? (
        <div
          role="status"
          className="cab-monte fixed bottom-6 start-6 z-[60] max-w-[min(520px,calc(100vw-48px))] rounded-xl bg-[#17231c] px-4 py-3 text-[13px] text-white shadow-[0_12px_32px_rgba(16,24,40,0.25)]"
        >
          {annonce}
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------- le premier jour */

function PremierJour({
  expert,
  confie,
  importer,
  ajouter,
}: {
  expert: boolean;
  /** Un membre qui n'est pas l'expert : ses dossiers lui sont confiés, il n'en fait pas entrer (D-12). */
  confie: boolean;
  importer: () => void;
  ajouter: () => void;
}) {
  const { t } = useI18n();
  if (confie) {
    return (
      <div className="cab-entre flex flex-col items-center gap-3 py-12 text-center">
        <h2 className="text-[22px] font-bold tracking-[-0.02em]">
          {t("cab.cli.vide.confie.titre")}
        </h2>
        <p className="max-w-[560px] text-[15px] leading-[1.5] text-muted-foreground">
          {t("cab.cli.vide.confie.lede")}
        </p>
      </div>
    );
  }
  return (
    <div className="cab-entre flex flex-col items-center gap-5 py-12 text-center">
      <span className="cab-pop flex h-16 w-16 items-center justify-center rounded-2xl bg-[#e8f6ed]">
        <svg
          width="30"
          height="30"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#168b50"
          strokeWidth="2"
          aria-hidden
        >
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.5a3.5 3.5 0 010 7M18 14.8c2 .6 3.2 2.4 3.5 5.2" />
        </svg>
      </span>
      <h2 className="text-[28px] font-bold tracking-[-0.02em]">{t("cab.cli.vide.titre")}</h2>
      <p className="max-w-[560px] text-[15px] leading-[1.5] text-muted-foreground">
        {t("cab.cli.vide.lede")}
      </p>
      {expert ? (
        <div className="grid w-full max-w-[760px] gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={importer}
            className="cab-pulse flex flex-col gap-1.5 rounded-2xl border border-[#c9e2d3] bg-card p-5 text-start hover:border-[#168b50]"
          >
            <span className="text-[16px] font-bold">{t("cab.cli.importer")}</span>
            <span className="text-[13px] leading-[1.45] text-muted-foreground">
              {t("cab.cli.vide.importer")}
            </span>
          </button>
          <button
            type="button"
            onClick={ajouter}
            className="flex flex-col gap-1.5 rounded-2xl border border-border bg-card p-5 text-start hover:border-text-2"
          >
            <span className="text-[16px] font-bold">{t("cab.cli.ajouter")}</span>
            <span className="text-[13px] leading-[1.45] text-muted-foreground">
              {t("cab.cli.vide.ajouter")}
            </span>
          </button>
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t("cab.cli.reserve.expert")}</p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- une ligne */

const TON_A_FAIRE: Record<AFaire, string> = {
  attenteSociete: "nu",
  fiche: "am",
  inviter: "am",
  expiree: "ko",
  relancer: "az",
  aboEnAttente: "az",
  aboNonCouvert: "ko",
  superviser: "az",
  aJour: "ok",
};

function Ligne({
  l,
  offre,
  libelleOffre,
  coche,
  cocher,
  ouvrir,
  expert,
}: {
  l: LigneClient;
  offre: string;
  libelleOffre: (code: string | null) => string;
  coche: boolean;
  cocher: () => void;
  ouvrir: (onglet?: OngletFiche) => void;
  expert: boolean;
}) {
  const { t, locale } = useI18n();
  const { client, etat } = l;
  const date = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(iso))
      : "";

  // Un mandat seulement demandé ne dit rien de la société (3.3) : la base ne
  // rend ni le dirigeant ni son invitation, et l'écran le dit en un mot.
  const dirigeant: { nom: string; pastille: string; ton: string; geste?: string; aide?: string } =
    client.engagementStatus === "propose"
      ? {
          nom: t("cab.cli.mandat.demande"),
          pastille: t("cab.cli.mandat.attenteSociete"),
          ton: "nu",
        }
      : etat?.dirigeantPresent
        ? {
            nom: etat.titulaireNom ?? t("cab.cli.dir.present"),
            pastille: t("cab.cli.dir.rejoint"),
            ton: "ok",
          }
        : etat?.invitationEmail
          ? {
              nom: etat.invitationEmail,
              pastille: etat.invitationExpiree
                ? t("cab.cli.dir.pastille.expiree")
                : t("cab.cli.dir.pastille.invite"),
              ton: etat.invitationExpiree ? "ko" : "az",
              geste: t("cab.cli.dir.relancer"),
              aide: etat.invitationExpiree
                ? t("cab.cli.dir.expiree")
                : t("cab.cli.dir.envoyee", { date: date(etat.invitationEnvoyee) }),
            }
          : {
              nom: "—",
              pastille: t("cab.cli.dir.pastille.personne"),
              ton: "nu",
              geste: t("cab.cli.dir.inviterLien"),
              aide: t("cab.cli.dir.personne"),
            };
  // La comptabilité interne ne tient pas d'abonnement : rien à proposer (D-03).
  const interne = etat?.origine === "interne";
  // Sans droit sur l'abonnement, la ligne ne dit pas « à proposer » (D-01) : elle dit pourquoi.
  const aboSansDroit =
    etat !== undefined && !etat.accesStatut && !l.parLaLicence && !peutAttribuer(etat);
  const abo: { titre: string; pastille: string; ton: string } = interne
    ? { titre: "—", pastille: t("cab.cli.interne.sansObjet"), ton: "nu" }
    : aboSansDroit
      ? {
          titre: t("cab.cli.abo.ligne.aucun"),
          pastille:
            etat?.origine === "inscrite_seule"
              ? t("cab.cli.abo.ligne.sienne")
              : t("cab.cli.abo.ligne.apresMandat"),
          ton: "nu",
        }
      : l.parLaLicence
        ? {
            titre: libelleOffre(l.parLaLicence),
            pastille: t("cab.cli.abo.pastille.licence"),
            ton: "nu",
          }
        : !etat?.accesStatut
          ? {
              titre: t("cab.cli.abo.ligne.aucun"),
              pastille: t("cab.cli.abo.pastille.nonCouvert"),
              ton: "ko",
            }
          : etat.accesStatut === "propose"
            ? { titre: offre, pastille: t("cab.cli.abo.pastille.propose"), ton: "az" }
            : {
                titre: offre,
                pastille:
                  etat.relaiOffre && etat.relaiLe
                    ? t("cab.cli.abo.ligne.relai", {
                        offre: libelleOffre(etat.relaiOffre),
                        date: date(etat.relaiLe),
                      })
                    : etat.descenteOffre
                      ? t("cab.cli.abo.ligne.descente")
                      : t("cab.cli.abo.pastille.paye"),
                ton: "ok",
              };
  const faire = aFaire(l);
  const ongletDuFaire: OngletFiche | undefined =
    faire === "fiche"
      ? "societe"
      : faire === "inviter" || faire === "expiree" || faire === "relancer"
        ? "acces"
        : faire === "aboEnAttente" || faire === "aboNonCouvert"
          ? "abo"
          : undefined;

  return (
    <div className="cb-table-clients-ligne" role="row">
      <span role="cell">
        {expert ? (
          <input
            type="checkbox"
            checked={coche}
            onChange={cocher}
            aria-label={t("cab.cli.choisir", { client: client.name })}
            className="cb-case"
          />
        ) : null}
      </span>
      <span role="cell" className="cb-table-clients-client">
        <span className="cb-ini" data-clair aria-hidden>
          {initialesDe(client.name)}
        </span>
        <span className="cb-carte-client-nom">
          <button type="button" onClick={() => ouvrir()}>
            <b>{client.name}</b>
          </button>
          <span className="num">{client.legalId ?? "—"}</span>
        </span>
      </span>
      <span role="cell" className="cb-table-clients-pile" title={dirigeant.aide}>
        <span className="cb-table-clients-texte">{dirigeant.nom}</span>
        <span className="cb-table-clients-sous">
          <span className="cb-etiq" data-ton={dirigeant.ton}>
            {dirigeant.pastille}
          </span>
          {dirigeant.geste && expert ? (
            <button type="button" className="cb-lien" onClick={() => ouvrir("acces")}>
              {dirigeant.geste}
            </button>
          ) : null}
        </span>
      </span>
      <span role="cell">
        {l.collaborateur ? (
          <span className="cb-table-clients-collab">
            <span className="cb-ini" data-mini aria-hidden>
              {initialesDe(l.collaborateur)}
            </span>
            {l.collaborateur}
          </span>
        ) : l.collaborateur === null && client.engagementStatus !== "propose" && expert ? (
          <button type="button" className="cb-bouton" data-petit onClick={() => ouvrir("acces")}>
            {t("cab.cli.affecter")}
          </button>
        ) : (
          <span className="cb-table-clients-sous">—</span>
        )}
      </span>
      <button
        type="button"
        role="cell"
        className="cb-table-clients-pile"
        onClick={() => ouvrir("abo")}
      >
        <span className="cb-table-clients-texte">{abo.titre}</span>
        <span className="cb-table-clients-sous">
          <span className="cb-etiq" data-ton={abo.ton}>
            {abo.pastille}
          </span>
        </span>
      </button>
      <span role="cell">
        <button
          type="button"
          className="cb-etiq"
          data-ton={TON_A_FAIRE[faire]}
          onClick={() => ouvrir(ongletDuFaire)}
        >
          {t(`cab.cli.afaire.${faire}`, { count: client.aTraiter })}
        </button>
      </span>
      <span role="cell">
        <button type="button" onClick={() => ouvrir()} className="cb-bouton" data-petit>
          {t("cab.cli.ouvrir")}
        </button>
      </span>
    </div>
  );
}

/* ------------------------------------------------------- les mandats clos */

function Termines({
  termines,
  ouvert = false,
}: {
  termines: readonly ClientSummary[];
  ouvert?: boolean;
}) {
  const { t, locale } = useI18n();
  const date = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(
          new Date(`${iso.slice(0, 10)}T00:00:00Z`),
        )
      : "—";
  return (
    <details
      id="cb-mandats-termines"
      className="rounded-xl border border-border bg-card"
      open={ouvert || undefined}
    >
      <summary className="cursor-pointer px-4 py-3 text-[13px] font-semibold">
        {t("cab.clients.termines.titre")}{" "}
        <span className="num ms-1 text-muted-foreground">{termines.length}</span>
      </summary>
      <ul className="divide-y divide-border border-t border-border">
        {termines.map((c) => (
          <li
            key={`${c.tenantId}:${c.mandatDepuis ?? ""}`}
            className="flex flex-wrap justify-between gap-2 px-4 py-3"
          >
            <span className="text-[13px] font-medium">{c.name}</span>
            <span className="num text-[11px] text-muted-foreground">
              {t("cab.clients.termines.periode", {
                debut: date(c.mandatDepuis),
                fin: date(c.mandatJusquau),
              })}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/* --------------------------------------------------------- la barre de lot */

type GesteDeLot = "collab" | "mandat" | "abo" | "relancer";

function BarreDeLot({
  choisis,
  offres,
  membres,
  vider,
  annoncer,
}: {
  choisis: readonly LigneClient[];
  offres: ReadonlyArray<{ code: string; libelle: string }>;
  membres: ReadonlyArray<{ userId: string; email: string }>;
  vider: () => void;
  annoncer: (texte: string) => void;
}) {
  const { t } = useI18n();
  const { org } = useCabinet();
  const qc = useQueryClient();
  const [geste, setGeste] = useState<GesteDeLot | null>(null);
  const [valeur, setValeur] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);

  const appliquer = useMutation({
    mutationFn: async () => {
      let faits = 0;
      let passes = 0;
      for (const l of choisis) {
        const id = l.client.tenantId;
        if (geste === "collab") {
          await office().collab.assign({
            cabinetTenantId: org.id,
            clientTenantId: id,
            collaboratorId: valeur,
          });
          faits++;
        } else if (geste === "mandat") {
          await office().honoraires.definirMandat({
            cabinetTenantId: org.id,
            clientTenantId: id,
            mode: "forfait",
            frequence: "mensuelle",
            jourFacturation: l.mandat?.jourFacturation ?? 1,
            forfait: valeur,
            tauxHoraire: null,
            delaiPaiementJours: l.mandat?.delaiPaiementJours ?? 30,
            couverture: l.mandat?.couverture ?? [],
          });
          faits++;
        } else if (geste === "abo") {
          if (l.etat?.accesStatut || !__COMMERCE__) passes++;
          else {
            const { proposerAbonnement } = await import("@/components/malica/clients/proposer");
            await proposerAbonnement(org.id, id, valeur);
            faits++;
          }
        } else if (geste === "relancer") {
          if (l.etat?.dirigeantPresent || !l.etat?.invitationEmail) passes++;
          else {
            await office().identity.inviterContact(id, l.etat.invitationEmail);
            faits++;
          }
        }
      }
      return { faits, passes };
    },
    onSuccess: async ({ faits, passes }) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["cab-etat-clients", org.id] }),
        qc.invalidateQueries({ queryKey: ["cab-hono-mandats", org.id] }),
        qc.invalidateQueries({ queryKey: ["cab-assignments", org.id] }),
      ]);
      annoncer(t("cab.cli.lot.ok", { faits, passes }));
      setGeste(null);
      setValeur("");
      vider();
    },
    onError: (e: unknown) => setErreur(texteDeLErreur(e, "cabinet.clients.lot", t("common.error"))),
  });

  const GESTES_DU_CABINET: Array<{ id: GesteDeLot; cle: MessageKey }> = [
    { id: "collab", cle: "cab.cli.lot.collab" },
    { id: "mandat", cle: "cab.cli.lot.mandat" },
    ...(COMMERCE ? [{ id: "abo" as const, cle: "cab.cli.lot.abo" as MessageKey }] : []),
    { id: "relancer", cle: "cab.cli.lot.relancer" },
  ];
  // La comptabilité interne ne tient ni le mandat ni l'abonnement : ces gestes sont retirés.
  const GESTES = estComptabiliteInterne(org)
    ? GESTES_DU_CABINET.filter((g) => g.id !== "mandat" && g.id !== "abo")
    : GESTES_DU_CABINET;
  const pret = geste === "relancer" || valeur !== "";

  return (
    <div className="cab-monte fixed bottom-6 start-1/2 z-40 w-[min(960px,calc(100vw-32px))] -translate-x-1/2 rounded-2xl bg-[#17231c] p-3 text-[13px] text-white shadow-[0_12px_32px_rgba(16,24,40,0.25)]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="px-1.5">{t("cab.cli.lot.choisis", { count: choisis.length })}</span>
        {GESTES.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={geste === g.id}
            onClick={() => {
              setGeste(geste === g.id ? null : g.id);
              setValeur("");
              setErreur(null);
            }}
            className={cn(
              "h-8 rounded-lg border px-3 text-[12.5px]",
              geste === g.id
                ? "border-white bg-white text-[#17231c]"
                : "border-[#3c4a42] hover:border-white",
            )}
          >
            {t(g.cle)}
          </button>
        ))}
        <button
          type="button"
          onClick={vider}
          aria-label={t("cab.cli.lot.vider")}
          className="ms-auto h-8 w-8 rounded-lg text-[16px] text-[#c4c8cf] hover:text-white"
        >
          ×
        </button>
      </div>
      {geste ? (
        <form
          className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#3c4a42] pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (pret && !appliquer.isPending) appliquer.mutate();
          }}
        >
          {geste === "collab" ? (
            <select
              aria-label={t("cab.cli.lot.collab")}
              value={valeur}
              onChange={(e) => setValeur(e.target.value)}
              className={cn(CHAMP, "mt-0 max-w-[280px] text-foreground")}
            >
              <option value="">{t("cab.cli.lot.collab.choisir")}</option>
              {membres.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.email}
                </option>
              ))}
            </select>
          ) : geste === "mandat" ? (
            <input
              type="number"
              min={0}
              step="0.001"
              aria-label={t("cab.cli.lot.mandat.montant")}
              placeholder={t("cab.cli.lot.mandat.montant")}
              value={valeur}
              onChange={(e) => setValeur(e.target.value)}
              className={cn(CHAMP, "num mt-0 max-w-[220px] text-foreground")}
            />
          ) : geste === "abo" ? (
            <select
              aria-label={t("cab.cli.lot.abo")}
              value={valeur}
              onChange={(e) => setValeur(e.target.value)}
              className={cn(CHAMP, "mt-0 max-w-[240px] text-foreground")}
            >
              <option value="">{t("cab.cli.lot.abo.choisir")}</option>
              {offres.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.libelle}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-[#c4c8cf]">{t("cab.cli.lot.relancer.lede")}</span>
          )}
          <span className="text-[12px] text-[#c4c8cf]">
            {t(`cab.cli.lot.${geste}.note` as MessageKey)}
          </span>
          <button
            type="submit"
            disabled={!pret || appliquer.isPending}
            className="ms-auto h-9 rounded-lg bg-white px-4 font-semibold text-[#17231c] disabled:opacity-40"
          >
            {t("cab.cli.lot.appliquer", { count: choisis.length })}
          </button>
          {erreur ? (
            <p role="alert" className="w-full text-[12.5px] text-[#ffb4a8]">
              {erreur}
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
