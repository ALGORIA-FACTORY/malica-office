/**
 * Logiciel — les écritures d'un client sortent vers son logiciel comptable (maquette L2 à L4
 * du 14 décembre 2026).
 *
 * Les clients en pastilles, chacun avec son logiciel (Odoo, Sage) ; puis trois onglets :
 * Exporter (quoi, période, format, aperçu, lot), Historique (les lots et leur import), Plan et
 * codes (le logiciel du client, son plan importé, la traduction des codes). Quand un seul plan
 * sert tous les clients, Plan et codes se règle dans Réglages et l'onglet disparaît.
 *
 * ============================================================== POURQUOI
 *
 * Un cabinet qui ne peut pas partir n'est pas un client, c'est un otage. Cet écran ne montre
 * rien qu'il n'ait lu : les mandats viennent des engagements, le logiciel du choix daté du
 * dossier, l'aperçu et ses contrôles du serveur. Le fichier ne transite par aucun serveur de
 * fichiers : l'API rend son contenu, le navigateur en fait un téléchargement. Ce qui reste en
 * base est le lot daté, et il ne s'efface pas.
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { ExporterVersLeLogiciel } from "@/components/malica/exporter-vers-le-logiciel";
import { HistoriqueDesLots } from "@/components/malica/historique-des-lots";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { PlanEtCodes } from "@/components/malica/plan-du-logiciel";
import { EmptyState, MalicaNote } from "@/components/malica/office-ui";
import { aujourdHui, usePlanDuLogiciel } from "@/hooks/use-plan-du-logiciel";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";
import { office } from "@/verticals/malica-office/composition";

const ONGLETS = [
  { id: "exporter", titre: "cab.logiciel.onglet.exporter" },
  { id: "historique", titre: "cab.logiciel.onglet.historique" },
  { id: "plan", titre: "cab.logiciel.onglet.plan" },
] as const satisfies ReadonlyArray<{ id: string; titre: MessageKey }>;
type Onglet = (typeof ONGLETS)[number]["id"];

export const Route = createFileRoute("/_authenticated/cabinet/export")({
  staticData: { titre: "cab.nav.export" },
  // Un lien peut ouvrir un onglet et un client (Bibliothèque › pièce › « Voir le lot dans
  // Logiciel › Historique »), comme le prototype.
  validateSearch: (s: Record<string, unknown>): { onglet?: Onglet; client?: string } => ({
    ...(ONGLETS.some((o) => o.id === s["onglet"]) ? { onglet: s["onglet"] as Onglet } : {}),
    ...(typeof s["client"] === "string" ? { client: s["client"] } : {}),
  }),
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Les écritures de chaque client, dans les codes de son logiciel comptable, en lots numérotés.",
      },
      { property: "og:title", content: "Logiciel — Malica Office" },
      {
        property: "og:description",
        content:
          "Les écritures de chaque client, dans les codes de son logiciel comptable, en lots numérotés.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetExport,
});

function CabinetExport() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  const demande = Route.useSearch();
  const [choisi, setClient] = useState<string | null>(demande.client ?? null);
  const [onglet, setOnglet] = useState<Onglet>(demande.onglet ?? "exporter");
  const naviguer = useNavigate();

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const pack = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });
  const dossiers = useQuery({
    queryKey: ["cab-logiciels-des-dossiers", org.id],
    queryFn: () => office().exports.logicielsDesDossiers(org.id, aujourdHui()),
  });
  const logiciels = useQuery({
    queryKey: ["cab-logiciels-comptables", locale],
    queryFn: () => office().exports.logicielsComptables(locale),
  });

  // Seuls les mandats en cours s'exportent : c'est la même frontière que la RLS.
  const mandats = useMemo(
    () => (clients.data ?? []).filter((c) => c.engagementStatus === "actif"),
    [clients.data],
  );
  const client = mandats.some((c) => c.tenantId === choisi)
    ? choisi!
    : (mandats[0]?.tenantId ?? null);
  const plan = usePlanDuLogiciel(org.id, client);
  // Un seul plan pour tous : il se règle dans Réglages, l'onglet n'a rien à montrer ici.
  const onglets = ONGLETS.filter((o) => !(o.id === "plan" && plan.data?.mode === "un"));
  const ouvert = onglets.some((o) => o.id === onglet) ? onglet : "exporter";
  const lots = useQuery({
    queryKey: ["cab-lots", org.id, client],
    queryFn: () => office().exports.lots(org.id, client!),
    enabled: client !== null,
  });
  const enAttente = (lots.data ?? []).filter((l) => l.statut === "exportee").length;

  const logicielDe = (id: string) => {
    const code = (dossiers.data ?? []).find((d) => d.client === id)?.logiciel ?? null;
    return code ? ((logiciels.data ?? []).find((l) => l.code === code)?.libelle ?? code) : null;
  };

  const versionDuPack = pack.data ? `${org.jurisdiction} ${pack.data.version}` : null;
  useMalicaPanel(
    <MalicaNote kicker={t("cab.export.panel.kicker")}>
      {versionDuPack
        ? t("cab.export.panel", { pack: versionDuPack })
        : t("cab.export.panel.sansPack")}
    </MalicaNote>,
    [locale, versionDuPack],
  );

  return (
    <div className="cb-page">
      <header className="cb-entete">
        <div>
          <h1 className="cb-titre">{t("cab.export.title")}</h1>
          <p className="cb-surtitre">{t("cab.logiciel.surtitre")}</p>
        </div>
      </header>

      <LectureEnEchec
        ou="routes/_authenticated/cabinet.export"
        lectures={[clients, dossiers, logiciels, pack]}
      />
      {clients.isSuccess && mandats.length === 0 ? (
        <EmptyState>{t("cab.logiciel.aucunClient")}</EmptyState>
      ) : (
        <div className="cb-biblio-outils" role="group" aria-label={t("cab.export.client")}>
          {mandats.map((c) => {
            const lg = logicielDe(c.tenantId);
            return (
              <button
                key={c.tenantId}
                type="button"
                className="cb-puce cb-puce-logiciel"
                aria-pressed={client === c.tenantId}
                onClick={() => setClient(c.tenantId)}
              >
                {c.name}
                {lg ? <span className="cb-etiq">{lg}</span> : null}
              </button>
            );
          })}
        </div>
      )}

      {client ? (
        <>
          <div role="tablist" className="cb-sous-onglets">
            {onglets.map((o) => (
              <button
                key={o.id}
                type="button"
                role="tab"
                aria-selected={ouvert === o.id}
                onClick={() => setOnglet(o.id)}
              >
                {t(o.titre)}
                {o.id === "historique" && enAttente > 0 ? (
                  <span className="cb-pastille num">{enAttente}</span>
                ) : null}
              </button>
            ))}
          </div>

          {ouvert === "exporter" ? (
            <ExporterVersLeLogiciel
              key={client}
              cabinetId={org.id}
              clientId={client}
              onPlanEtCodes={() =>
                plan.data?.mode === "un"
                  ? void naviguer({ to: "/cabinet/plan" })
                  : setOnglet("plan")
              }
              onHistorique={() => setOnglet("historique")}
            />
          ) : null}
          {ouvert === "historique" ? (
            <HistoriqueDesLots key={client} cabinetId={org.id} clientId={client} />
          ) : null}
          {ouvert === "plan" ? (
            <PlanEtCodes
              key={client}
              cabinetId={org.id}
              clientId={client}
              nomDuClient={mandats.find((c) => c.tenantId === client)?.name ?? ""}
              onExporter={() => setOnglet("exporter")}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
