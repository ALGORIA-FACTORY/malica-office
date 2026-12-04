/**
 * La coquille du cabinet.
 *
 * ============================================================== POURQUOI
 *
 * Trois colonnes, comme le design : un rail repliable à gauche (254 px
 * ouvert, 64 px replié), la colonne de travail, le panneau de Malica à
 * droite (320 px). Une barre du haut porte le fil d'Ariane, la recherche,
 * la cloche et le bouton de Malica. Un bandeau de dossier apparaît quand
 * on visite un client.
 *
 * Le rail suit la doctrine de navigation du design : « ce qui traverse les
 * clients est en haut, le dossier d'un client est un lieu qu'on visite,
 * l'administration est en bas ». Ses badges sont des comptes RÉELS — la
 * file à superviser, les notifications non lues, les mandats — pas des
 * chiffres de maquette.
 *
 * Rien ici ne décide de comptabilité : la coquille situe, elle ne juge pas.
 */
import { useQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  Outlet,
  retainSearchParams,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import {
  Bell,
  BookOpen,
  MessageSquare,
  Boxes,
  Building2,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Gauge,
  Inbox,
  Landmark,
  Library,
  ListChecks,
  Menu,
  NotebookText,
  ScanSearch,
  Search,
  Settings2,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CabinetProvider } from "@/components/malica/cabinet-context";
import { estComptabiliteInterne } from "@/lib/comptabilite-interne";
import { useDossierCourant } from "@/components/malica/dossier-courant";
import { LanguageSwitcher } from "@/components/malica/LanguageSwitcher";
import {
  EmptyState,
  MalicaAvatar,
  MalicaPanel,
  MalicaPoignee,
} from "@/components/malica/office-ui";
import { PanneauCabinet } from "@/components/malica/panneau-cabinet";
import { usePanneauMalica } from "@/components/malica/panneau-malica";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { LienConfidentialite } from "@/components/malica/lien-confidentialite";
import { SurfaceComptabilite } from "@/components/malica/surface-comptabilite";
import { MalicaChat } from "@/components/malica/MalicaChat";
import { useNotificationsDuCabinet } from "@/hooks/use-notifications-du-cabinet";
import { useBureau } from "@/hooks/use-bureau";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { initialesDe } from "@/lib/initiales";
import { compteDuBadge, montant } from "@/lib/lisible";
import { plier } from "@/lib/mes-societes";
import {
  compterLesMandatsActifs,
  dossiersAOuvrir,
  idsDesMandatsActifs,
} from "@/lib/portefeuille-actif";
import { nomDeLaPersonne } from "@/lib/nom-de-la-personne";
import { cn } from "@/lib/utils";
import { office } from "@/verticals/malica-office/composition";
import type { ClientSummary, MonAcces, Organization } from "@malica/socle/ports/repositories";
import { A_TRAITER } from "@malica/socle/statut-d-envoi";

export const Route = createFileRoute("/_authenticated/cabinet")({
  head: () => ({
    meta: [
      { title: "Supervision comptabilité — Malica Office" },
      {
        name: "description",
        content:
          "File priorisée, écran côte-à-côte pièce et écriture, retour avec motif gouverné et contre-passation datée.",
      },
      { property: "og:title", content: "Supervision comptabilité — Malica Office" },
      {
        property: "og:description",
        content: "File priorisée, revue côte-à-côte, retour avec motif gouverné.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  // La société ouverte est un paramètre d'adresse ; elle ne compte que si le serveur
  // l'a listée parmi les sociétés affectées (voir `CabinetLayout`).
  validateSearch: (s: Record<string, unknown>): { societe?: string } =>
    typeof s["societe"] === "string" ? { societe: s["societe"] } : {},
  // Chaque lien du cabinet garde la société choisie : sans cela, changer de page
  // ramène silencieusement à la première société (revue Codex de #372).
  search: { middlewares: [retainSearchParams(["societe"])] },
  component: CabinetLayout,
});

/* ----------------------------------------------------------------- le rail */

interface Entree {
  to: string;
  label: string;
  icon: LucideIcon;
  exact: boolean;
  /** Un compte réel, ou rien. */
  badge?: number;
  /** Le badge parle d'une attente (or) plutôt que d'un volume (encre). */
  attente?: boolean;
}

interface Groupe {
  key: string;
  label: string;
  items: Entree[];
}

/**
 * Les écrans d'un dossier. La synthèse est propre au client ; les autres
 * sont des écrans du cabinet qui portent leur propre sélecteur de client.
 * Ils vivent en onglets du dossier courant, jamais dans le rail.
 */
const ONGLETS_DU_DOSSIER: Array<{ to: string; label: MessageKey; icon: LucideIcon }> = [
  { to: "/cabinet/propositions", label: "cab.nav.propositions", icon: ListChecks },
  { to: "/cabinet/journal", label: "cab.nav.journal", icon: NotebookText },
  { to: "/cabinet/rapprochement", label: "cab.nav.banque", icon: Landmark },
  { to: "/cabinet/echeances", label: "cab.nav.echeances", icon: CalendarClock },
  { to: "/cabinet/immobilisations", label: "cab.nav.immo", icon: Building2 },
  { to: "/cabinet/stocks", label: "cab.nav.stocks", icon: Boxes },
  { to: "/cabinet/pv", label: "cab.nav.pv", icon: FileText },
];

const CLE_RAIL = "cabinet.rail.replie";

/** Le rôle de la personne, dans sa langue — la plateforme d'abord, parce qu'elle voit tout. */
function libelleDuRole(acces: MonAcces | null, t: (k: MessageKey) => string): string {
  if (!acces) return "";
  if (acces.plateforme) return t("cab.rail.role.plateforme");
  const CLES: Record<string, MessageKey> = {
    expert: "cab.rail.role.expert",
    dirigeant: "cab.rail.role.dirigeant",
    collaborateur: "cab.rail.role.collaborateur",
    comptable: "cab.rail.role.comptable",
    assistant: "cab.rail.role.assistant",
  };
  const cle = acces.role ? CLES[acces.role] : undefined;
  return cle ? t(cle) : t("cab.rail.role.aucun");
}

function railReplieAuDepart(): boolean {
  try {
    return window.localStorage.getItem(CLE_RAIL) === "1";
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------- la coquille */

function CabinetLayout() {
  const { t } = useI18n();
  const malica = usePanneauMalica("cabinet");
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();

  const cabinets = useQuery({
    queryKey: ["my-cabinets"],
    queryFn: () => office().supervision.listMyCabinets(),
  });
  // Les sociétés de la comptabilité interne, parmi celles que le serveur a listées.
  const listees = cabinets.data ?? [];
  const sociétésInternes = listees.filter(estComptabiliteInterne);
  // La société demandée par l'adresse ne compte que si le serveur l'a listée.
  const adresse = useRouterState({ select: (s) => s.location.search }) as unknown;
  const demandee =
    typeof adresse === "object" && adresse !== null && "societe" in adresse
      ? String((adresse as { societe: unknown }).societe)
      : null;
  const org = listees.find((o) => o.id === demandee) ?? listees[0] ?? null;

  const orgsQuery = useQuery({
    queryKey: ["my-organizations"],
    queryFn: () => office().identity.listMyOrganizations(),
  });
  const hasPme = (orgsQuery.data ?? []).some((o) => o.kind === "pme");

  useEffect(() => {
    if (cabinets.isPending) return;
    if (!org && hasPme) void navigate({ to: "/office" });
  }, [cabinets.isPending, org, hasPme, navigate]);

  if (cabinets.isPending) {
    return (
      <main className="w-full px-4 py-8 sm:px-6 lg:px-9 lg:py-12">
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      </main>
    );
  }

  if (!org) {
    return (
      <main className="w-full space-y-6 px-4 py-8 sm:px-6 lg:px-9 lg:py-12">
        <h1 className="text-xl font-semibold tracking-tight">{t("cab.brand")}</h1>
        <EmptyState>{t("cab.noorg")}</EmptyState>
        <Link
          to="/onboarding"
          className="inline-block border border-foreground bg-foreground px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-background"
        >
          {t("app.orgs.create")}
        </Link>
      </main>
    );
  }

  return (
    <>
      {sociétésInternes.length > 1 ? (
        <div className="flex items-center gap-3 border-b border-border bg-card px-4 py-2 text-[13px]">
          <label htmlFor="choix-de-la-societe" className="text-muted-foreground">
            {t("cab.societes.choisir")}
          </label>
          <select
            id="choix-de-la-societe"
            value={org.id}
            onChange={(e) => void navigate({ to: ".", search: { societe: e.target.value } })}
            className="border border-border bg-background px-2 py-1"
          >
            {sociétésInternes.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <CabinetProvider
        org={org}
        render={({ panel }) => (
          <Coquille
            org={org}
            hasPme={hasPme}
            path={path}
            panneauOuvert={malica.ouvert}
            ouvrirPanneau={malica.ouvrir}
            fermerPanneau={malica.fermer}
            panel={panel}
          />
        )}
      />
    </>
  );
}

function Coquille({
  org,
  hasPme,
  path,
  panneauOuvert,
  ouvrirPanneau,
  fermerPanneau,
  panel,
}: {
  org: Organization;
  hasPme: boolean;
  path: string;
  panneauOuvert: boolean;
  ouvrirPanneau: () => void;
  fermerPanneau: () => void;
  panel: React.ReactNode;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const dossierCourant = useDossierCourant();
  /*
   * Ouvert par la poignée, le panneau prend le focus (recette H-12) — celui qui se voit à cette
   * largeur : le téléphone et le bureau ont chacun le leur. Ouvert d'office, il ne le vole pas.
   */
  const bureau = useBureau();
  const [ouvertParGeste, setOuvertParGeste] = useState(false);
  const ouvrirParGeste = useCallback(() => {
    setOuvertParGeste(true);
    ouvrirPanneau();
  }, [ouvrirPanneau]);
  const fermerParGeste = useCallback(() => {
    setOuvertParGeste(false);
    fermerPanneau();
  }, [fermerPanneau]);

  const [replie, setReplie] = useState(false);
  useEffect(() => setReplie(railReplieAuDepart()), []);
  const basculerRail = useCallback(() => {
    setReplie((r) => {
      try {
        window.localStorage.setItem(CLE_RAIL, r ? "0" : "1");
      } catch {
        // Stockage inaccessible : le choix vaut pour la séance.
      }
      return !r;
    });
  }, []);

  const [tiroir, setTiroir] = useState(false);
  useEffect(() => setTiroir(false), [path]);

  /* ---- les comptes réels qui deviennent des badges */
  const clients = useQuery({
    queryKey: ["cab-clients", org.id],
    queryFn: () => office().supervision.listClients(org.id),
    // Une société peut révoquer son mandat depuis un autre poste : l'en-tête
    // (« N sociétés clientes ») se relit toutes les trente secondes, onglet
    // visible, au lieu de rester faux jusqu'au prochain focus (13 novembre 2026, D1).
    refetchInterval: 30_000,
  });
  const queue = useQuery({
    queryKey: ["cab-queue", org.id],
    queryFn: () => office().supervision.queue(org.id),
  });
  const notifications = useNotificationsDuCabinet(org.id, clients.data);
  // Le badge du conseil : un compte réel, comme les autres.
  const conseil = useQuery({
    queryKey: ["cab-conseil-stats", org.id],
    queryFn: () => office().conseil.statistiques(org.id),
  });
  const mandatsActifs = idsDesMandatsActifs(clients.data ?? []);
  const aSuperviser = (queue.data ?? []).filter(
    (r) => mandatsActifs.has(r.tenantId) && A_TRAITER.has(r.statut),
  ).length;
  const nonLues = (notifications.data ?? []).filter((n) => !n.readAt).length;
  // Un mandat révoqué ou refusé reste lisible dans la liste, mais il ne compte
  // plus parmi les dossiers tenus (ANO-013, 21 octobre 2026).
  const nbClients = compterLesMandatsActifs(clients.data ?? []);

  const compte = useQuery({ queryKey: ["compte"], queryFn: () => office().auth.session() });
  // Le nom donné à l'inscription ou dans les Réglages : l'en-tête le montre
  // au lieu de l'adresse (recette du 11 novembre 2026, 4.4).
  const profil = useQuery({
    queryKey: ["mon-profil"],
    queryFn: () => office().identity.monProfil(),
    staleTime: 10 * 60 * 1000,
  });
  // Qui je suis ici : le pied du rail le dit, et les lectures filtrent sur la même règle.
  const acces = useMonAcces(org.id);

  const groupes: Groupe[] = [
    {
      key: "file",
      label: t("cab.nav.group.file"),
      items: [
        { to: "/cabinet", label: t("cab.nav.today"), icon: Inbox, exact: true, badge: aSuperviser },
        {
          to: "/cabinet/echeances",
          label: t("cab.nav.echeances"),
          icon: CalendarClock,
          exact: false,
        },
        {
          to: "/cabinet/conseil",
          label: t("cab.nav.conseil"),
          icon: MessageSquare,
          exact: false,
          badge: conseil.data?.totaux.enAttente ?? 0,
          attente: true,
        },
        {
          to: "/cabinet/notifications",
          label: t("cab.nav.notifications"),
          icon: Bell,
          exact: false,
          badge: nonLues,
          attente: true,
        },
      ],
    },
    {
      key: "portefeuille",
      label: t("cab.nav.group.portefeuille"),
      items: [
        // Une seule page pour le client, son mandat, ses honoraires, son
        // abonnement et sa facturation (8 novembre 2026).
        {
          to: "/cabinet/clients",
          label: t("cab.nav.clients"),
          icon: Users,
          exact: true,
          badge: nbClients,
        },
        { to: "/cabinet/bibliotheque", label: t("cab.biblio.title"), icon: Library, exact: false },
      ],
    },
    {
      key: "cabinet",
      label: t("cab.nav.group.cabinet"),
      items: [
        { to: "/cabinet/pilotage", label: t("cab.nav.pilotage"), icon: Gauge, exact: false },
        { to: "/cabinet/plan", label: t("cab.nav.plan"), icon: BookOpen, exact: false },
        { to: "/cabinet/lecteurs", label: t("cab.nav.lecteurs"), icon: ScanSearch, exact: false },
        { to: "/cabinet/export", label: t("cab.nav.export"), icon: Download, exact: false },
        { to: "/cabinet/reglages", label: t("cab.nav.settings"), icon: Settings2, exact: false },
      ],
    },
    // La tour n'a plus d'entrée ici (décision du dirigeant, 5 novembre 2026) :
    // elle s'ouvre par son adresse, `/tour`, aux seuls opérateurs d'ALGORIA.
  ];
  // La recherche et le fil d'Ariane connaissent aussi les onglets du dossier.
  const groupesDeRecherche: Groupe[] = [
    ...groupes,
    {
      key: "dossier",
      label: dossierCourant?.name ?? t("cab.nav.dossier"),
      items: ONGLETS_DU_DOSSIER.map((o) => ({
        to: o.to,
        label: t(o.label),
        icon: o.icon,
        exact: false,
      })),
    },
  ];

  const estActive = (e: Entree) => (e.exact ? path === e.to : path.startsWith(e.to));

  /* ---- le fil d'Ariane : le groupe, puis l'entrée */
  const fil = (() => {
    for (const g of groupesDeRecherche) {
      for (const e of g.items) {
        if (estActive(e)) return { section: g.label, detail: e.label };
      }
    }
    if (path.startsWith("/cabinet/piece/")) {
      return { section: t("cab.nav.group.file"), detail: t("cab.review.title") };
    }
    if (path.startsWith("/cabinet/dossier/")) {
      return { section: t("cab.nav.group.portefeuille"), detail: t("cab.nav.dossier") };
    }
    return { section: t("cab.brand"), detail: "" };
  })();

  const dossierVisite = path.startsWith("/cabinet/dossier/") ? (path.split("/")[3] ?? null) : null;
  // Sur un onglet du dossier, le bandeau suit le dossier courant.
  const dossierAffiche =
    dossierVisite ??
    (ONGLETS_DU_DOSSIER.some((o) => path.startsWith(o.to)) ? (dossierCourant?.id ?? null) : null);

  // Tailwind ne génère pas une classe composée à l'exécution : la grille
  // lit une variable CSS, posée ici selon le rail et le panneau.
  const largeurRail = replie ? "72px" : "240px";
  const colonnes = panneauOuvert
    ? `${largeurRail} minmax(0,1fr) 320px`
    : `${largeurRail} minmax(0,1fr)`;

  return (
    <SurfaceComptabilite
      className="cabinet-workspace min-h-screen bg-background text-foreground lg:grid lg:grid-cols-[var(--cabinet-colonnes)]"
      style={{ "--cabinet-colonnes": colonnes } as React.CSSProperties}
    >
      <Rail
        org={org}
        hasPme={hasPme}
        groupes={groupes}
        estActive={estActive}
        replie={replie}
        basculer={basculerRail}
        nbClients={nbClients}
        clients={clients.data ?? []}
        email={compte.data?.email ?? null}
        nom={nomDeLaPersonne(profil.data)}
        role={libelleDuRole(acces.data ?? null, t)}
        ouvert={tiroir}
        fermerTiroir={() => setTiroir(false)}
      />

      <main id="travail-comptabilite" className="cab-main min-w-0 lg:h-screen lg:overflow-y-auto">
        <BarreDuHaut
          section={fil.section}
          detail={fil.detail}
          nonLues={nonLues}
          panneauOuvert={panneauOuvert}
          basculerPanneau={panneauOuvert ? fermerParGeste : ouvrirParGeste}
          ouvrirTiroir={() => setTiroir(true)}
          clients={clients.data ?? []}
          groupes={groupesDeRecherche}
          cabinetId={org.id}
        />
        {dossierAffiche ? (
          <BandeauDossier
            clientId={dossierAffiche}
            clients={clients.data ?? []}
            onChanger={(id) =>
              void navigate({ to: "/cabinet/dossier/$clientId", params: { clientId: id } })
            }
          />
        ) : null}
        {/* `cab-lisible` sur tout l'espace : le plancher de 12 px et les cibles
            de 44 px du téléphone ne couvraient que neuf écrans sur vingt et un
            (mesure du 5 novembre 2026). Le bureau ne change pas (< 640 px). */}
        {/* Panneau fermé, la poignée de Malica flotte en bas à droite : la réserve
            du bas laisse la dernière action (« Valider ») défiler au-dessus d'elle
            plutôt que dessous (recette E-12). */}
        <div
          className={cn(
            "cab-content cab-lisible px-4 py-6 sm:px-6 lg:px-9 lg:py-7",
            !panneauOuvert && "lg:pb-24",
          )}
        >
          <Outlet />
          {panneauOuvert ? (
            <section className="mt-8 border border-border bg-card lg:hidden">
              <MalicaPanel
                title={t("cab.malica.title")}
                status={t("cab.malica.status")}
                footer={<MalicaChat tenantId={org.id} technique />}
                framed={false}
                onFermer={fermerParGeste}
                fermerLibelle={t("malica.panneau.fermer")}
                focusALOuverture={ouvertParGeste && !bureau}
              >
                <PanneauCabinet />
                {panel ? <div className="mt-5 border-t border-border pt-4">{panel}</div> : null}
              </MalicaPanel>
            </section>
          ) : (
            <MalicaPoignee
              nom={t("cab.malica.title")}
              libelle={t("malica.panneau.ouvrir")}
              onOuvrir={ouvrirParGeste}
              className="mt-8 lg:hidden"
            />
          )}
        </div>
      </main>

      {panneauOuvert ? (
        <div className="cab-assistant hidden border-s border-border lg:block lg:h-screen lg:overflow-y-auto">
          <MalicaPanel
            title={t("cab.malica.title")}
            status={t("cab.malica.status")}
            footer={<MalicaChat tenantId={org.id} technique />}
            onFermer={fermerParGeste}
            fermerLibelle={t("malica.panneau.fermer")}
            focusALOuverture={ouvertParGeste && bureau}
          >
            <PanneauCabinet />
            {panel ? <div className="mt-5 border-t border-border pt-4">{panel}</div> : null}
          </MalicaPanel>
        </div>
      ) : (
        <MalicaPoignee
          nom={t("cab.malica.title")}
          libelle={t("malica.panneau.ouvrir")}
          onOuvrir={ouvrirParGeste}
          className="fixed bottom-5 end-5 hidden lg:flex"
        />
      )}
    </SurfaceComptabilite>
  );
}

/* ------------------------------------------------------------------ le rail */

function Rail({
  org,
  hasPme,
  groupes,
  estActive,
  replie,
  basculer,
  nbClients,
  clients,
  email,
  nom,
  role,
  ouvert,
  fermerTiroir,
}: {
  org: Organization;
  hasPme: boolean;
  groupes: Groupe[];
  estActive: (e: Entree) => boolean;
  replie: boolean;
  basculer: () => void;
  nbClients: number;
  clients: ClientSummary[];
  email: string | null;
  nom: string | null;
  role: string;
  ouvert: boolean;
  fermerTiroir: () => void;
}) {
  const { t } = useI18n();
  const pack = useQuery({
    queryKey: ["ref-pack", org.jurisdiction],
    queryFn: () => office().referential.activePack(org.jurisdiction),
  });
  const [recherche, setRecherche] = useState("");
  const outilsActifs = groupes.some((g) => g.key === "cabinet" && g.items.some(estActive));
  const [outilsOuverts, setOutilsOuverts] = useState(outilsActifs);
  useEffect(() => {
    if (outilsActifs) setOutilsOuverts(true);
  }, [outilsActifs]);

  const contenu = (
    <>
      {/* En-tête : la marque, le cabinet, le nombre de mandats, le repli. */}
      <div
        className={cn(
          "cab-identity flex items-center gap-2 border-b border-border px-3 py-3",
          replie ? "flex-col" : "",
        )}
      >
        <span
          aria-hidden
          className="cab-brand-mark"
          data-logo={org.name.trim().toUpperCase() === "AUDICORP" ? "" : undefined}
        >
          {org.name.trim().toUpperCase() === "AUDICORP" ? (
            <img src="/cabinet/audicorp.jpg" alt="" width={44} height={44} />
          ) : (
            <Building2 size={20} strokeWidth={1.7} />
          )}
        </span>
        {!replie ? (
          <span className="min-w-0 flex-1">
            <Link
              to="/office"
              className="block truncate text-[14.5px] font-semibold tracking-[-0.012em]"
            >
              {org.name}
            </Link>
            <span className="num mt-0.5 block text-[9.5px] uppercase tracking-[0.16em] text-muted-foreground">
              {org.jurisdiction}
              {estComptabiliteInterne(org)
                ? null
                : ` · ${t("cab.rail.societes", { count: nbClients })}`}
            </span>
          </span>
        ) : null}
        <button
          type="button"
          onClick={basculer}
          title={replie ? t("cab.rail.expand") : t("cab.rail.reduce")}
          aria-label={replie ? t("cab.rail.expand") : t("cab.rail.reduce")}
          aria-expanded={!replie}
          className="hidden h-7 w-7 shrink-0 items-center justify-center border border-border bg-card text-muted-foreground hover:bg-accent lg:flex"
        >
          {replie ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
        </button>
      </div>

      {/* Tout chercher : une recherche dans le rail, sur les écrans et les clients. */}
      {!replie ? (
        <div className="px-3 pt-3 lg:hidden">
          <label className="flex items-center gap-2 border border-border bg-card px-2.5 py-2 text-muted-foreground focus-within:border-foreground">
            <Search size={14} className="shrink-0" />
            <input
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder={t("cab.search")}
              aria-label={t("cab.top.searchAria")}
              className="min-w-0 flex-1 bg-transparent text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground"
            />
            <span className="num border border-border px-1 py-0.5 text-[9.5px]">⌘K</span>
          </label>
          {recherche.trim() ? (
            <Resultats
              cabinetId={org.id}
              recherche={recherche}
              clients={clients}
              groupes={groupes}
              onChoisi={() => {
                setRecherche("");
                fermerTiroir();
              }}
            />
          ) : null}
        </div>
      ) : null}

      {/* Les groupes. */}
      <div className={cn("flex-1 overflow-y-auto py-3", replie ? "px-2" : "px-3")}>
        {groupes.map((g) => (
          <div key={g.key} className="mb-4">
            {!replie && g.key === "cabinet" ? (
              <button
                type="button"
                className="cab-tools-toggle"
                aria-expanded={outilsOuverts}
                onClick={() => setOutilsOuverts((v) => !v)}
              >
                {g.label}
                <ChevronRight size={14} className={outilsOuverts ? "rotate-90" : ""} />
              </button>
            ) : !replie ? (
              <p className="mb-1.5 px-2.5 text-[9px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
                {g.label}
              </p>
            ) : (
              <span aria-hidden className="mx-2 mb-2 block h-px bg-border" />
            )}
            <ul
              className={cn(
                "flex flex-col gap-0.5",
                g.key === "cabinet" && !replie && !outilsOuverts && "hidden",
              )}
            >
              {g.items.map((e) => {
                const actif = estActive(e);
                const Icone = e.icon;
                return (
                  <li key={e.to}>
                    <Link
                      to={e.to}
                      activeOptions={{ exact: e.exact ?? false }}
                      title={e.label}
                      aria-current={actif ? "page" : undefined}
                      className={cn(
                        "relative flex items-center gap-2.5 py-2 text-[13px]",
                        replie ? "justify-center px-0" : "px-2.5",
                        actif
                          ? "bg-accent font-medium text-foreground"
                          : "text-text-2 hover:bg-accent hover:text-foreground",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "absolute inset-y-0 start-0 w-0.5",
                          actif ? "bg-foreground" : "bg-transparent",
                        )}
                      />
                      <Icone size={17} strokeWidth={1.9} className="shrink-0" />
                      {!replie ? (
                        <>
                          <span className="min-w-0 flex-1 truncate">{e.label}</span>
                          {e.badge ? (
                            <span
                              className={cn(
                                "num text-[10.5px]",
                                e.attente ? "text-marigold" : "text-muted-foreground",
                              )}
                            >
                              {e.badge}
                            </span>
                          ) : null}
                        </>
                      ) : e.badge && e.attente ? (
                        <span
                          aria-hidden
                          className="absolute end-2 top-1.5 h-1.5 w-1.5 bg-marigold"
                        />
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      {/* Pied : le pack, la langue, le compte. */}
      <div
        className={cn(
          "cab-rail-footer flex flex-col gap-2 border-t border-border py-3",
          replie ? "px-2" : "px-3",
        )}
      >
        {!replie ? (
          <>
            <div className="flex items-center justify-between gap-2 border border-border bg-card px-2.5 py-2">
              <span className="min-w-0">
                <span className="block text-[9px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                  {t("cab.rail.pack")}
                </span>
                <span className="num mt-1 block text-[11.5px]">
                  {pack.data ? `${pack.data.jurisdiction} · ${pack.data.version}` : t("pack.none")}
                </span>
              </span>
              <span
                aria-hidden
                className={cn(
                  "h-[7px] w-[7px] shrink-0",
                  pack.data?.ratified ? "bg-signal-ok" : "bg-signal-warn",
                )}
              />
            </div>
            <LanguageSwitcher />
          </>
        ) : null}
        <div
          className={cn(
            "flex items-center gap-2.5 border border-border bg-card",
            replie ? "justify-center p-1.5" : "px-2.5 py-2",
          )}
          title={email ?? ""}
        >
          <span className="num flex h-7 w-7 shrink-0 items-center justify-center bg-foreground text-[10.5px] font-semibold text-background">
            {nom || email ? initialesDe(nom ?? email ?? "") : "—"}
          </span>
          {!replie ? (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] font-medium">
                {nom ?? email ?? "—"}
              </span>
              <span className="block text-[10.5px] text-muted-foreground">{role}</span>
            </span>
          ) : null}
        </div>
        {hasPme && !replie ? (
          <Link
            to="/office"
            className="border border-border px-2.5 py-2 text-center text-[10px] font-semibold uppercase tracking-wide hover:bg-accent"
          >
            {t("portal.switch")}
          </Link>
        ) : null}
        {!replie ? (
          <LienConfidentialite className="border border-border px-2.5 py-2 text-center text-[10px] font-semibold uppercase tracking-wide hover:bg-accent" />
        ) : null}
        {!replie ? (
          <SeDeconnecter className="border border-border px-2.5 py-2 text-center text-[10px] font-semibold uppercase tracking-wide hover:bg-accent disabled:opacity-60" />
        ) : null}
      </div>
    </>
  );

  return (
    <>
      {/* Large : le rail, collant. */}
      <nav
        aria-label={t("cab.brand")}
        className="cab-rail hidden flex-col border-e border-border bg-sidebar lg:sticky lg:top-0 lg:flex lg:h-screen"
      >
        {contenu}
      </nav>
      {/* Étroit : un tiroir. */}
      {ouvert ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <button
            type="button"
            aria-label={t("malica.panneau.fermer")}
            onClick={fermerTiroir}
            className="flex-1 bg-foreground/30"
          />
          <nav
            aria-label={t("cab.brand")}
            className="cab-rail flex w-[280px] flex-col overflow-y-auto bg-sidebar"
          >
            {contenu}
          </nav>
        </div>
      ) : null}
    </>
  );
}

/**
 * Ce que « Tout chercher » trouve : des écrans, des clients, des pièces (n°,
 * émetteur, montant) et des écritures (compte, libellé). Recette du
 * 11 novembre 2026 : seuls les clients se trouvaient, et « Échéances » tapé
 * avec un accent composé ne trouvait pas l'écran. Pièces et écritures sont
 * lues par le serveur sous l'identité de qui cherche (`supervision.chercher`).
 */
function Resultats({
  cabinetId,
  recherche,
  clients,
  groupes,
  onChoisi,
}: {
  cabinetId: string;
  recherche: string;
  clients: ClientSummary[];
  groupes: Groupe[];
  onChoisi: () => void;
}) {
  const { t, locale } = useI18n();
  const q = plier(recherche.trim());
  const ecrans = groupes.flatMap((g) => g.items).filter((e) => plier(e.label).includes(q));
  const trouves = clients.filter((c) => plier(c.name).includes(q)).slice(0, 8);
  const texte = recherche.trim();
  const serveur = useQuery({
    queryKey: ["cab-recherche", cabinetId, texte],
    queryFn: () => office().supervision.chercher(cabinetId, texte),
    enabled: texte.length >= 2,
    staleTime: 30_000,
  });
  const pieces = serveur.data?.pieces ?? [];
  const ecritures = serveur.data?.ecritures ?? [];
  const titre = (cle: MessageKey) => (
    <p className="px-2.5 pb-1 pt-1.5 text-[9px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
      {t(cle)}
    </p>
  );
  const lien = "block px-2.5 py-1.5 text-[12.5px] hover:bg-accent";
  const detail = "num block text-[10.5px] text-muted-foreground";
  if (ecrans.length + trouves.length + pieces.length + ecritures.length === 0) {
    return (
      <p className="mt-1 px-2.5 py-2 text-[12px] text-muted-foreground">
        {serveur.isFetching ? t("common.loading") : t("cab.palette.none")}
      </p>
    );
  }
  return (
    <div className="mt-1 divide-y divide-border border border-border bg-card">
      {ecrans.length > 0 ? (
        <div className="py-1">
          {titre("cab.palette.screens")}
          {ecrans.map((e) => (
            <Link key={e.to} to={e.to} onClick={onChoisi} className={lien}>
              {e.label}
            </Link>
          ))}
        </div>
      ) : null}
      {trouves.length > 0 ? (
        <div className="py-1">
          {titre("cab.palette.clients")}
          {trouves.map((c) => (
            <Link
              key={c.tenantId}
              to="/cabinet/dossier/$clientId"
              params={{ clientId: c.tenantId }}
              onClick={onChoisi}
              className={lien}
            >
              {c.name}
            </Link>
          ))}
        </div>
      ) : null}
      {pieces.length > 0 ? (
        <div className="py-1">
          {titre("cab.palette.pieces")}
          {pieces.map((p) => (
            <Link
              key={p.pieceId}
              to="/cabinet/piece/$pieceId"
              params={{ pieceId: p.pieceId }}
              onClick={onChoisi}
              className={lien}
            >
              {[p.emetteur, p.reference].filter(Boolean).join(" · ") || t("cab.review.document")}
              <span className={detail}>
                {[p.client, p.montant ? montant(p.montant, locale) : null]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </Link>
          ))}
        </div>
      ) : null}
      {ecritures.length > 0 ? (
        <div className="py-1">
          {titre("cab.palette.ecritures")}
          {ecritures.map((e) =>
            e.pieceId ? (
              <Link
                key={e.ecritureId}
                to="/cabinet/piece/$pieceId"
                params={{ pieceId: e.pieceId }}
                onClick={onChoisi}
                className={lien}
              >
                {[e.compte, e.libelle].filter(Boolean).join(" · ")}
                <span className={detail}>
                  {[e.client, e.dateEcriture].filter(Boolean).join(" · ")}
                </span>
              </Link>
            ) : (
              <Link
                key={e.ecritureId}
                to="/cabinet/journal"
                search={{ client: e.tenantId }}
                onClick={onChoisi}
                className={lien}
              >
                {[e.compte, e.libelle].filter(Boolean).join(" · ")}
                <span className={detail}>
                  {[e.client, e.dateEcriture].filter(Boolean).join(" · ")}
                </span>
              </Link>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------- la barre du haut */

function BarreDuHaut({
  section,
  detail,
  nonLues,
  panneauOuvert,
  basculerPanneau,
  ouvrirTiroir,
  clients,
  groupes,
  cabinetId,
}: {
  cabinetId: string;
  section: string;
  detail: string;
  nonLues: number;
  panneauOuvert: boolean;
  basculerPanneau: () => void;
  ouvrirTiroir: () => void;
  clients: ClientSummary[];
  groupes: Groupe[];
}) {
  const { t } = useI18n();
  // Le compte exact se lit dans l'étiquette ; la pastille, elle, plafonne à « 99+ ».
  const cloche =
    nonLues > 0
      ? t("cab.top.notifications.nonLues", { count: nonLues })
      : t("cab.top.notifications");
  const [recherche, setRecherche] = useState("");
  const [ouverte, setOuverte] = useState(false);
  const champ = useRef<HTMLInputElement | null>(null);

  // ⌘K / Ctrl+K : la recherche, depuis n'importe quel écran.
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOuverte(true);
        setTimeout(() => champ.current?.focus(), 0);
      }
      if (e.key === "Escape") setOuverte(false);
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, []);

  return (
    <div className="cab-topbar sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-background/95 px-4 py-2.5 backdrop-blur sm:px-6 lg:px-9">
      <button
        type="button"
        onClick={ouvrirTiroir}
        aria-label={t("cab.top.menu")}
        className="flex h-11 w-11 lg:h-[34px] lg:w-[34px] shrink-0 items-center justify-center border border-border bg-card lg:hidden"
      >
        <Menu size={16} />
      </button>
      <p className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">
        <span className="font-semibold text-foreground">{section}</span>
        {detail ? (
          <>
            <span className="text-border"> / </span>
            {detail}
          </>
        ) : null}
      </p>
      <div className="relative hidden lg:block">
        <button
          type="button"
          onClick={() => {
            setOuverte((o) => !o);
            setTimeout(() => champ.current?.focus(), 0);
          }}
          className="flex items-center gap-2 border border-border bg-card px-2.5 py-1.5 text-muted-foreground hover:bg-accent"
        >
          <Search size={14} />
          <span className="text-[12px] whitespace-nowrap">{t("cab.top.search")}</span>
          <span className="num border border-border px-1 py-0.5 text-[9.5px]">⌘K</span>
        </button>
        {ouverte ? (
          <div className="absolute end-0 top-full z-40 mt-1 w-[360px] border border-border bg-card p-2 shadow-none">
            <input
              ref={champ}
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder={t("cab.top.search")}
              aria-label={t("cab.top.searchAria")}
              className="w-full border border-border bg-background px-2.5 py-2 text-[12.5px] outline-none focus:border-foreground"
            />
            {recherche.trim() ? (
              <Resultats
                cabinetId={cabinetId}
                recherche={recherche}
                clients={clients}
                groupes={groupes}
                onChoisi={() => {
                  setRecherche("");
                  setOuverte(false);
                }}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      <Link
        to="/cabinet/notifications"
        aria-label={cloche}
        title={cloche}
        className="relative flex h-11 w-11 lg:h-[34px] lg:w-[34px] shrink-0 items-center justify-center border border-border bg-card hover:bg-accent"
      >
        <Bell size={16} strokeWidth={1.9} aria-hidden />
        {nonLues > 0 ? (
          // « 100 » débordait la pastille à 375 px (4 novembre 2026) : trois
          // chiffres n'y tiennent pas, « 99+ » si, sur une ligne.
          <span
            aria-hidden
            className="num absolute -end-px -top-px min-w-[14px] max-w-[calc(100%+2px)] whitespace-nowrap bg-marigold px-[3px] text-center text-[9px] font-semibold leading-[14px] tracking-[-0.02em] text-primary-foreground"
          >
            {compteDuBadge(nonLues)}
          </span>
        ) : null}
      </Link>
      <button
        type="button"
        onClick={basculerPanneau}
        aria-label={t("cab.top.malica")}
        aria-pressed={panneauOuvert}
        title={t("cab.top.malica")}
        className={cn(
          // 44 px au téléphone, comme toute cible du cabinet ; 34 px au bureau.
          "flex h-11 w-11 shrink-0 items-center justify-center border p-[3px] lg:h-auto lg:w-auto",
          panneauOuvert ? "border-foreground bg-card" : "border-border bg-card hover:bg-accent",
        )}
      >
        <MalicaAvatar size={26} alt="Malica" rond />
      </button>
    </div>
  );
}

/* --------------------------------------------------- le bandeau de dossier */

function BandeauDossier({
  clientId,
  clients,
  onChanger,
}: {
  clientId: string;
  clients: ClientSummary[];
  onChanger: (id: string) => void;
}) {
  const { t } = useI18n();
  const client = clients.find((c) => c.tenantId === clientId) ?? null;
  const classeOnglet =
    "cab-cible inline-flex items-center whitespace-nowrap border-b-2 border-transparent py-2.5 text-[12.5px] text-muted-foreground hover:text-foreground [&.active]:border-foreground [&.active]:text-foreground";
  return (
    // `cab-lisible` : le bandeau vit hors du contenu, ses cibles aussi doivent
    // tenir sous le doigt (mesure du 5 novembre 2026).
    <div className="cab-lisible border-b border-foreground bg-sidebar">
      <div className="flex flex-wrap items-center gap-3.5 px-4 pt-3 sm:px-6 lg:px-9">
        <Link
          to="/cabinet/clients"
          aria-label={t("cab.dossier.back")}
          title={t("cab.dossier.back")}
          className="flex h-11 w-11 shrink-0 items-center justify-center border border-border bg-card lg:h-[30px] lg:w-[30px]"
        >
          <ChevronLeft size={13} />
        </Link>
        <div className="min-w-0">
          <p className="text-[9px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
            {t("cab.dossier.kicker")}
          </p>
          <p className="mt-1 flex flex-wrap items-baseline gap-2.5">
            <span className="text-[16px] font-semibold tracking-[-0.015em]">
              {client?.name ?? "…"}
            </span>
            {client?.legalId ? (
              <span className="num text-[10.5px] text-muted-foreground">{client.legalId}</span>
            ) : null}
          </p>
        </div>
        <span className="flex-1" />
        <label className="flex items-center gap-2">
          <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {t("cab.dossier.change")}
          </span>
          <select
            value={clientId}
            onChange={(e) => onChanger(e.target.value)}
            aria-label={t("cab.dossier.change")}
            className="max-w-[240px] border border-border bg-card px-2.5 py-1.5 text-[12.5px]"
          >
            {dossiersAOuvrir(clients).map((c) => (
              <option key={c.tenantId} value={c.tenantId}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex gap-4 overflow-x-auto px-4 sm:px-6 lg:px-9">
        <Link
          to="/cabinet/dossier/$clientId"
          params={{ clientId }}
          className={classeOnglet}
          activeOptions={{ exact: true }}
        >
          {t("cab.dossier.tab.synthese")}
        </Link>
        {ONGLETS_DU_DOSSIER.map((o) => (
          <Link key={o.to} to={o.to} className={classeOnglet}>
            {t(o.label)}
          </Link>
        ))}
      </div>
    </div>
  );
}
