// @vitest-environment jsdom
/**
 * Répondre à la comptabilité ne part qu'une fois sur un double clic (re-test B-19 du
 * 4 décembre 2026) : « Accepter » la prise en charge, ou la réponse à une offre plus légère,
 * envoyaient deux appels ; le second, refusé (« plus en attente »), écrasait le message de succès.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  abonnementsPourMoi: vi.fn(),
  descentePourMoi: vi.fn(),
  repondreAbonnement: vi.fn(),
  repondreDescente: vi.fn(),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({ tenantId: "org-essai", currency: "TND", forfait: null }),
}));
vi.mock("@/hooks/use-decimales", () => ({ usePrix: () => (v: unknown) => String(v ?? "") }));
vi.mock("@/hooks/use-offres", () => ({
  useCatalogueDesOffres: () => ({ data: undefined }),
  libelleDOffre: (_c: unknown, code: string) => code,
  offreQuiPermetDeRecharger: () => undefined,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ facturation: api }),
}));

import { AbonnementDeLaComptabilite } from "../abonnement-pilote";

function monter() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AbonnementDeLaComptabilite tenantId="org-essai" />
    </QueryClientProvider>,
  );
}

/** Deux clics avant tout nouveau rendu, comme un double clic réel. */
function doubleClic(bouton: HTMLElement) {
  act(() => {
    bouton.click();
    bouton.click();
  });
}

describe("répondre à la comptabilité (B-19)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.abonnementsPourMoi.mockResolvedValue([]);
    api.descentePourMoi.mockResolvedValue(null);
  });
  afterEach(cleanup);

  it("un double clic sur « Accepter » la prise en charge n'envoie qu'une réponse", async () => {
    api.abonnementsPourMoi.mockResolvedValue([
      { acces_id: "a-1", cabinet_nom: "La comptabilité", offre_code: "solo", statut: "propose" },
    ]);
    api.repondreAbonnement.mockReturnValue(new Promise(() => {}));
    monter();
    doubleClic(await screen.findByText("pme.abo.cabinet.accepter"));
    await waitFor(() => expect(api.repondreAbonnement).toHaveBeenCalled());
    await act(async () => {});
    expect(api.repondreAbonnement).toHaveBeenCalledTimes(1);
  });

  it("un double clic sur la réponse à une offre plus légère n'envoie qu'une réponse", async () => {
    api.descentePourMoi.mockResolvedValue({
      descente_id: "d-1",
      offre_code: "solo",
      comptabilite: "La comptabilité",
      propose_le: "2026-12-04",
    });
    api.repondreDescente.mockReturnValue(new Promise(() => {}));
    monter();
    doubleClic(await screen.findByText("pme.descente.accepter"));
    await waitFor(() => expect(api.repondreDescente).toHaveBeenCalled());
    await act(async () => {});
    expect(api.repondreDescente).toHaveBeenCalledTimes(1);
  });

  it("après un refus, la personne peut répondre à nouveau", async () => {
    api.abonnementsPourMoi.mockResolvedValue([
      { acces_id: "a-2", cabinet_nom: "La comptabilité", offre_code: "solo", statut: "propose" },
    ]);
    api.repondreAbonnement.mockRejectedValueOnce(new Error("réseau")).mockResolvedValue({});
    monter();
    const accepter = await screen.findByText("pme.abo.cabinet.accepter");
    act(() => accepter.click());
    await screen.findByText(/common\.error/);
    act(() => accepter.click());
    await waitFor(() => expect(api.repondreAbonnement).toHaveBeenCalledTimes(2));
  });
});
