/**
 * La coquille du cabinet.
 *
 * ============================================================== POURQUOI
 *
 * Trois colonnes : un rail repliable à gauche, la colonne de travail, le
 * panneau de Malica à droite (320 px). Le rail n'a que trois entrées — Au
 * quotidien, Dossiers, Cabinet — et Réglages en bas ; les pages de l'entrée
 * ouverte sont des onglets dans la barre du haut, avec la recherche (une
 * icône), la cloche et le bouton de Malica (décision du dirigeant, 13 décembre
 * 2026). Un bandeau de dossier apparaît quand on visite un client.
 *
 * La carte vit dans `lib/navigation-du-cabinet.ts` : une page ne se montre que
 * si le référentiel ouvre son droit, et une page ouverte hors de ces droits dit
 * « hors de votre rôle ». Les badges sont des comptes RÉELS — la file à
 * superviser, les notifications non lues, les mandats.
 *
 * Rien ici ne décide de comptabilité : la coquille situe, elle ne juge pas.
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  Outlet,
  retainSearchParams,
  useNavigate,
  useParams,
  useRouterState,
} from "@tanstack/react-router";
import {
  Bell,
  Boxes,
  Building2,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Coins,
  Download,
  FileText,
  Landmark,
  LayoutGrid,
  ListChecks,
  Lock,
  Menu,
  NotebookText,
  Plus,
  Search,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CabinetProvider } from "@/components/malica/cabinet-context";
import { DeposerUnDocument } from "@/components/malica/deposer-un-document";
import { EcritureLibre } from "@/components/malica/ecriture-libre";
import { estComptabiliteInterne } from "@/lib/comptabilite-interne";
import { LectureEnEchec } from "@/components/malica/lecture-en-echec";
import { useDossierCourant } from "@/components/malica/dossier-courant";
import { ONGLETS_DES_LIVRES } from "@/hooks/use-dossier-des-livres";
import { LanguageSwitcher } from "@/components/malica/LanguageSwitcher";
import {
  EmptyState,
  MalicaAvatar,
  MalicaPanel,
  MalicaPoignee,
} from "@/components/malica/office-ui";
import { PanneauCabinet } from "@/components/malica/panneau-cabinet";
import { usePanneauMalica } from "@/components/malica/panneau-malica";
import { ClocheDuCabinet } from "@/components/malica/cloche-du-cabinet";
import { RaccourcisClavier } from "@/components/malica/raccourcis-clavier";
import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { LienConfidentialite } from "@/components/malica/lien-confidentialite";
import { SurfaceComptabilite } from "@/components/malica/surface-comptabilite";
import { MalicaChat } from "@/components/malica/MalicaChat";
import { useNotificationsDuCabinet } from "@/hooks/use-notifications-du-cabinet";
import { useArriveeVue } from "@/hooks/use-arrivee-vue";
import { useBureau } from "@/hooks/use-bureau";
import { useChoixAuCentre } from "@/hooks/use-choix-au-centre";
import { useMonAcces } from "@/hooks/use-mon-acces";
import { useI18n, type MessageKey } from "@/i18n";
import { echeancesUrgentes, useEcheancesDuPortefeuille } from "@/lib/echeances-du-portefeuille";
import { arriveeLeJour } from "@/lib/file-cabinet";
import { boutonDuRaccourci } from "@/lib/raccourcis-du-cabinet";
import { initialesDe } from "@/lib/initiales";
import {
  adresseHorsDuRole,
  pageDeLAdresse,
  sectionsOuvertes,
  type CompteDuCabinet,
  type PageDuCabinet,
  type SectionDuCabinet,
} from "@/lib/navigation-du-cabinet";
import { compteDuBadge, jourLocal, montant } from "@/lib/lisible";
import { plier } from "@/lib/mes-societes";
import { roleDuCabinet } from "@/lib/role-lisible";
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
  staticData: { titre: "espaces.comptabilite" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "File priorisée, écran côte-à-côte pièce et écriture, retour avec motif gouverné et contre-passation datée.",
      },
      { property: "og:title", content: "Supervision comptabilité — Malica Office" },
      {
        property: "og:description",
        content: "File priorisée, revue côte à côte, retour motivé au client.",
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

/* ----------------------------------------------------------------- la carte */

/** Un écran que la recherche sait ouvrir : une page de la carte ou un onglet du dossier. */
interface Ecran {
  to: string;
  label: string;
}

/** Les comptes réels, par nom : la carte dit quelle page en porte un. */
type Comptes = Readonly<Record<CompteDuCabinet, number>>;

/** Le badge d'une section : ses attentes et sa file, jamais un volume (les clients). */
function badgeDeLaSection(section: SectionDuCabinet, comptes: Comptes) {
  // Les arrivées du jour sont déjà dans la file : elles ne s'ajoutent pas au badge.
  const pages = section.pages.filter(
    (p) =>
      p.compte &&
      p.compte !== "clients" &&
      p.compte !== "demandes" &&
      p.compte !== "arrivees" &&
      p.compte !== "echeances",
  );
  return {
    total: pages.reduce((n, p) => n + comptes[p.compte!], 0),
    attente: pages.some((p) => p.attente && comptes[p.compte!] > 0),
  };
}

/**
 * Les livres du dossier courant, en onglets sous l'en-tête (maquette « Livres ») : le journal du
 * jour, les immobilisations, les stocks, la banque, les PV et les cours. Les échéances et le
 * logiciel ont leur propre entrée ; les propositions s'ouvrent depuis Aujourd'hui et la banque.
 */
/** Les écrans des livres : les onglets, et ceux qui en suivent le dossier. */
const ECRANS_DES_LIVRES: ReadonlyArray<{ to: string; label: MessageKey }> = [
  ...ONGLETS_DES_LIVRES,
  { to: "/cabinet/propositions", label: "cab.nav.propositions" },
  { to: "/cabinet/etat-de-rapprochement", label: "cab.etat.titre" },
];

const CLE_RAIL = "cabinet.rail.replie";

/** Le rôle de la personne, dans sa langue — la plateforme d'abord, parce qu'elle voit tout. */
function libelleDuRole(acces: MonAcces | null, t: (k: MessageKey) => string): string {
  if (!acces) return "";
  if (acces.plateforme) return t("cab.rail.role.plateforme");
  return roleDuCabinet(acces.role, t);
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
  const surUneFiche = Object.keys(useParams({ strict: false })).length > 0;

  const cabinets = useQuery({
    queryKey: ["my-cabinets"],
    queryFn: () => office().supervision.listMyCabinets(),
  });
  // Ses comptabilités, et les sociétés dont elle tient la comptabilité interne.
  const listees = cabinets.data ?? [];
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
    // Une liste qui n'a pas pu être lue ne dit pas qu'elle n'en a aucune.
    if (!cabinets.isSuccess) return;
    if (!org && hasPme) void navigate({ to: "/office" });
  }, [cabinets.isSuccess, org, hasPme, navigate]);

  if (cabinets.isPending) {
    return (
      <main className="w-full px-4 py-8 sm:px-6 lg:px-9 lg:py-12">
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      </main>
    );
  }

  const listeEnEchec = (
    <LectureEnEchec
      lectures={[cabinets]}
      ou="routes/_authenticated/cabinet"
      surface="comptabilite"
    />
  );

  if (!org && cabinets.isError) {
    return (
      <SurfaceComptabilite className="cabinet-workspace">
        <main className="w-full px-4 py-8 sm:px-6 lg:px-9 lg:py-12">{listeEnEchec}</main>
      </SurfaceComptabilite>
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
      {listees.length > 1 ? (
        <div className="flex items-center gap-3 border-b border-border bg-card px-4 py-2 text-[13px]">
          <label htmlFor="choix-de-la-societe" className="text-muted-foreground">
            {t(
              listees.every(estComptabiliteInterne)
                ? "cab.societes.choisir"
                : "espaces.comptabilite",
            )}
          </label>
          <select
            id="choix-de-la-societe"
            value={org.id}
            onChange={(e) =>
              // Une pièce ou un dossier ouverts sont à l'autre : on repart de son accueil.
              void navigate({
                to: surUneFiche ? "/cabinet" : ".",
                search: { societe: e.target.value },
              })
            }
            className="border border-border bg-background px-2 py-1"
          >
            {listees.map((o) => (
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
            avis={listeEnEchec}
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
  avis,
  hasPme,
  path,
  panneauOuvert,
  ouvrirPanneau,
  fermerPanneau,
  panel,
}: {
  org: Organization;
  /** Ce qui n'a pas pu être relu de ses comptabilités, au-dessus de l'écran. */
  avis: React.ReactNode;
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
  const aTraiter = (queue.data ?? []).filter(
    (r) => mandatsActifs.has(r.tenantId) && A_TRAITER.has(r.statut),
  );
  const aSuperviser = aTraiter.length;
  // Aujourd'hui compte les pièces arrivées ce jour ; Pièces, toutes celles qui attendent.
  const arrivees = aTraiter.filter((r) => arriveeLeJour(r.envoyeeLe)).length;
  const nonLues = (notifications.data ?? []).filter((n) => !n.readAt).length;
  // L'onglet Échéances porte ce qui presse (maquette « Échéances 4 ») : la même lecture
  // que la page, en retard et dans la semaine.
  const idsDuPortefeuille = useMemo(
    () => (clients.data ?? []).map((c) => c.tenantId),
    [clients.data],
  );
  const { echeances } = useEcheancesDuPortefeuille(org.id, idsDuPortefeuille);
  const urgentes = echeancesUrgentes(echeances.data ?? [], jourLocal(new Date()));
  // Les demandes des sociétés : sur une pièce d'un mandat actif, ou un mandat proposé.
  const invitations = useQuery({
    queryKey: ["invitations-pour-moi"],
    queryFn: () => office().collab.invitationsPourMoi(),
  });
  const demandes =
    (queue.data ?? []).filter((r) => mandatsActifs.has(r.tenantId) && r.demandeEnAttente).length +
    (invitations.data ?? []).filter((i) => i.kind === "pme" && i.role === "expert").length;
  const premiere =
    (queue.data ?? []).find((r) => mandatsActifs.has(r.tenantId) && A_TRAITER.has(r.statut))
      ?.pieceId ?? null;
  // Un mandat révoqué ou refusé reste lisible dans la liste, mais il ne compte
  // plus parmi les dossiers tenus (ANO-013, 21 octobre 2026).
  const nbClients = clients.data ? compterLesMandatsActifs(clients.data) : null;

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

  // L'arrivée (maquette du 13 décembre) : le responsable d'un espace encore sans client,
  // qui ne l'a jamais vue, y est mené une fois depuis Aujourd'hui. Un espace qui tient déjà
  // des dossiers n'est pas interrompu.
  const arrivee = useArriveeVue();
  const menerALArrivee =
    path === "/cabinet" &&
    arrivee.chargee &&
    !arrivee.vue &&
    acces.data?.role === "expert" &&
    clients.isSuccess &&
    (clients.data ?? []).length === 0;
  useEffect(() => {
    if (menerALArrivee) void navigate({ to: "/cabinet/arrivee", replace: true });
  }, [menerALArrivee, navigate]);

  // Les droits ne sont lus qu'une fois l'accès connu : avant, rien n'est montré ni fermé.
  const droits = acces.data?.droits ?? [];
  const sections = sectionsOuvertes(droits);
  const comptes: Comptes = {
    aSuperviser,
    arrivees,
    demandes,
    conseil: conseil.data?.totaux.enAttente ?? 0,
    nonLues,
    clients: nbClients ?? 0,
    echeances: urgentes.enRetard.length + urgentes.sousSept.length,
  };
  const ici = pageDeLAdresse(path);
  const horsDuRole = acces.isSuccess && adresseHorsDuRole(path, droits);
  // La recherche connaît les pages ouvertes et les onglets du dossier.
  const ecrans: Ecran[] = [
    ...sections.flatMap((s) => s.pages.map((p) => ({ to: p.to, label: t(p.label) }))),
    ...ECRANS_DES_LIVRES.map((o) => ({ to: o.to, label: t(o.label) })),
  ];

  const dossierVisite = path.startsWith("/cabinet/dossier/") ? (path.split("/")[3] ?? null) : null;
  // Sur un onglet du dossier, le bandeau suit le dossier courant.
  const dossierAffiche =
    dossierVisite ??
    (ECRANS_DES_LIVRES.some((o) => path.startsWith(o.to)) ? (dossierCourant?.id ?? null) : null);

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
        sections={sections}
        sectionActive={ici?.section.key ?? null}
        comptes={comptes}
        ecrans={ecrans}
        replie={replie}
        basculer={basculerRail}
        nbClients={nbClients}
        clients={clients.data ?? []}
        email={compte.data?.email ?? null}
        nom={nomDeLaPersonne(profil.data)}
        role={libelleDuRole(acces.data ?? null, t)}
        ouvert={tiroir}
        fermerTiroir={() => setTiroir(false)}
        premiere={premiere}
      />

      <main id="travail-comptabilite" className="cab-main min-w-0 lg:h-screen lg:overflow-y-auto">
        <BarreDuHaut
          section={sections.find((x) => x.key === ici?.section.key) ?? null}
          pageActive={ici?.page.to ?? null}
          comptes={comptes}
          panneauOuvert={panneauOuvert}
          basculerPanneau={panneauOuvert ? fermerParGeste : ouvrirParGeste}
          ouvrirTiroir={() => setTiroir(true)}
          clients={clients.data ?? []}
          lectureDesClients={clients}
          ecrans={ecrans}
          cabinetId={org.id}
          dossierAffiche={dossierAffiche}
        />
        {/* Les livres et le dossier portent leur propre en-tête et leurs onglets (maquette). */}
        {/* `cab-lisible` sur tout l'espace : le plancher de 12 px et les cibles
            de 44 px du téléphone ne couvraient que neuf écrans sur vingt et un
            (mesure du 5 novembre 2026). Le bureau ne change pas (< 640 px). */}
        <div className="cab-content cab-lisible px-4 py-6 sm:px-6 lg:px-10 lg:py-7">
          {avis}
          {horsDuRole ? <PageHorsDuRole /> : <Outlet />}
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
      ) : null}
      {/* Panneau fermé, aucune poignée ne flotte au bureau : elle recouvrait la dernière
          action de l'écran (« Valider », recette E-12, en fr, en et ar). Le bouton Malica
          de la barre du haut ouvre le fil. */}
    </SurfaceComptabilite>
  );
}

/* ------------------------------------------------------------------ le rail */

function Rail({
  org,
  hasPme,
  sections,
  sectionActive,
  comptes,
  ecrans,
  replie,
  basculer,
  nbClients,
  clients,
  email,
  nom,
  role,
  ouvert,
  fermerTiroir,
  premiere,
}: {
  /** La première pièce qui attend la comptabilité : « Commencer la revue » l'ouvre. */
  premiere: string | null;
  org: Organization;
  hasPme: boolean;
  sections: SectionDuCabinet[];
  sectionActive: SectionDuCabinet["key"] | null;
  comptes: Comptes;
  ecrans: Ecran[];
  replie: boolean;
  basculer: () => void;
  /** `null` : ses clients ne sont pas lus, et un compte inconnu ne se dit pas « 0 ». */
  nbClients: number | null;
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
  const principales = sections.filter((s) => s.key !== "reglages");
  const roleOuvert = sections.some((s) => s.pages.some((p) => p.to === "/cabinet/roles"));
  const reglages = sections.find((s) => s.key === "reglages") ?? null;
  const entree = (section: SectionDuCabinet) => {
    const actif = section.key === sectionActive;
    const Icone = section.icon;
    const badge = badgeDeLaSection(section, comptes);
    return (
      <Link
        to={section.pages[0]!.to}
        // Exact : sinon le routeur marque aussi « Au quotidien » (`/cabinet`) sur toute page.
        activeOptions={{ exact: true }}
        title={t(section.label)}
        aria-current={actif ? "page" : undefined}
        className={cn("cb-entree", replie ? "justify-center px-0" : "")}
      >
        <Icone size={18} strokeWidth={1.8} className="shrink-0" />
        {!replie ? (
          <>
            <span className="min-w-0 flex-1 truncate">{t(section.label)}</span>
            {badge.total ? (
              <span className="cb-compte num" data-attente={badge.attente ? "" : undefined}>
                {compteDuBadge(badge.total)}
              </span>
            ) : null}
          </>
        ) : badge.attente ? (
          <span
            aria-hidden
            className="absolute end-2 top-1.5 h-1.5 w-1.5 rounded-full bg-marigold"
          />
        ) : null}
      </Link>
    );
  };

  const contenu = (
    <>
      {/* L'organisation : sa marque, son nom, ses clients ; le repli de la barre. */}
      <div className={cn("cb-ident", replie ? "flex-col" : "")}>
        <Link to="/office" className="cb-ident-carte" title={org.name}>
          <span
            aria-hidden
            className="cab-brand-mark"
            data-logo={org.name.trim().toUpperCase() === "AUDICORP" ? "" : undefined}
          >
            {org.name.trim().toUpperCase() === "AUDICORP" ? (
              <img src="/cabinet/audicorp.jpg" alt="" width={36} height={36} />
            ) : (
              <Building2 size={18} strokeWidth={1.7} />
            )}
          </span>
          {!replie ? (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">{org.name}</span>
              <span className="block truncate text-[12px] text-muted-foreground">
                {estComptabiliteInterne(org) || nbClients === null
                  ? org.jurisdiction
                  : t("cab.rail.societes", { count: nbClients })}
              </span>
            </span>
          ) : null}
          {!replie ? <ChevronsUpDown size={14} aria-hidden className="shrink-0" /> : null}
        </Link>
      </div>

      {/* Commencer la revue : la première pièce qui attend, d'un geste. */}
      {premiere ? (
        <Link
          to="/cabinet/piece/$pieceId"
          params={{ pieceId: premiere }}
          className={cn("cb-revue", replie ? "px-0" : "")}
          title={t("cab.design.commencer")}
        >
          <Check size={16} strokeWidth={2} aria-hidden />
          {!replie ? <span>{t("cab.design.commencer")}</span> : null}
        </Link>
      ) : null}

      {/* Tout chercher : au téléphone, dans le tiroir. */}
      {!replie ? (
        <div className="px-1 pt-2 lg:hidden">
          <label className="cb-champ">
            <Search size={14} className="shrink-0" />
            <input
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder={t("cab.search")}
              aria-label={t("cab.top.searchAria")}
            />
          </label>
          {recherche.trim() ? (
            <Resultats
              cabinetId={org.id}
              recherche={recherche}
              clients={clients}
              ecrans={ecrans}
              onChoisi={() => {
                setRecherche("");
                fermerTiroir();
              }}
            />
          ) : null}
        </div>
      ) : null}

      {/* Les trois entrées ; leurs pages sont des onglets de la barre du haut. */}
      <ul className="cb-entrees">
        {principales.map((section) => (
          <li key={section.key}>{entree(section)}</li>
        ))}
      </ul>

      {/* Pied : l'espace commun, les réglages, la personne et son menu. */}
      <div className="cb-pied">
        <div className={cn("flex gap-1.5", replie ? "flex-col" : "")}>
          <Link
            to="/office"
            className={cn("cb-espace flex-1", replie ? "justify-center px-0" : "")}
            title={t("cab.rail.espaceCommun")}
          >
            <LayoutGrid size={18} strokeWidth={1.8} aria-hidden />
            {!replie ? <span className="flex-1">{t("cab.rail.espaceCommun")}</span> : null}
          </Link>
          {/* Le repli de la barre, au bureau seulement : le tiroir du téléphone n'en a pas. */}
          <button
            type="button"
            onClick={basculer}
            title={replie ? t("cab.rail.expand") : t("cab.rail.reduce")}
            aria-label={replie ? t("cab.rail.expand") : t("cab.rail.reduce")}
            aria-expanded={!replie}
            className="cb-rond cb-replier"
          >
            {replie ? (
              <ChevronRight size={14} className="rtl:rotate-180" />
            ) : (
              <ChevronLeft size={14} className="rtl:rotate-180" />
            )}
          </button>
        </div>
        {reglages ? entree(reglages) : null}
        <details className="cb-moi">
          <summary title={email ?? ""}>
            <span className="cb-moi-ini num">
              {nom || email ? initialesDe(nom ?? email ?? "") : "—"}
            </span>
            {!replie ? (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">
                    {nom ?? email ?? "—"}
                  </span>
                  <span className="cb-moi-role block truncate">{role}</span>
                </span>
                <ChevronDown size={14} aria-hidden className="shrink-0" />
              </>
            ) : null}
          </summary>
          <div className="cb-moi-menu">
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <span className="min-w-0">
                <span className="block text-[11px] text-muted-foreground">
                  {t("cab.rail.pack")}
                </span>
                <span className="num block text-[12px]">
                  {pack.data ? `${pack.data.jurisdiction} · ${pack.data.version}` : t("pack.none")}
                </span>
              </span>
              <span
                aria-hidden
                className={cn(
                  "h-2 w-2 shrink-0 rounded-full",
                  pack.data?.ratified ? "bg-signal-ok" : "bg-signal-warn",
                )}
              />
            </div>
            {/* Le menu du prototype : mon profil, mon rôle, les raccourcis, puis le reste. */}
            <Link to="/cabinet/profil">{t("cab.nav.profil")}</Link>
            {roleOuvert ? <Link to="/cabinet/roles">{t("cab.moi.role")}</Link> : null}
            <RaccourcisClavier />
            <LanguageSwitcher />
            {hasPme ? <Link to="/office">{t("portal.switch")}</Link> : null}
            <LienConfidentialite />
            <SeDeconnecter className="disabled:opacity-60" />
          </div>
        </details>
      </div>
    </>
  );

  return (
    <>
      {/* Large : le rail, collant. */}
      <nav
        aria-label={t("cab.brand")}
        className="cb-rail hidden flex-col border-e border-border bg-sidebar lg:sticky lg:top-0 lg:flex lg:h-screen"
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
            className="flex-1 bg-voile"
          />
          <nav
            aria-label={t("cab.brand")}
            className="cb-rail flex w-[280px] flex-col overflow-y-auto bg-sidebar"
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
  ecrans: tous,
  onChoisi,
}: {
  cabinetId: string;
  recherche: string;
  clients: ClientSummary[];
  ecrans: Ecran[];
  onChoisi: () => void;
}) {
  const { t, locale } = useI18n();
  const q = plier(recherche.trim());
  const ecrans = tous.filter((e) => plier(e.label).includes(q));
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
  pageActive,
  comptes,
  panneauOuvert,
  basculerPanneau,
  ouvrirTiroir,
  clients,
  lectureDesClients,
  ecrans,
  cabinetId,
  dossierAffiche,
}: {
  cabinetId: string;
  /** Le dossier ouvert : l'écriture libre s'y dépose d'abord. */
  dossierAffiche: string | null;
  /** La section ouverte, ses seules pages ouvertes ; rien sur une adresse hors carte. */
  section: SectionDuCabinet | null;
  pageActive: string | null;
  comptes: Comptes;
  panneauOuvert: boolean;
  basculerPanneau: () => void;
  ouvrirTiroir: () => void;
  clients: ClientSummary[];
  /** La même liste, avec l'état de sa lecture : la cloche en dépend. */
  lectureDesClients: UseQueryResult<ClientSummary[]>;
  ecrans: Ecran[];
}) {
  const { t } = useI18n();
  const [recherche, setRecherche] = useState("");
  const [ouverte, setOuverte] = useState(false);
  const champ = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();
  const enCours = clients.filter((c) => c.engagementStatus === "actif" && !c.archive);
  const clientDeDepart =
    enCours.find((c) => c.tenantId === dossierAffiche)?.tenantId ?? enCours[0]?.tenantId ?? null;

  // ⌘K / Ctrl+K : la recherche, depuis n'importe quel écran.
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOuverte(true);
        setTimeout(() => champ.current?.focus(), 0);
      }
      if (e.key === "Escape") setOuverte(false);
      // Entrée, C et E : le bouton qui porte ce raccourci, s'il est à l'écran.
      const bouton = boutonDuRaccourci(e, document);
      if (bouton) {
        e.preventDefault();
        bouton.click();
      }
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, []);

  return (
    <div className="cab-topbar cb-haut sticky top-0 z-30 flex items-center border-b border-border px-4 py-3 backdrop-blur sm:px-6 lg:px-10 lg:py-0">
      <button
        type="button"
        onClick={ouvrirTiroir}
        aria-label={t("cab.top.menu")}
        className="cb-rond cb-burger"
      >
        <Menu size={16} />
      </button>
      <OngletsDeLaSection section={section} pageActive={pageActive} comptes={comptes} />
      <div className="relative hidden lg:block">
        <button
          type="button"
          onClick={() => {
            setOuverte((o) => !o);
            setTimeout(() => champ.current?.focus(), 0);
          }}
          aria-label={t("cab.top.searchAria")}
          title={`${t("cab.top.searchAria")} (⌘K)`}
          aria-expanded={ouverte}
          className="cb-rond"
        >
          <Search size={16} aria-hidden />
        </button>
        {ouverte ? (
          <div className="cb-menu absolute end-0 top-full z-40 mt-2 w-[380px] p-2">
            <input
              ref={champ}
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder={t("cab.top.search")}
              aria-label={t("cab.top.searchAria")}
              className="w-full border border-border bg-background px-3 py-2 text-[13px] outline-none focus:border-foreground"
            />
            {recherche.trim() ? (
              <Resultats
                cabinetId={cabinetId}
                recherche={recherche}
                clients={clients}
                ecrans={ecrans}
                onChoisi={() => {
                  setRecherche("");
                  setOuverte(false);
                }}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      {clientDeDepart ? (
        <EcritureLibre
          className="cb-pilule"
          raccourci="ecriture-libre"
          clients={enCours.map((c) => ({ id: c.tenantId, nom: c.name }))}
          clientId={clientDeDepart}
        >
          <Plus size={16} aria-hidden />
          <span className="cb-pilule-mot">{t("cab.depot.titre.libre")}</span>
        </EcritureLibre>
      ) : null}
      <Link
        to="/cabinet/conseil"
        className="cb-pilule"
        title={t("cab.top.conseil")}
        aria-current={pageActive === "/cabinet/conseil" ? "page" : undefined}
      >
        <Sparkles size={16} aria-hidden />
        <span className="cb-pilule-mot">{t("cab.top.conseil")}</span>
      </Link>
      <ClocheDuCabinet
        cabinetId={cabinetId}
        clients={lectureDesClients}
        actif={pageActive === "/cabinet/notifications"}
      />
      <button
        type="button"
        onClick={basculerPanneau}
        aria-label={t("cab.top.malica")}
        aria-pressed={panneauOuvert}
        title={t("cab.top.malica")}
        className="cb-rond cb-malica"
      >
        <MalicaAvatar size={28} alt="Malica" rond />
      </button>
    </div>
  );
}

/**
 * Les pages de la section ouverte, en onglets. Sur une adresse que la carte ne nomme pas,
 * la barre garde la place sans rien inventer.
 */
function OngletsDeLaSection({
  section,
  pageActive,
  comptes,
}: {
  section: SectionDuCabinet | null;
  pageActive: string | null;
  comptes: Comptes;
}) {
  const { t } = useI18n();
  // Au téléphone, la rangée défile : l'onglet ouvert y reste en vue.
  const rangee = useChoixAuCentre<HTMLElement>(`${section?.label} ${pageActive}`);
  // Le conseil et les notifications s'ouvrent par l'en-tête : ils ne refont pas un onglet.
  const onglets = section ? section.pages.filter((p) => !p.enTete) : [];
  if (!section || onglets.length < 2 || section.enPastilles) {
    return (
      <p className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-foreground">
        {section ? t(section.label) : t("cab.brand")}
      </p>
    );
  }
  return (
    <nav
      ref={rangee}
      aria-label={t(section.label)}
      className="cb-onglets min-w-0 flex-1 overflow-x-auto"
    >
      <span className="cb-onglets-piste">
        {onglets.map((p: PageDuCabinet) => {
          const actif = p.to === pageActive;
          const compte = p.compte && p.compte !== "clients" ? comptes[p.compte] : 0;
          const Icone = p.icon;
          return (
            <Link
              key={p.to}
              to={p.to}
              activeOptions={{ exact: true }}
              aria-current={actif ? "page" : undefined}
              className="cb-onglet"
            >
              <Icone size={16} strokeWidth={1.8} aria-hidden />
              {t(p.label)}
              {compte ? (
                <span className="cb-compte num" data-attente={p.attente ? "" : undefined}>
                  {compteDuBadge(compte)}
                </span>
              ) : null}
            </Link>
          );
        })}
      </span>
    </nav>
  );
}

/** Une page ouverte par son adresse, hors des droits de la personne : dit, jamais vide. */
function PageHorsDuRole() {
  const { t } = useI18n();
  return (
    <section
      role="status"
      className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 border border-border bg-card px-6 py-8 text-center"
    >
      <Lock size={20} strokeWidth={1.8} aria-hidden className="text-muted-foreground" />
      <h1 className="text-[15px] font-semibold">{t("cab.horsDuRole.titre")}</h1>
      <p className="text-[13px] text-muted-foreground">{t("cab.horsDuRole.texte")}</p>
      <Link
        to="/cabinet"
        className="mt-2 border border-foreground bg-foreground px-4 py-2 text-[12px] font-semibold text-background"
      >
        {t("cab.horsDuRole.retour")}
      </Link>
    </section>
  );
}
