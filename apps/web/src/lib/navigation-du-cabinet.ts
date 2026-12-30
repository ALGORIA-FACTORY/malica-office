/**
 * La carte de l'espace comptabilité : trois entrées dans le rail, leurs pages en onglets
 * dans l'en-tête, Réglages en bas (décision du dirigeant, 13 décembre 2026).
 *
 * Une seule table : le rail, les onglets de l'en-tête, la recherche des écrans et le verrou
 * « hors de votre rôle » la lisent. Une page se montre si le référentiel ouvre son droit
 * (`ref.droits_des_roles`, lu par `acces.monAcces`) ; sans droit, elle est à tous les
 * membres. L'écran ne déduit rien du nom du rôle, et chaque porte refait son contrôle.
 */
import {
  Bell,
  BookOpen,
  CalendarClock,
  CalendarDays,
  Download,
  Gauge,
  Inbox,
  Library,
  MessageSquare,
  MessagesSquare,
  NotebookText,
  Plug,
  Scale,
  ScanSearch,
  Settings2,
  ShieldCheck,
  UserRound,
  Users,
  CreditCard,
  Folder,
  House,
  Landmark,
  ReceiptText,
  Sun,
  type LucideIcon,
} from "lucide-react";

import { COMMERCE } from "@/capabilities/coque";
import type { MessageKey } from "@/i18n";
import { DROITS_QUI_OUVRENT_LES_HONORAIRES, type Droit } from "@malica/socle/ports/repositories";

/** Les comptes réels qu'une page peut porter en badge. */
export type CompteDuCabinet =
  "aSuperviser" | "arrivees" | "demandes" | "conseil" | "nonLues" | "clients" | "echeances";

export interface PageDuCabinet {
  to: string;
  label: MessageKey;
  icon: LucideIcon;
  /** L'adresse seule, sans ses sous-adresses (Aujourd'hui = `/cabinet`). */
  exact?: boolean;
  /** Les autres adresses qui appartiennent à cette page (une pièce, un dossier, un livre). */
  aussi?: readonly string[];
  /** Le droit qui ouvre la page, ou un seul de plusieurs ; sans droit, elle est à tous. */
  droit?: Droit | readonly Droit[];
  compte?: CompteDuCabinet;
  /** Le badge parle d'une attente (or) plutôt que d'un volume (encre). */
  attente?: boolean;
  /** La page s'ouvre par l'en-tête (un bouton, la cloche), pas par un onglet de la section. */
  enTete?: boolean;
  /** La page vend (offres, prix) : absente de l'application installée (`COMMERCE`). */
  commerce?: boolean;
}

type CleDeSection = "quotidien" | "dossiers" | "cabinet" | "reglages";

export interface SectionDuCabinet {
  key: CleDeSection;
  label: MessageKey;
  icon: LucideIcon;
  pages: readonly PageDuCabinet[];
  /**
   * Ses pages en pastilles sous le titre de la page (`EnteteDesReglages`), pas en onglets dans
   * la barre du haut : les réglages en comptent trop pour la barre (maquette « Réglages »).
   */
  enPastilles?: boolean;
}

/** Les livres d'un dossier : un seul onglet « Livres », leurs écrans dans le bandeau du dossier. */
const LIVRES_DU_DOSSIER = [
  "/cabinet/journal",
  "/cabinet/propositions",
  "/cabinet/rapprochement",
  "/cabinet/etat-de-rapprochement",
  "/cabinet/tiers",
  "/cabinet/immobilisations",
  "/cabinet/stocks",
  "/cabinet/pv",
  "/cabinet/cours",
] as const;

export const SECTIONS_DU_CABINET: readonly SectionDuCabinet[] = [
  {
    key: "quotidien",
    label: "cab.nav.section.quotidien",
    icon: Sun,
    pages: [
      // Aujourd'hui compte les pièces arrivées ce jour ; Pièces, toutes celles qui attendent la
      // revue, et c'est elle qui ouvre la revue d'une pièce (maquette du 13 décembre).
      {
        to: "/cabinet",
        label: "cab.nav.today",
        icon: House,
        exact: true,
        compte: "arrivees",
      },
      {
        to: "/cabinet/pieces",
        label: "cab.nav.pieces",
        icon: Inbox,
        aussi: ["/cabinet/piece/"],
        compte: "aSuperviser",
      },
      // Ce que les sociétés demandent : mandats, suppressions, rappels, compléments (maquette
      // du 13 décembre). Le badge ne s'ajoute pas à celui de la section : ces pièces sont
      // déjà dans la file d'Aujourd'hui.
      {
        to: "/cabinet/demandes",
        label: "cab.nav.demandes",
        icon: MessagesSquare,
        compte: "demandes",
        attente: true,
      },
      {
        to: "/cabinet/echeances",
        label: "cab.nav.echeances",
        icon: CalendarClock,
        compte: "echeances",
        attente: true,
      },
      {
        to: "/cabinet/conseil",
        label: "cab.nav.conseil",
        icon: MessageSquare,
        compte: "conseil",
        attente: true,
        enTete: true,
      },
      {
        to: "/cabinet/notifications",
        label: "cab.nav.notifications",
        icon: Bell,
        compte: "nonLues",
        attente: true,
        enTete: true,
      },
    ],
  },
  {
    key: "dossiers",
    label: "cab.nav.section.dossiers",
    icon: Folder,
    // L'ordre de la maquette du 13 décembre : Clients, Abonnements, Bibliothèque, Livres,
    // Exports des écritures, Honoraires.
    pages: [
      {
        to: "/cabinet/clients",
        label: "cab.nav.clients",
        icon: Users,
        aussi: ["/cabinet/dossier/"],
        compte: "clients",
      },
      {
        to: "/cabinet/abonnements",
        label: "cab.nav.abonnements",
        icon: CreditCard,
        droit: "cabinet.abonnements",
        commerce: true,
      },
      { to: "/cabinet/bibliotheque", label: "cab.biblio.title", icon: Library },
      {
        to: "/cabinet/journal",
        label: "cab.nav.livres",
        icon: NotebookText,
        aussi: LIVRES_DU_DOSSIER,
      },
      { to: "/cabinet/export", label: "cab.nav.export", icon: Download },
      {
        to: "/cabinet/honoraires",
        label: "cab.nav.honoraires",
        icon: ReceiptText,
        aussi: ["/cabinet/facture/"],
        // La facture Malica et les honoraires : au responsable, et à qui il délègue la
        // facturation ou l'encaissement.
        droit: DROITS_QUI_OUVRENT_LES_HONORAIRES,
      },
    ],
  },
  {
    key: "cabinet",
    label: "cab.nav.section.cabinet",
    icon: Landmark,
    pages: [
      {
        to: "/cabinet/pilotage",
        label: "cab.nav.pilotage",
        icon: Gauge,
        droit: "cabinet.indicateurs",
      },
      {
        to: "/cabinet/equipe",
        label: "cab.nav.equipe",
        icon: Users,
        droit: "cabinet.equipe",
      },
      {
        to: "/cabinet/roles",
        label: "cab.nav.roles",
        icon: ShieldCheck,
        droit: "cabinet.equipe",
      },
    ],
  },
  {
    key: "reglages",
    label: "cab.nav.settings",
    icon: Settings2,
    enPastilles: true,
    // Dans l'ordre de la maquette « Réglages » : Mon profil d'abord, que chaque membre règle ;
    // les autres onglets suivent le droit de paramétrer (lot 8, 13 décembre 2026).
    pages: [
      { to: "/cabinet/profil", label: "cab.nav.profil", icon: UserRound },
      {
        to: "/cabinet/calendrier",
        label: "cab.settings.tab.calendrier",
        icon: CalendarDays,
        droit: "cabinet.parametrer",
      },
      { to: "/cabinet/plan", label: "cab.nav.plan", icon: BookOpen, droit: "cabinet.parametrer" },
      {
        to: "/cabinet/lecteurs",
        label: "cab.nav.lecteurs",
        icon: ScanSearch,
        droit: "cabinet.parametrer",
      },
      {
        to: "/cabinet/integrations",
        label: "cab.settings.tab.integrations",
        icon: Plug,
        droit: "cabinet.parametrer",
      },
      {
        to: "/cabinet/reglages",
        label: "cab.settings.tab.cabinet",
        icon: Settings2,
        droit: "cabinet.parametrer",
      },
      {
        to: "/cabinet/regles",
        label: "cab.settings.tab.comptabilite",
        icon: Scale,
        droit: "cabinet.parametrer",
      },
    ],
  },
];

/** Les adresses de paiement de la facture Malica : la page des abonnements les ouvre. */
const ADRESSES_DE_LA_FACTURE_MALICA = ["/cabinet/payer/", "/cabinet/regler/"] as const;

function couvre(page: PageDuCabinet, path: string): boolean {
  const chemin = path.replace(/\/+$/, "") || "/";
  if (chemin === page.to) return true;
  if (!page.exact && chemin.startsWith(`${page.to}/`)) return true;
  return (page.aussi ?? []).some((a) =>
    a.endsWith("/") ? chemin.startsWith(a) : chemin === a || chemin.startsWith(`${a}/`),
  );
}

/** La page à laquelle une adresse appartient, et sa section ; rien pour une adresse inconnue. */
export function pageDeLAdresse(
  path: string,
): { section: SectionDuCabinet; page: PageDuCabinet } | null {
  for (const section of SECTIONS_DU_CABINET) {
    for (const page of section.pages) {
      if (couvre(page, path)) return { section, page };
    }
  }
  return null;
}

/** La page est-elle ouverte à ces droits ? Une page sans droit l'est à tout membre. */
function pageOuverte(page: PageDuCabinet, droits: readonly Droit[]): boolean {
  if (page.commerce && !COMMERCE) return false;
  if (!page.droit) return true;
  const ouvrent = typeof page.droit === "string" ? [page.droit] : page.droit;
  return ouvrent.some((d) => droits.includes(d));
}

/** Les sections que ces droits ouvrent, chacune avec ses seules pages ouvertes. */
export function sectionsOuvertes(droits: readonly Droit[]): SectionDuCabinet[] {
  return SECTIONS_DU_CABINET.map((s) => ({
    ...s,
    pages: s.pages.filter((p) => pageOuverte(p, droits)),
  })).filter((s) => s.pages.length > 0);
}

/**
 * Cette adresse est-elle hors des droits de la personne ? Faux pour une adresse que la carte
 * ne connaît pas : le verrou ne ferme que ce qu'il sait nommer.
 */
export function adresseHorsDuRole(path: string, droits: readonly Droit[]): boolean {
  const chemin = path.replace(/\/+$/, "");
  if (ADRESSES_DE_LA_FACTURE_MALICA.some((a) => chemin.startsWith(a))) {
    return !droits.includes("cabinet.abonnements");
  }
  const trouvee = pageDeLAdresse(path);
  return trouvee ? !pageOuverte(trouvee.page, droits) : false;
}
