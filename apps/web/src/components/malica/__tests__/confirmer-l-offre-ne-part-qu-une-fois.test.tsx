// @vitest-environment jsdom
/**
 * « Confirmer : passer à Solo » ne part qu'une fois sur un double clic (recette B-02 du
 * 3 décembre 2026) : deux clics avant que l'écran ne se redessine faisaient deux demandes.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  changerForfait: vi.fn(),
  mesOffres: vi.fn(),
  maDescente: vi.fn(),
  monteeDevis: vi.fn(),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-essai",
    currency: "TND",
    forfait: { ligne: { offre: "basic", titulaire: true } },
  }),
}));
vi.mock("@/hooks/use-decimales", () => ({ usePrix: () => (v: unknown) => String(v ?? "") }));
vi.mock("@/hooks/use-offres", () => ({
  useCatalogueDesOffres: () => ({ data: undefined }),
  libelleDOffre: (_c: unknown, code: string) => code,
  offreQuiPermetDeRecharger: () => undefined,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => children,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ facturation: api }),
}));

import { ChangerDOffre } from "../abonnement-pilote";

const SOLO = {
  code: "solo",
  libelle: "Solo",
  rang: 2,
  courant: false,
  empechement: null,
  prix_mensuel_ht: "19.000",
  prix_ttc: "23.610",
  lectures_par_organisation: 100,
  sieges_inclus: 0,
  organisations_incluses: 1,
};

afterEach(cleanup);

describe("confirmer une offre", () => {
  it("un double clic sur « Confirmer » n'envoie qu'une demande", async () => {
    api.mesOffres.mockResolvedValue([SOLO]);
    api.maDescente.mockResolvedValue(null);
    api.monteeDevis.mockResolvedValue({ rien_a_regler: false, a_regler_ttc: null });
    api.changerForfait.mockReturnValue(new Promise(() => {}));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChangerDOffre />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "pme.reglages.offres.passer" }));
    const confirmer = await screen.findByText("pme.reglages.offres.confirmer");
    // Deux clics avant tout nouveau rendu, comme un double clic réel.
    act(() => {
      confirmer.click();
      confirmer.click();
    });
    await waitFor(() => expect(api.changerForfait).toHaveBeenCalled());
    await act(async () => {});
    expect(api.changerForfait).toHaveBeenCalledTimes(1);
  });
});
