// @vitest-environment jsdom
/**
 * La page Demandes rassemble ce que les sociétés demandent : un mandat proposé, une
 * suppression demandée sur une pièce, et le filtre ne garde que la famille choisie.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k, locale: "fr" }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "compta", name: "Compta Test" } }),
}));
vi.mock("@/components/malica/DemandesDeMandat", () => ({
  DemandesDeMandat: () => <div data-testid="mandats" />,
}));
vi.mock("@/components/malica/journee-du-cabinet", () => ({
  DemandeSurLaPiece: ({ piece }: { piece: { tiers: string } }) => (
    <div data-testid="demande-piece">{piece.tiers}</div>
  ),
  ComplementsEnAttente: () => null,
}));
vi.mock("@/lib/portefeuille-actif", () => ({
  idsDesMandatsActifs: () => new Set(["pme-1"]),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    supervision: {
      listClients: async () => [{ tenantId: "pme-1" }],
      queue: async () => [
        {
          pieceId: "p1",
          tenantId: "pme-1",
          tiers: "STEG",
          demandeEnAttente: "suppression",
          doublonDe: null,
          statut: "envoyee",
        },
      ],
    },
    collab: {
      invitationsPourMoi: async () => [{ id: "i1", kind: "pme", role: "expert", cabinet: "SARL" }],
    },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.demandes";

afterEach(cleanup);

describe("Demandes des sociétés", () => {
  it("montre le mandat et la suppression, puis filtre par famille", async () => {
    const Component = Route.options.component!;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Component />
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId("mandats")).toBeTruthy();
    expect((await screen.findByTestId("demande-piece")).textContent).toBe("STEG");

    fireEvent.click(screen.getByRole("button", { name: /cab.demandes.filtre.suppressions/ }));
    expect(screen.queryByTestId("mandats")).toBeNull();
    expect(screen.getByTestId("demande-piece")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /cab.demandes.filtre.rappels/ }));
    expect(screen.getByText("cab.demandes.aucune")).toBeTruthy();
  });
});
