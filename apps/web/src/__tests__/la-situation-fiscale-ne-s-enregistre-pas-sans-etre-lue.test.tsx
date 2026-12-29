// @vitest-environment jsdom
/**
 * La situation fiscale, côté société : tant que la fiche en place n'a pas pu être lue, l'écran le
 * dit, propose de réessayer et n'enregistre rien ; relue, un seul champ changé garde les autres.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  ficheCourante: vi.fn(),
  etablirFiche: vi.fn(async (_fiche: Record<string, unknown>) => ({ id: "f2" })),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));
vi.mock("@/hooks/use-revenir", () => ({ useRevenir: () => vi.fn() }));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "t1",
    jurisdiction: "TN",
    orgName: "Société d'essai",
    matricule: null,
    archivee: false,
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: {
      regimesDisponibles: async () => [],
      formesDisponibles: async () => [],
      ficheCourante: api.ficheCourante,
      etablirFiche: api.etablirFiche,
    },
    malica: { lireCarte: vi.fn() },
  }),
}));

import { Route } from "../routes/_authenticated/pme.fiche";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

const FICHE = {
  regimeImposition: "reel",
  regimeTva: "partiel",
  prorataTva: "60.00",
  clotureExercice: "06-30",
  formeJuridique: "morale",
  modeDepot: "papier",
  secteur: "Commerce",
  debutActivite: "2019-03-01",
  validFrom: "2026-01-01",
};

const monter = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
/** La personne change le secteur, s'il s'offre à la saisie, et enregistre. */
const changerLeSecteur = () => {
  const secteur = screen.queryByLabelText<HTMLInputElement>("fiche.champ.secteur");
  if (secteur) fireEvent.change(secteur, { target: { value: "Services" } });
  const bouton = screen.queryByRole("button", { name: "fiche.enregistrer" });
  if (bouton) fireEvent.click(bouton);
};
const unTour = () => new Promise((fin) => setTimeout(fin, 20));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("la situation fiscale d'une société", () => {
  it("lue, un seul champ changé garde le régime, la clôture et le prorata", async () => {
    api.ficheCourante.mockResolvedValue(FICHE);
    monter();
    await screen.findByDisplayValue("Commerce");
    changerLeSecteur();
    await waitFor(() => expect(api.etablirFiche).toHaveBeenCalled());
    expect(api.etablirFiche.mock.calls[0]![0]).toMatchObject({
      secteur: "Services",
      regimeImposition: "reel",
      regimeTva: "partiel",
      clotureExercice: "06-30",
      prorataTva: 60,
    });
  });

  it("sa lecture échoue : rien ne s'enregistre par-dessus", async () => {
    api.ficheCourante.mockRejectedValue(new Error("panne"));
    monter();
    expect(await screen.findByRole("alert")).toBeTruthy();
    changerLeSecteur();
    await unTour();
    expect(api.etablirFiche.mock.calls).toEqual([]);
  });

  it("sa lecture n'est pas finie : rien ne s'enregistre par-dessus", async () => {
    api.ficheCourante.mockReturnValue(new Promise(() => undefined));
    monter();
    await waitFor(() => expect(api.ficheCourante).toHaveBeenCalled());
    changerLeSecteur();
    await unTour();
    expect(api.etablirFiche.mock.calls).toEqual([]);
  });

  it("sa lecture échoue : l'écran propose de réessayer, et relit la fiche", async () => {
    api.ficheCourante.mockRejectedValueOnce(new Error("panne")).mockResolvedValue(FICHE);
    monter();
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /reessayer|retry/ }));
    expect(await screen.findByDisplayValue("Commerce")).toBeTruthy();
  });
});
