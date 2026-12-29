// @vitest-environment jsdom
/**
 * La page de paiement s'ouvre sur le paiement que la base désigne aujourd'hui : le même, elle s'ouvre ;
 * un autre, l'adresse le suit et l'ancien ne se montre pas ; un refus, la page le dit avec ses mots.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  paiementAJour: vi.fn(),
  navigate: vi.fn(),
  relire: vi.fn(async () => undefined),
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => api.navigate,
  getRouteApi: () => ({ useParams: () => ({ paiementId: "p-1" }) }),
}));
vi.mock("@/hooks/use-relire-l-abonnement", () => ({ useRelireLAbonnement: () => api.relire }));
vi.mock("@/components/malica/payer-en-ligne", () => ({
  PayerEnLigneSociete: () => <p>page de paiement</p>,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ facturation: { paiementAJour: api.paiementAJour } }),
}));

import { PayerAuPrixDuJour } from "../payer-au-prix-du-jour";

const monter = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PayerAuPrixDuJour />
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("la page de paiement au prix du jour", () => {
  it("le même paiement : la page s'ouvre, l'adresse ne bouge pas", async () => {
    api.paiementAJour.mockResolvedValue({ paiement_id: "p-1" });
    monter();
    expect(await screen.findByText("page de paiement")).toBeTruthy();
    expect(api.navigate).not.toHaveBeenCalled();
  });

  it("un autre paiement : l'adresse le suit, l'ancien ne se montre pas", async () => {
    api.paiementAJour.mockResolvedValue({ paiement_id: "p-2" });
    monter();
    await waitFor(() =>
      expect(api.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ params: { paiementId: "p-2" }, replace: true }),
      ),
    );
    expect(api.relire).toHaveBeenCalled();
    expect(screen.queryByText("page de paiement")).toBeNull();
  });

  it("un refus laisse la page dire pourquoi", async () => {
    api.paiementAJour.mockRejectedValue(new Error("refus.paiement.introuvable"));
    monter();
    expect(await screen.findByText("page de paiement")).toBeTruthy();
    expect(api.navigate).not.toHaveBeenCalled();
  });
});
