// @vitest-environment jsdom
/**
 * Une société archivée ne se voit plus proposer d'écrire sa fiche, ni l'arrivée (re-test F-21
 * du 4 décembre 2026).
 *
 * L'accueil, le rail et Réglages › Abonnement taisaient déjà leurs gestes d'écriture sur une
 * société archivée (F-18). `/pme/fiche` offrait encore « Photographier », « Importer » et
 * « Enregistrer ma situation » (que la base refusait au clic), et le parcours d'arrivée
 * (`/pme/bienvenue`, `/pme/suite`) restait offert. Même prédicat que partout : `pme.archivee`.
 * L'accueil qui présente l'arrivée : `hooks/__tests__/use-arrivee-vue.test.tsx`.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ archivee: false, redirige: [] as string[] }));
const etablirFiche = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options }),
  useNavigate: () => vi.fn(),
  useSearch: () => ({ etape: "forfait" }),
  Link: ({ children }: { children: ReactNode }) => children,
  Navigate: ({ to }: { to: string }) => {
    etat.redirige.push(to);
    return null;
  },
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
  LOCALES: ["fr", "en", "ar"],
  LOCALE_NAMES: { fr: "Français", en: "English", ar: "العربية" },
}));
vi.mock("@/hooks/use-revenir", () => ({ useRevenir: () => vi.fn() }));
vi.mock("@/hooks/use-mon-cabinet", () => ({ useMonCabinet: () => ({ data: null }) }));
vi.mock("@/hooks/use-invitation-de-ma-comptabilite", () => ({
  useInvitationDeMaComptabilite: () => ({ data: null }),
}));
vi.mock("@/hooks/use-arrivee-vue", async (original) => ({
  ...(await original<typeof import("@/hooks/use-arrivee-vue")>()),
  useArriveeVue: () => ({ chargee: true, vue: false, marquerVue: vi.fn() }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "t1",
    jurisdiction: "TN",
    orgName: "Société d'essai",
    matricule: null,
    adresse: null,
    forfait: { ligne: { titulaire: true } },
    archivee: etat.archivee,
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: {
      regimesDisponibles: async () => [
        { axe: "tva", code: "partiel", libelle: "Partiel", fondement: "", formes: [], lettres: [] },
      ],
      formesDisponibles: async () => [],
      ficheCourante: async () => null,
      etablirFiche,
      definirOrganisation: vi.fn(),
    },
    malica: { lireCarte: vi.fn() },
  }),
}));

import { Route as RouteFiche } from "../routes/_authenticated/pme.fiche";
import { Route as RouteBienvenue } from "../routes/_authenticated/pme.bienvenue";
import { Route as RouteSuite } from "../routes/_authenticated/pme.suite";

const ecran = (r: unknown) => (r as { options: { component: ComponentType } }).options.component;

function monter(Ecran: ComponentType) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Ecran />
    </QueryClientProvider>,
  );
}

const GESTES_DE_LA_FICHE = ["pme.capture.photo", "pme.doc.importer", "fiche.enregistrer"];

beforeEach(() => {
  etat.archivee = false;
  etat.redirige = [];
  etablirFiche.mockClear();
});
afterEach(cleanup);

describe("la fiche d'une société archivée (F-21)", () => {
  it("société vivante : photographier, importer et enregistrer sont offerts", async () => {
    monter(ecran(RouteFiche));
    for (const cle of GESTES_DE_LA_FICHE) expect(await screen.findByText(cle)).toBeTruthy();
  });

  it("société archivée : la fiche se lit, aucun geste d'écriture n'est offert", async () => {
    etat.archivee = true;
    monter(ecran(RouteFiche));
    expect((await screen.findAllByText("fiche.champ.imposition")).length).toBeGreaterThan(0);
    await waitFor(() => {
      for (const cle of GESTES_DE_LA_FICHE) expect(screen.queryByText(cle)).toBeNull();
    });
  });

  it("société archivée : ni la phrase « je lis votre carte », ni choix ni saisie", async () => {
    etat.archivee = true;
    monter(ecran(RouteFiche));
    expect((await screen.findAllByText("fiche.champ.imposition")).length).toBeGreaterThan(0);
    expect(screen.queryByText("fiche.voix")).toBeNull();
    // Les régimes, la forme et le mode se lisent : aucun bouton de choix.
    expect(screen.queryAllByRole("group")).toHaveLength(0);
    expect(screen.queryAllByRole("button", { pressed: true })).toHaveLength(0);
    for (const champ of screen.getAllByRole("textbox"))
      expect((champ as HTMLInputElement).readOnly).toBe(true);
    // La clôture se lit aussi : ni le jour ni le mois ne se choisissent.
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
  });

  it("société vivante : la phrase et les choix restent offerts", async () => {
    monter(ecran(RouteFiche));
    expect(await screen.findByText("fiche.voix")).toBeTruthy();
    expect(screen.getAllByRole("group").length).toBeGreaterThan(0);
  });
});

describe("la part de TVA déductible d'une fiche", () => {
  it.each(["1.250,5", "150"])(
    "« %s » arrête l'enregistrement, et le champ dit pourquoi",
    async (v) => {
      monter(ecran(RouteFiche));
      fireEvent.click(await screen.findByText("Partiel"));
      const part = screen.getByRole<HTMLInputElement>("textbox", { name: /fiche.champ.prorata/ });
      fireEvent.change(part, { target: { value: v } });
      await act(async () => void fireEvent.click(screen.getByText("fiche.enregistrer")));
      expect(etablirFiche).not.toHaveBeenCalled();
      expect(part.validationMessage).not.toBe("");
      fireEvent.change(part, { target: { value: "62,55" } });
      await act(async () => void fireEvent.click(screen.getByText("fiche.enregistrer")));
      expect(etablirFiche).toHaveBeenCalledWith(expect.objectContaining({ prorataTva: 62.55 }));
    },
  );
});

describe("l'arrivée d'une société archivée (F-21)", () => {
  it.each([
    ["/pme/bienvenue", RouteBienvenue],
    ["/pme/suite", RouteSuite],
  ])("%s ouvert par son adresse ramène à l'accueil", (_adresse, route) => {
    etat.archivee = true;
    monter(ecran(route));
    expect(etat.redirige).toEqual(["/pme"]);
    expect(screen.queryByText("pme.bienvenue.exact")).toBeNull();
    expect(screen.queryByText("pme.suite.forfait.voir")).toBeNull();
  });

  it.each([
    ["/pme/bienvenue", RouteBienvenue],
    ["/pme/suite", RouteSuite],
  ])("%s reste offert à une société vivante", (_adresse, route) => {
    monter(ecran(route));
    expect(etat.redirige).toEqual([]);
  });
});
