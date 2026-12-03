// @vitest-environment jsdom
/**
 * « Vos factures » se montre même vide (recette B-10 du 3 décembre 2026) : le bloc disparaissait
 * sans facture, et le client ne savait pas où ses factures apparaîtraient. La facture d'un
 * abonnement naît à son paiement (D7) : la ligne vide le dit.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ mesFactures: vi.fn(), monSolde: vi.fn() }));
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

import { MesFactures } from "../abonnement-pilote";

afterEach(cleanup);

describe("Vos factures", () => {
  it("sans facture, le bloc reste et dit quand la première arrivera", async () => {
    api.mesFactures.mockResolvedValue([]);
    api.monSolde.mockResolvedValue(null);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MesFactures />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("pme.reglages.factures.vide")).toBeTruthy();
    expect(screen.getByText("pme.reglages.factures.titre")).toBeTruthy();
  });
});
