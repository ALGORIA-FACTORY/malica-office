/**
 * Le menu de la tour, et ce que chaque entrée ouvre (2 novembre 2026).
 *
 * Quatre groupes, dans l'ordre où un opérateur s'en sert : les CLIENTS
 * (cabinets, PME et leurs abonnements), la PLATEFORME (ce qui vaut pour tous),
 * le CONTRÔLE (journal d'audit, gabarits, opérateurs, support, catalogue — tout en
 * lecture seule, TOU-10 à TOU-14), la LECTURE (ce que les modèles coûtent et qui relit la nuit). Chaque section
 * de réglage est une carte déplacée de l'ancienne page unique, sans changement
 * de comportement ; seul le compte de service a sa carte propre.
 */
import {
  BadgeCheck,
  BookMarked,
  Inbox,
  Building2,
  CalendarDays,
  CreditCard,
  FileSignature,
  FileText,
  Gauge,
  Globe,
  KeyRound,
  LayoutGrid,
  LifeBuoy,
  ListChecks,
  Mail,
  MoonStar,
  Percent,
  Receipt,
  MessagesSquare,
  Scale,
  ScrollText,
  ShieldCheck,
  Smartphone,
  Store,
  ToggleRight,
  TriangleAlert,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import type { MessageKey } from "@/i18n";

import type { CleDeSection } from "./cles-des-sections";

import { ReglerLAbonnement } from "./abonnement";
import { LAccesTotal } from "./acces-total";
import { LesChosesATraiter } from "./a-traiter";
import { LeCalendrierFiscal } from "./calendrier-fiscal";
import {
  LaConsigneDeLAssistant,
  LaRelectureDeLAssistant,
  LePlafondDeLAssistant,
  LeReglageDeLAssistant,
} from "./assistant";
import { LeCatalogueDeReferences } from "./catalogue";
import { LesIaDeSecours } from "./ia-de-secours";
import { LaLectureDesZones } from "./lecture-des-zones";
import { LaConsigneDuConseil, LeReglageDuConseil } from "./conseil-cite";
import { LEnvoiPourTous, LesEnvoisPropres } from "./envoi-a-l-etranger";
import { DesignerLEmetteur } from "./emetteur";
import { LaFacturationAutomatique } from "./facturation-automatique";
import {
  LesFacturesEmises,
  LesRelevesAEncaisser,
  LesSoldesCrediteurs,
  ReglerLesFactures,
} from "./factures";
import {
  ControlerLaFiscalite,
  LaFiscaliteEnVigueur,
  LeJournalDeLaFiscalite,
  PublierLaFiscalite,
} from "./fiscalite";
import { LesCapturesDesGuides } from "./captures-des-guides";
import { LesFonctionsDuProduit } from "./fonctions";
import { LesGabaritsDeCourriel } from "./gabarits";
import { LaGrille } from "./grille";
import { LIntegriteDeLApplication } from "./integrite-de-l-application";
import { LeJournalDAudit } from "./journal";
import { LeJournalDesPannes } from "./journal-des-pannes";
import { LesLicences } from "./licences";
import { LesOperateurs } from "./operateurs";
import { ReglerLePaiement, ReglerLesCgv } from "./paiement";
import { DonnerDesQuestions, NombresEtPrix, QuestionsDuMois } from "./questions";
import { LaPasseDeNuit, LeCompteDeService } from "./passe-de-nuit";
import { ReglerLePlafondIa } from "./plafond-des-modeles";
import { LesRappelsDAdresse } from "./rappels-d-adresse";
import { LeSupport } from "./support";
import { LesRequisitions } from "./requisitions";
import { LeSuiviDesLectures } from "./suivi-des-lectures";
import { LaDepenseDuMois, LesPlafondsPropres } from "./depense-des-modeles";
import {
  JugerUneReponse,
  LaQualiteDesReponses,
  LesControlesAutomatiques,
} from "./juger-les-reponses";
import { LaSecondePersonne } from "./seconde-personne";
import { LeTimbreADeclarer } from "./timbre-a-declarer";

/** Une section de réglage : son libellé de menu, son icône, ses cartes. */
interface Section {
  libelle: MessageKey;
  icone: LucideIcon;
  cartes: readonly ComponentType[];
}

/** Les sections de réglage, par leur segment d'adresse (`/tour/$section`). */
export const SECTIONS = {
  atraiter: { libelle: "tour.menu.atraiter", icone: Inbox, cartes: [LesChosesATraiter] },
  grille: { libelle: "tour.menu.grille", icone: LayoutGrid, cartes: [LaGrille, ReglerLAbonnement] },
  questions: {
    libelle: "tour.menu.questions",
    icone: MessagesSquare,
    cartes: [NombresEtPrix, DonnerDesQuestions, QuestionsDuMois],
  },
  paiement: {
    libelle: "tour.menu.paiement",
    icone: CreditCard,
    cartes: [ReglerLePaiement, ReglerLesCgv],
  },
  emetteur: { libelle: "tour.menu.emetteur", icone: FileSignature, cartes: [DesignerLEmetteur] },
  facturation: {
    libelle: "tour.menu.facturation",
    icone: Receipt,
    cartes: [LaFacturationAutomatique],
  },
  factures: {
    libelle: "tour.menu.factures",
    icone: FileText,
    cartes: [
      ReglerLesFactures,
      LaSecondePersonne,
      LesRelevesAEncaisser,
      LesFacturesEmises,
      LesSoldesCrediteurs,
      LeTimbreADeclarer,
    ],
  },
  fiscalite: {
    libelle: "tour.menu.fiscalite",
    icone: Percent,
    cartes: [
      LaFiscaliteEnVigueur,
      PublierLaFiscalite,
      ControlerLaFiscalite,
      LeJournalDeLaFiscalite,
    ],
  },
  fonctions: {
    libelle: "tour.menu.fonctions",
    icone: ToggleRight,
    cartes: [LesFonctionsDuProduit, LesCapturesDesGuides],
  },
  calendrier: {
    libelle: "tour.menu.calendrier",
    icone: CalendarDays,
    cartes: [LeCalendrierFiscal],
  },
  licences: { libelle: "tour.menu.licences", icone: BadgeCheck, cartes: [LesLicences] },
  acces: { libelle: "tour.menu.acces", icone: ShieldCheck, cartes: [LAccesTotal] },
  suivi: { libelle: "tour.menu.suivi", icone: ListChecks, cartes: [LeSuiviDesLectures] },
  pannes: { libelle: "tour.menu.pannes", icone: TriangleAlert, cartes: [LeJournalDesPannes] },
  nuit: { libelle: "tour.menu.nuit", icone: MoonStar, cartes: [LaPasseDeNuit] },
  modeles: {
    libelle: "tour.menu.modeles",
    icone: Gauge,
    cartes: [
      LaDepenseDuMois,
      LesIaDeSecours,
      LesPlafondsPropres,
      ReglerLePlafondIa,
      LaLectureDesZones,
    ],
  },
  envoi: {
    libelle: "tour.menu.envoi",
    icone: Globe,
    cartes: [LEnvoiPourTous, LesEnvoisPropres],
  },
  conseil: {
    libelle: "tour.menu.conseil",
    icone: Scale,
    cartes: [LaConsigneDuConseil, LeReglageDuConseil],
  },
  assistant: {
    libelle: "tour.menu.assistant",
    icone: MessagesSquare,
    cartes: [
      JugerUneReponse,
      LaQualiteDesReponses,
      LesControlesAutomatiques,
      LePlafondDeLAssistant,
      LaRelectureDeLAssistant,
      LaConsigneDeLAssistant,
      LeReglageDeLAssistant,
    ],
  },
  compte: { libelle: "tour.menu.compte", icone: KeyRound, cartes: [LeCompteDeService] },
  journal: { libelle: "tour.menu.journal", icone: ScrollText, cartes: [LeJournalDAudit] },
  integrite: {
    libelle: "tour.menu.integrite",
    icone: Smartphone,
    cartes: [LIntegriteDeLApplication],
  },
  gabarits: {
    libelle: "tour.menu.gabarits",
    icone: Mail,
    cartes: [LesGabaritsDeCourriel, LesRappelsDAdresse],
  },
  operateurs: { libelle: "tour.menu.operateurs", icone: UsersRound, cartes: [LesOperateurs] },
  support: { libelle: "tour.menu.support", icone: LifeBuoy, cartes: [LeSupport, LesRequisitions] },
  catalogue: {
    libelle: "tour.menu.catalogue",
    icone: BookMarked,
    cartes: [LeCatalogueDeReferences],
  },
} as const satisfies Record<CleDeSection, Section>;

/** Une entrée du menu : une adresse de la tour, son libellé, son icône. */
export interface EntreeDuMenu {
  cle: string;
  libelle: MessageKey;
  icone: LucideIcon;
  /** L'adresse, et le segment de section quand c'en est une. */
  to: "/tour/cabinets" | "/tour/pme" | "/tour/$section";
  section?: CleDeSection;
}

const deSection = (section: CleDeSection): EntreeDuMenu => ({
  cle: section,
  libelle: SECTIONS[section].libelle,
  icone: SECTIONS[section].icone,
  to: "/tour/$section",
  section,
});

/** Les quatre groupes du menu, dans l'ordre de lecture. */
export const MENU: ReadonlyArray<{ cle: string; libelle: MessageKey; entrees: EntreeDuMenu[] }> = [
  {
    cle: "clients",
    libelle: "tour.menu.clients",
    entrees: [
      { cle: "cabinets", libelle: "tour.menu.cabinets", icone: Building2, to: "/tour/cabinets" },
      { cle: "pme", libelle: "tour.menu.pme", icone: Store, to: "/tour/pme" },
    ],
  },
  {
    cle: "plateforme",
    libelle: "tour.menu.plateforme",
    entrees: (
      [
        "atraiter",
        "grille",
        "questions",
        "paiement",
        "emetteur",
        "facturation",
        "factures",
        "fiscalite",
        "fonctions",
        "calendrier",
        "licences",
        "acces",
      ] as const
    ).map(deSection),
  },
  {
    cle: "controle",
    libelle: "tour.menu.controle",
    entrees: (
      ["journal", "integrite", "gabarits", "operateurs", "support", "catalogue"] as const
    ).map(deSection),
  },
  {
    cle: "lecture",
    libelle: "tour.menu.lecture",
    entrees: (
      ["suivi", "pannes", "nuit", "modeles", "envoi", "conseil", "assistant", "compte"] as const
    ).map(deSection),
  },
];

/** L'entrée du menu qui porte cette adresse : la plus longue qui la préfixe. */
export function entreeActive(path: string): { groupe: MessageKey; entree: EntreeDuMenu } | null {
  for (const g of MENU) {
    for (const e of g.entrees) {
      const adresse = e.section ? `/tour/${e.section}` : e.to;
      if (path === adresse || path.startsWith(`${adresse}/`)) {
        return { groupe: g.libelle, entree: e };
      }
    }
  }
  return null;
}
