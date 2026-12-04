// @vitest-environment jsdom
/**
 * La résiliation se fait depuis Réglages › Abonnement (recette B-04 du 3 décembre 2026) : la base
 * l'offrait (`abonnement_resilier`, CGV art. 8), aucun écran ne l'appelait.
 *
 *   - le propriétaire principal voit « Résilier l'abonnement » ; un clic demande confirmation et
 *     dit les conséquences en une phrase ; rien ne part sans « Confirmer » ;
 *   - une résiliation programmée se dit avec sa date, et s'annule ;
 *   - un autre membre ne voit rien.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  titulaire: true,
  maResiliation: vi.fn(),
  resilierAbonnement: vi.fn(),
  annulerResiliation: vi.fn(),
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
    forfait: { ligne: { offre: "solo", statut: "active", titulaire: api.titulaire } },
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

import { Resilier } from "../abonnement-pilote";

function monter() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Resilier />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.titulaire = true;
});
afterEach(cleanup);

describe("la résiliation depuis l'abonnement", () => {
  it("se confirme, dit ses conséquences, puis se dit programmée avec sa date", async () => {
    api.maResiliation.mockResolvedValueOnce(null);
    api.maResiliation.mockResolvedValue({ effet_le: "2027-01-02" });
    api.resilierAbonnement.mockResolvedValue({
      resiliee: false,
      immediate: false,
      effet_le: "2027-01-02",
    });
    monter();
    fireEvent.click(await screen.findByText("pme.reglages.resilier"));
    expect(api.resilierAbonnement).not.toHaveBeenCalled();
    expect(screen.getByText("pme.reglages.resilier.q")).toBeTruthy();
    expect(screen.getByText("pme.reglages.resilier.consequence")).toBeTruthy();
    fireEvent.click(screen.getByText("pme.reglages.resilier.confirmer"));
    await waitFor(() => expect(api.resilierAbonnement).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/^pme\.reglages\.resilier\.programmee /)).toBeTruthy();
  });

  it("« Garder » referme sans rien envoyer", async () => {
    api.maResiliation.mockResolvedValue(null);
    monter();
    fireEvent.click(await screen.findByText("pme.reglages.resilier"));
    fireEvent.click(screen.getByText("pme.reglages.resilier.garder"));
    expect(screen.queryByText("pme.reglages.resilier.q")).toBeNull();
    expect(api.resilierAbonnement).not.toHaveBeenCalled();
  });

  it("une résiliation programmée se dit avec sa date, et s'annule", async () => {
    api.maResiliation.mockResolvedValueOnce({ effet_le: "2027-01-02" });
    api.maResiliation.mockResolvedValue(null);
    api.annulerResiliation.mockResolvedValue({ annulee: true, effet_le: "2027-01-02" });
    monter();
    expect(await screen.findByText(/^pme\.reglages\.resilier\.programmee /)).toBeTruthy();
    fireEvent.click(screen.getByText("pme.reglages.resilier.annuler"));
    await waitFor(() => expect(api.annulerResiliation).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("pme.reglages.resilier.annulee")).toBeTruthy();
  });

  it("un autre membre ne voit rien", async () => {
    api.titulaire = false;
    monter();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("pme.reglages.resilier")).toBeNull();
    expect(api.maResiliation).not.toHaveBeenCalled();
  });

  it("« Confirmer la résiliation » a le style du geste destructif, pas celui du succès", async () => {
    api.maResiliation.mockResolvedValue(null);
    monter();
    fireEvent.click(await screen.findByText("pme.reglages.resilier"));
    const confirmer = screen.getByText("pme.reglages.resilier.confirmer");
    expect(confirmer.className.split(" ")).toEqual(expect.arrayContaining(["btn-sec", "btn-sup"]));
    const garder = screen.getByText("pme.reglages.resilier.garder");
    expect(garder.className.split(" ")).not.toContain("btn-sec");
  });

  it("une résiliation déjà appliquée ne se dit pas « prévue » (B-17)", async () => {
    api.maResiliation.mockResolvedValue({ effet_le: "2026-12-03", appliquee: true });
    monter();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/^pme\.reglages\.resilier\.programmee/)).toBeNull();
  });
});
