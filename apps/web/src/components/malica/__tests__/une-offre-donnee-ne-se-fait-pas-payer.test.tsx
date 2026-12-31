// @vitest-environment jsdom
/** Une offre donnée en entier est « Votre offre » : elle se garde après le cadeau, sans rien payer aujourd'hui. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  mesOffres: vi.fn(),
  maDescente: vi.fn(),
  monteeDevis: vi.fn(),
  changerForfait: vi.fn(),
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-essai",
    currency: "TND",
    forfait: { ligne: { offre: "basic", offre_servie: "premium", titulaire: true } },
  }),
}));
vi.mock("@/hooks/use-decimales", () => ({ usePrix: () => (v: unknown) => String(v ?? "") }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => children,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ facturation: api }),
}));

import { ChangerDOffre } from "../abonnement-pilote";

const offre = (code: string, courant = false) => ({
  code,
  libelle: code,
  courant,
  empechement: courant ? "deja_courant" : null,
  prix_mensuel_ht: "9.000",
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ouvrir = (offreDuSite: string | null = null) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChangerDOffre offreDuSite={offreDuSite} />
    </QueryClientProvider>,
  );
const GARDER = "pme.reglages.offres.garder";

it("Premium donné à un Basic : « Votre offre », et « Continuer » qui ne fait rien payer", async () => {
  api.mesOffres.mockResolvedValue([offre("basic", true), offre("premium")]);
  api.maDescente.mockResolvedValue(null);
  api.monteeDevis.mockResolvedValue({
    offre: "premium",
    rien_a_regler: true,
    continue_le: "2027-12-26",
    prix_plein_ttc: 71.21,
  });
  api.changerForfait.mockImplementation(async () => {
    const descente = { offre: "premium", le: "2027-12-26" };
    api.maDescente.mockResolvedValue(descente);
    return { change: false, paiement: null, descente };
  });
  ouvrir();
  const premium = await screen.findByRole("button", { name: /^premium/ });
  const basic = screen.getByRole("button", { name: /^basic/ });
  expect(premium.textContent).toContain("pme.reglages.abo.kicker");
  expect(basic.textContent).not.toContain("pme.reglages.abo.kicker");
  fireEvent.click(basic);
  expect(basic.getAttribute("aria-pressed")).toBe("false");

  fireEvent.click(await screen.findByRole("button", { name: GARDER }));
  expect(premium.getAttribute("aria-pressed")).toBe("true");
  await screen.findByText("pme.reglages.offres.devis.suite");
  expect(api.changerForfait).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: GARDER }));
  await screen.findByText("pme.reglages.offres.suite");
  expect(api.changerForfait).toHaveBeenCalledWith("premium", "org-essai");
  expect(screen.queryByRole("button", { name: GARDER })).toBeNull();
  fireEvent.click(premium);
  expect(premium.getAttribute("aria-pressed")).toBe("false");
});

it.each([null, "premium"])(
  "un cadeau plus court que la période payée, offre du site %s : rien à payer",
  async (site) => {
    api.mesOffres.mockResolvedValue([offre("basic", true), offre("premium")]);
    api.maDescente.mockResolvedValue(null);
    api.monteeDevis.mockResolvedValue({
      offre: "premium",
      a_regler_ttc: 60.5,
      prix_plein_ttc: 71.21,
    });
    ouvrir(site);
    const premium = await screen.findByRole("button", { name: /^premium/ });
    await vi.waitFor(() => expect(api.monteeDevis).toHaveBeenCalled());
    expect(premium.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(premium);
    expect(premium.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("button", { name: GARDER })).toBeNull();
  },
);
