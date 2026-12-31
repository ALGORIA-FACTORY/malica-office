// @vitest-environment jsdom
/** Une offre donnée en entier est « Votre offre » : ni elle, ni celle du contrat ne s'arment. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ mesOffres: vi.fn(), maDescente: vi.fn(), monteeDevis: vi.fn() }));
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

afterEach(cleanup);

it("Premium donné à un Basic : « Votre offre » sur Premium, qui ne se paie pas", async () => {
  api.mesOffres.mockResolvedValue([offre("basic", true), offre("premium")]);
  api.maDescente.mockResolvedValue(null);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChangerDOffre />
    </QueryClientProvider>,
  );
  const premium = await screen.findByRole("button", { name: /^premium/ });
  const basic = screen.getByRole("button", { name: /^basic/ });
  expect(premium.textContent).toContain("pme.reglages.abo.kicker");
  expect(basic.textContent).not.toContain("pme.reglages.abo.kicker");
  for (const tuile of [premium, basic]) {
    fireEvent.click(tuile);
    expect(tuile.getAttribute("aria-pressed")).toBe("false");
  }
  expect(api.monteeDevis).not.toHaveBeenCalled();
});
