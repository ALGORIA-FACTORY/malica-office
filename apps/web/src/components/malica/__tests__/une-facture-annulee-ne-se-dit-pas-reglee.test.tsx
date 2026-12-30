// @vitest-environment jsdom
/** Le lien « Payer la facture » d'un courriel : payée, annulée ou en panne, l'écran dit laquelle. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useParams: () => ({ factureId: "f-1" }) }),
  useNavigate: () => vi.fn(),
  Link: (p: { children?: ReactNode; to: string }) => <a href={p.to}>{p.children}</a>,
}));

const payerFacture = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ facturation: { payerFacture } }),
}));

import { MESSAGES } from "@malica/socle/messages";

import { I18nProvider } from "@/i18n";
import { ErreurApi } from "@/lib/transport/erreurs";

import { ReglerLaFactureDuCabinet } from "../payer-en-ligne";

const rendre = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <ReglerLaFactureDuCabinet />
      </I18nProvider>
    </QueryClientProvider>,
  );

afterEach(cleanup);

describe("payer une facture qui ne se paie plus", () => {
  it.each([
    ["refus.paiement.facture_annulee", "refus.paiement.facture_annulee"],
    ["refus.paiement.facture_rien_a_regler", "cab.regler.dejaReglee"],
  ] as const)("%s", async (refus, phrase) => {
    payerFacture.mockRejectedValueOnce(new ErreurApi(refus, 422));
    rendre();
    expect((await screen.findByRole("status")).textContent).toBe(MESSAGES.fr[phrase]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("link", { name: MESSAGES.fr["cab.regler.voir"] })).toBeTruthy();
  });
});
