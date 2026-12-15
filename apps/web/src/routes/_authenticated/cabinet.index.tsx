/**
 * Aujourd'hui — la journée de la comptabilité (maquette du 13 décembre 2026, « Après »).
 *
 * ============================================================== POURQUOI
 *
 * Ce qui est arrivé aujourd'hui, en un titre ; les écritures prêtes, en un bandeau qui les
 * valide ; puis les pièces par client, filtrées par jour (aujourd'hui, jours précédents), par
 * collaborateur et par priorité. À droite : les demandes des sociétés, les compléments
 * attendus, les échéances proches, la mise en route.
 *
 * Tout ce qui s'affiche vient de l'API : la file (`supervision.queue`, montant et
 * collaborateur compris), les membres, les échéances. La priorité se lit de la pile
 * (`prioriteDe`). Aucun montant n'est calculé ici, sauf le total des prêtes, sommé au
 * Socle (`totalDesPieces`).
 */
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, CircleCheck, NotebookText } from "lucide-react";

import { DemandesDeMandat } from "@/components/malica/DemandesDeMandat";
import { MiseEnRouteDuJour } from "@/components/malica/mise-en-route-du-jour";
import { useCabinet, useMalicaPanel } from "@/components/malica/cabinet-context";
import { MalicaNote } from "@/components/malica/office-ui";
import {
  CarteDuClient,
  ComplementsEnAttente,
  DemandesDesClients,
  EcheancesProches,
} from "@/components/malica/journee-du-cabinet";
import { useI18n } from "@/i18n";
import {
  arriveeLeJour,
  MOT_DE_LA_PRIORITE,
  pileDe,
  prioriteDe,
  PRIORITES,
  TON_DE_LA_PRIORITE,
  totalDesPieces,
  type PrioriteDeLaPiece,
} from "@/lib/file-cabinet";
import { enDebutDePhrase, montant, montantEtDevise } from "@/lib/lisible";
import { compterLesMandatsActifs, idsDesMandatsActifs } from "@/lib/portefeuille-actif";
import { oublierLOrdre } from "@/lib/ordre-de-revue";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { office } from "@/verticals/malica-office/composition";
import type { QueueItem } from "@malica/socle/ports/repositories";

export const Route = createFileRoute("/_authenticated/cabinet/")({
  head: () => ({
    meta: [
      { title: "Aujourd'hui — comptabilité — Malica Office" },
      {
        name: "description",
        content:
          "La file priorisée du jour, la charge de la comptabilité et les échéances proches.",
      },
      { property: "og:title", content: "Aujourd'hui — comptabilité — Malica Office" },
      {
        property: "og:description",
        content:
          "La file priorisée du jour, la charge de la comptabilité et les échéances proches.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CabinetToday,
});

const JOUR_MS = 86_400_000;

type Jour = "aujourdhui" | "precedents";

function CabinetToday() {
  const { t, locale } = useI18n();
  const { org } = useCabinet();
  // Revenir à la journée, c'est recommencer une revue : l'ordre gardé d'une pièce
  // à l'autre (`ordre-de-revue.ts`) repart de la file telle qu'elle est ici.
  useEffect(() => oublierLOrdre(org.id), [org.id]);

  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
  });
  const queue = useQuery({
    queryKey: ["cab-queue", org.id],
    queryFn: () => office().supervision.queue(org.id),
  });
  const membres = useQuery({
    queryKey: ["cab-members", org.id],
    queryFn: () => office().collab.members(org.id),
  });
  const actifs = useMemo(() => idsDesMandatsActifs(clients.data ?? []), [clients.data]);
  const clientIds = useMemo(() => [...actifs], [actifs]);
  const echeances = useQuery({
    queryKey: ["cab-echeances", org.id, clientIds, locale],
    queryFn: () => office().collab.echeances(clientIds, locale),
    enabled: clientIds.length > 0,
  });

  useMalicaPanel(<MalicaNote>{t("cab.malica.queue")}</MalicaNote>, [locale]);

  /* ---- ce qui attend : la file des mandats actifs, sans les pièces prises en charge */
  const rows = useMemo(
    () => (queue.data ?? []).filter((r) => actifs.has(r.tenantId)),
    [queue.data, actifs],
  );
  const aFaire = useMemo(() => rows.filter((r) => prioriteDe(r) !== null), [rows]);
  const duJour = useMemo(() => aFaire.filter((r) => arriveeLeJour(r.envoyeeLe)), [aFaire]);
  const anciennes = aFaire.length - duJour.length;
  const pretes = useMemo(() => aFaire.filter((r) => pileDe(r) === "pretes"), [aFaire]);
  const demandes = useMemo(() => aFaire.filter((r) => r.demandeEnAttente), [aFaire]);
  const complements = useMemo(() => aFaire.filter((r) => prioriteDe(r) === "complement"), [aFaire]);
  const clientCount = compterLesMandatsActifs(clients.data ?? []);

  /* ---- les filtres : le jour, le collaborateur, la priorité */
  const [jourChoisi, setJour] = useState<Jour | null>(null);
  // Aucune pièce du jour, mais des plus anciennes : la journée s'ouvre sur elles.
  const jour: Jour =
    jourChoisi ?? (duJour.length === 0 && anciennes > 0 ? "precedents" : "aujourdhui");
  const [collab, setCollab] = useState<string | null>(null); // null = tous ; "" = sans
  const [menuCollab, setMenuCollab] = useState(false);
  const [priorite, setPriorite] = useState<PrioriteDeLaPiece | null>(null);

  const nomDuMembre = useMemo(() => {
    const parEmail = new Map((membres.data ?? []).map((m) => [m.email, m.nom]));
    return (email: string) => {
      const nom = parEmail.get(email);
      return nom ? (nom.split(/\s+/)[0] ?? nom) : (email.split("@")[0] ?? email);
    };
  }, [membres.data]);
  const collaborateurs = useMemo(() => {
    const emails = new Set<string>();
    for (const r of aFaire) if (r.collaborateur) emails.add(r.collaborateur);
    return [...emails].sort();
  }, [aFaire]);

  const duJourChoisi =
    jour === "aujourdhui" ? duJour : aFaire.filter((r) => !arriveeLeJour(r.envoyeeLe));
  const duCollab = duJourChoisi.filter((r) =>
    collab === null ? true : collab === "" ? !r.collaborateur : r.collaborateur === collab,
  );
  const visibles = priorite ? duCollab.filter((r) => prioriteDe(r) === priorite) : duCollab;
  const parClient = useMemo(() => {
    const groupes = new Map<string, QueueItem[]>();
    for (const r of visibles) groupes.set(r.tenantId, [...(groupes.get(r.tenantId) ?? []), r]);
    return [...groupes.entries()];
  }, [visibles]);
  const clientDe = (tenantId: string) =>
    (clients.data ?? []).find((c) => c.tenantId === tenantId) ?? null;

  /* ---- le bandeau des prêtes : combien, chez combien de clients, pour quel total */
  const totalPretes = totalDesPieces(pretes);
  const devises = new Set(pretes.map((p) => clientDe(p.tenantId)?.currency ?? null));
  const devise = devises.size === 1 ? [...devises][0] : null;
  const clientsDesPretes = new Set(pretes.map((p) => p.tenantId)).size;

  /* ---- les échéances des trente prochains jours */
  const proches = useMemo(() => {
    const maintenant = Date.now();
    return (echeances.data ?? [])
      .filter((e) => {
        const d = new Date(e.dueDate).getTime();
        return e.status !== "fait" && d >= maintenant - JOUR_MS && d <= maintenant + 30 * JOUR_MS;
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [echeances.data]);
  const nomDuClient = (tenantId: string) => clientDe(tenantId)?.name ?? "—";

  // « Lundi 14 décembre » : l'initiale de la phrase, pas celle de chaque mot.
  const today = enDebutDePhrase(
    new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(
      new Date(),
    ),
    locale,
  );

  const sources = [clients, queue, membres];
  const panne = sources.find((source) => source.error)?.error;
  if (panne || sources.some((source) => source.isPending)) {
    return (
      <section className="cb-page">
        <h1 className="cb-titre">{t("cab.today.title")}</h1>
        {panne ? (
          <div role="alert">
            <p>{texteDeLErreur(panne, "cabinet.index", t("common.error"))}</p>
            <button
              type="button"
              className="cb-bouton mt-2"
              onClick={() => {
                for (const source of sources) void source.refetch();
              }}
            >
              {t("doc.retry")}
            </button>
          </div>
        ) : (
          <p role="status">{t("common.loading")}</p>
        )}
      </section>
    );
  }

  const filtre = collab !== null || priorite !== null;
  // Le titre suit l'onglet choisi, comme la maquette : les pièces du jour ou celles qui attendent.
  const nombreDuTitre = jour === "aujourdhui" ? duJour.length : aFaire.length - duJour.length;
  return (
    <div className="cb-page">
      <header>
        <p className="cb-surtitre">{t("cab.jour.surtitre", { date: today })}</p>
        <h1 className="cb-titre cb-titre-du-jour">
          <b>{t("cab.jour.titre.nombre", { count: nombreDuTitre })}</b>{" "}
          {jour === "aujourdhui"
            ? t("cab.jour.titre.aujourdhui", { count: nombreDuTitre })
            : t("cab.jour.titre.precedents", { count: nombreDuTitre })}
        </h1>
      </header>

      {pretes.length > 0 ? (
        <section className="cb-pretes" aria-label={t("cab.jour.pretes", { count: pretes.length })}>
          <div>
            <h2>{t("cab.jour.pretes", { count: pretes.length })}</h2>
            <p>
              {t("cab.jour.clients", { count: clientsDesPretes })}
              {totalPretes ? (
                <>
                  {" · "}
                  <span dir="ltr">{montantEtDevise(montant(totalPretes, locale), devise)}</span>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link to="/cabinet/piece/$pieceId" params={{ pieceId: pretes[0]!.pieceId }}>
              {t("cab.jour.revoir")}
            </Link>
            <Link to="/cabinet/propositions" data-plein="">
              {t("cab.jour.valider", { count: pretes.length })}
            </Link>
          </div>
        </section>
      ) : null}

      <DemandesDeMandat cabinetId={org.id} />

      <div className="cb-jour">
        {/* ---- les pièces, par client */}
        <section className="flex min-w-0 flex-col gap-3" aria-label={t("cab.today.queue")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="cb-seg" role="group" aria-label={t("cab.today.queue")}>
              {(
                [
                  ["aujourdhui", "cab.jour.aujourdhui", duJour.length],
                  ["precedents", "cab.jour.precedents", anciennes],
                ] as const
              ).map(([cle, mot, n]) => (
                <button
                  key={cle}
                  type="button"
                  aria-pressed={jour === cle}
                  onClick={() => {
                    setJour(cle);
                    setPriorite(null);
                  }}
                >
                  {t(mot)}
                  <span
                    className="cb-compte num"
                    data-attente={cle === "precedents" && n > 0 ? "" : undefined}
                  >
                    {n}
                  </span>
                </button>
              ))}
            </div>
            {collaborateurs.length > 0 ? (
              <div className="relative">
                <button
                  type="button"
                  className="cb-pilule"
                  aria-haspopup="menu"
                  aria-expanded={menuCollab}
                  onClick={() => setMenuCollab((o) => !o)}
                >
                  {collab === null
                    ? t("cab.today.allcabinet")
                    : collab === ""
                      ? t("cab.today.unassigned")
                      : nomDuMembre(collab)}
                  <ChevronDown size={14} aria-hidden />
                </button>
                {menuCollab ? (
                  <div
                    role="menu"
                    className="cb-menu absolute end-0 top-[46px] z-10 flex w-[240px] flex-col gap-0.5 p-1.5"
                  >
                    {[null, ...collaborateurs, ""].map((c) => (
                      <button
                        key={c ?? "tous"}
                        type="button"
                        role="menuitemradio"
                        aria-checked={collab === c}
                        className="min-h-[40px] rounded-[10px] px-3 text-start text-[14px] hover:bg-[var(--cb-bg)] aria-checked:bg-[var(--cb-tx)] aria-checked:text-[var(--cb-bg)]"
                        onClick={() => {
                          setCollab(c);
                          setMenuCollab(false);
                        }}
                      >
                        {c === null
                          ? t("cab.today.allcabinet")
                          : c === ""
                            ? t("cab.today.unassigned")
                            : nomDuMembre(c)}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2" role="group" aria-label={t("cab.prio.titre")}>
            <button
              type="button"
              className="cb-puce"
              aria-pressed={priorite === null}
              onClick={() => setPriorite(null)}
            >
              <span className="cb-point" aria-hidden />
              {t("cab.prio.toutes")}
              <span className="num text-[12px] opacity-75">{duCollab.length}</span>
            </button>
            {PRIORITES.map((p) => {
              const n = duCollab.filter((r) => prioriteDe(r) === p).length;
              if (n === 0 && p === "demande") return null;
              return (
                <button
                  key={p}
                  type="button"
                  className="cb-puce"
                  data-ton={TON_DE_LA_PRIORITE[p] ?? "t2"}
                  data-vide={n === 0 ? "" : undefined}
                  aria-pressed={priorite === p}
                  onClick={() => setPriorite(priorite === p ? null : p)}
                >
                  <span className="cb-point" aria-hidden />
                  {t(MOT_DE_LA_PRIORITE[p])}
                  <span className="num text-[12px] opacity-75">{n}</span>
                </button>
              );
            })}
          </div>

          {parClient.length === 0 ? (
            <div
              className="cb-carte flex flex-col items-center gap-3 px-6 py-12 text-center"
              role="status"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--cb-accs)] text-[var(--cb-ok)]">
                <CircleCheck size={22} strokeWidth={1.8} aria-hidden />
              </span>
              <h3 className="text-[18px] font-medium">
                {t(
                  filtre
                    ? "cab.design.aucunResultat"
                    : clientCount === 0
                      ? "cab.design.pasDeMandat"
                      : "cab.design.fileAjour",
                )}
              </h3>
              <p className="max-w-[46ch] text-[14px] text-muted-foreground">
                {t(
                  filtre
                    ? "cab.design.ajusterFiltres"
                    : clientCount === 0
                      ? "cab.design.commencerMandat"
                      : "cab.queue.empty",
                )}
              </p>
              {filtre ? (
                <button
                  type="button"
                  className="cb-bouton"
                  onClick={() => {
                    setCollab(null);
                    setPriorite(null);
                  }}
                >
                  {t("cab.design.effacerFiltres")}
                </button>
              ) : jour === "aujourdhui" && anciennes > 0 ? (
                <button
                  type="button"
                  className="cb-bouton"
                  data-plein=""
                  onClick={() => setJour("precedents")}
                >
                  {t("cab.jour.voirAnciennes", { count: anciennes })}
                </button>
              ) : clientCount === 0 ? (
                <Link to="/cabinet/clients" className="cb-bouton" data-plein="">
                  {t("cab.nav.clients")}
                </Link>
              ) : null}
            </div>
          ) : (
            parClient.map(([tenantId, pieces]) => (
              <CarteDuClient
                key={tenantId}
                client={clientDe(tenantId)}
                nom={pieces[0]!.clientName}
                pieces={pieces}
                collaborateur={
                  pieces[0]!.collaborateur ? nomDuMembre(pieces[0]!.collaborateur) : null
                }
                duJour={jour === "aujourdhui"}
              />
            ))
          )}
          {/* La journée se referme sur son journal : tous les dossiers, aujourd'hui. */}
          <Link
            to="/cabinet/journal"
            search={{ client: "tous" }}
            className="cb-lien inline-flex items-center gap-1.5 self-start"
          >
            <NotebookText size={15} aria-hidden />
            {t("cab.nav.journal")}
          </Link>
        </section>

        {/* ---- la colonne de droite */}
        <aside className="flex flex-col gap-4">
          <DemandesDesClients
            pieces={demandes}
            cabinetId={org.id}
            voirToutes={() => {
              setJour(
                demandes.some((d) => arriveeLeJour(d.envoyeeLe)) ? "aujourdhui" : "precedents",
              );
              setCollab(null);
              setPriorite("demande");
            }}
          />
          <ComplementsEnAttente pieces={complements} />
          <EcheancesProches echeances={proches} nomDuClient={nomDuClient} />
          <MiseEnRouteDuJour />
        </aside>
      </div>
    </div>
  );
}
