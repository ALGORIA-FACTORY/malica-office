// @vitest-environment jsdom
/**
 * La fin de l'année payée, dans Réglages › Abonnement : dès le préavis, le client lit ce qui suit et à
 * quel prix, choisit de repartir pour un an, et peut revenir sur son choix. Rien ne se débite ici.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  monAnnuel: vi.fn(),
  monTermeAnnuel: vi.fn(),
  repartirPourUnAn: vi.fn(),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-essai",
    currency: "TND",
    forfait: { ligne: { offre: "solo", statut: "active", titulaire: true } },
  }),
}));
vi.mock("@/hooks/use-decimales", () => ({ usePrix: () => (v: unknown) => String(v ?? "") }));
vi.mock("@/hooks/use-offres", () => ({
  useCatalogueDesOffres: () => ({ data: undefined }),
  libelleDOffre: (_c: unknown, code: string) => code,
  offreQuiPermetDeRecharger: () => undefined,
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ facturation: api }),
}));

import { PayerALAnnee } from "../abonnement-pilote";

const TERME = {
  fin: "2027-01-31",
  offre: "solo",
  choisi: false,
  ouvert: true,
  annoncer: true,
  mensuel: "36.700",
  annuel: "358.000",
  devise: "TND",
};

async function monter() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PayerALAnnee />
    </QueryClientProvider>,
  );
  await screen.findByText("pme.reglages.annuel.enCours");
}

beforeEach(() => {
  vi.resetAllMocks();
  api.monAnnuel.mockResolvedValue({
    en_cours: {
      du: "2026-02-01",
      au: "2027-01-31",
      offre: "solo",
      montant_ht: "300.000",
      mois_offerts: 2,
      ttc: null,
    },
  });
});
afterEach(cleanup);

describe("la fin de l'année payée", () => {
  it("se dit avec les deux prix, et un choix se prend puis se reprend", async () => {
    api.monTermeAnnuel.mockResolvedValueOnce(TERME);
    api.monTermeAnnuel.mockResolvedValueOnce({ ...TERME, choisi: true });
    api.monTermeAnnuel.mockResolvedValue(TERME);
    api.repartirPourUnAn.mockResolvedValue({});
    await monter();
    const phrase = await screen.findByText(/^pme\.reglages\.annuel\.terme\.choix /);
    expect(phrase.textContent).toContain("36.700");
    expect(phrase.textContent).toContain("358.000");
    fireEvent.click(screen.getByText("pme.reglages.annuel.terme.repartir"));
    expect(await screen.findByText(/^pme\.reglages\.annuel\.terme\.choisi /)).toBeTruthy();
    expect(api.repartirPourUnAn).toHaveBeenLastCalledWith(true, "org-essai");
    fireEvent.click(screen.getByText("pme.reglages.annuel.terme.revenir"));
    await waitFor(() => expect(api.repartirPourUnAn).toHaveBeenLastCalledWith(false, "org-essai"));
    expect(await screen.findByText(/^pme\.reglages\.annuel\.terme\.choix /)).toBeTruthy();
  });

  it("sans offre annuelle, le mois suit, et rien n'est à choisir", async () => {
    api.monTermeAnnuel.mockResolvedValue({ ...TERME, ouvert: false });
    await monter();
    expect(await screen.findByText(/^pme\.reglages\.annuel\.terme\.mois /)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("avant le préavis, rien ne s'annonce", async () => {
    api.monTermeAnnuel.mockResolvedValue({ ...TERME, annoncer: false });
    await monter();
    await waitFor(() => expect(api.monTermeAnnuel).toHaveBeenCalled());
    expect(screen.queryByText("pme.reglages.annuel.terme.titre")).toBeNull();
  });

  it("un refus se lit à côté du bouton", async () => {
    api.monTermeAnnuel.mockResolvedValue(TERME);
    api.repartirPourUnAn.mockRejectedValue(new Error("refus.annuel.rien_a_repartir"));
    await monter();
    fireEvent.click(await screen.findByText("pme.reglages.annuel.terme.repartir"));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
