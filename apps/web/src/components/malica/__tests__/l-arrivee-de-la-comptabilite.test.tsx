// @vitest-environment jsdom
/**
 * L'arrivée de la comptabilité (maquette du 13 décembre) : quatre étapes, l'identité vérifiée
 * d'abord, et l'arrivée marquée vue en entrant dans Aujourd'hui.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ navigate: vi.fn(), marquerVue: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options, useSearch: () => ({}) }),
  useNavigate: () => api.navigate,
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k, locale: "fr" }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({
    org: {
      id: "compta",
      name: "Compta Test",
      legalId: "1234567A/A/M/000",
      jurisdiction: "TN",
      currency: "TND",
    },
  }),
}));
vi.mock("@/components/malica/inviter-l-equipe", () => ({
  InviterLEquipe: () => <div data-testid="inviter" />,
}));
vi.mock("@/hooks/use-arrivee-vue", () => ({
  useArriveeVue: () => ({ chargee: true, vue: false, marquerVue: api.marquerVue }),
}));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({ data: { role: "expert", droits: [] } }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: { monProfil: async () => ({ prenom: "Leïla", nom: "Test", display_name: null }) },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.arrivee";

afterEach(cleanup);

describe("L'arrivée de la comptabilité", () => {
  it("vérifie l'identité, propose l'équipe, puis marque l'arrivée vue en entrant", async () => {
    const Component = Route.options.component!;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Component />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("heading", { name: "Compta Test" })).toBeTruthy();
    expect(screen.getByText("1234567A/A/M/000")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "cab.arrivee.juste" }));
    fireEvent.click(screen.getByRole("button", { name: /cab.arrivee.enEquipe/ }));
    expect(screen.getByTestId("inviter")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    fireEvent.click(screen.getByRole("button", { name: "arrivee.plusTard" }));
    fireEvent.click(screen.getByRole("button", { name: "cab.arrivee.ouvrir" }));
    expect(api.marquerVue).toHaveBeenCalledOnce();
    expect(api.navigate).toHaveBeenCalledWith({ to: "/cabinet" });
  });
});
