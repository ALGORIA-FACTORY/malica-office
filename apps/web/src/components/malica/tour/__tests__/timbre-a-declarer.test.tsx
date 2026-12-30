// @vitest-environment jsdom
/**
 * Tour › Factures : le droit de timbre à déclarer se lit mois par mois, factures et avoirs ensemble, et
 * les avoirs émis sans timbre se nomment. Données d'essai manifestement fictives.
 */
import type { TimbreDUnMois } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/hooks/use-nom-de-la-piece", () => ({ useNomDeLaPeriode: () => (p: string) => p }));

const tour = vi.hoisted(() => ({ timbreADeclarer: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { LeTimbreADeclarer } from "../timbre-a-declarer";

const MOIS: TimbreDUnMois = {
  mois: "2026-12-01",
  devise: "TND",
  factures: 14,
  timbre_des_factures: "14.000",
  avoirs: 2,
  timbre_des_avoirs: "2.000",
  a_regulariser: ["AV-1", "AV-2", "AV-3"],
  timbre_a_regulariser: "3.000",
  total: "19.000",
};

function monter(mois: TimbreDUnMois[]) {
  tour.timbreADeclarer.mockResolvedValue(mois);
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LeTimbreADeclarer />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Tour › Timbre à déclarer", () => {
  it("dit le mois, le compte des factures et des avoirs, et le total", async () => {
    monter([MOIS]);
    const ligne = (await screen.findByText("2026-12")).closest("li");
    expect(ligne?.textContent).toMatch(/tour\.timbre\.factures \{"count":14,.*14,000/);
    expect(ligne?.textContent).toMatch(/tour\.timbre\.avoirs \{"count":2,.*2,000/);
    expect(ligne?.textContent).toMatch(/19,000\u00A0TND$/);
  });

  it("nomme les avoirs émis sans timbre, à régulariser avec le mois", async () => {
    monter([MOIS]);
    expect(await screen.findByText(/^tour\.timbre\.a_regulariser \{"count":3,/)).toBeTruthy();
    expect(screen.getByText("AV-1, AV-2, AV-3")).toBeTruthy();
  });

  it("un mois sans avoir n'en parle pas", async () => {
    monter([
      { ...MOIS, avoirs: 0, timbre_des_avoirs: "0.000", a_regulariser: [], total: "14.000" },
    ]);
    const ligne = (await screen.findByText("2026-12")).closest("li");
    expect(ligne?.textContent).not.toMatch(/avoirs|a_regulariser|·/);
  });

  it("aucune facture émise : il le dit ; une lecture qui échoue ne passe pas pour un mois vide", async () => {
    monter([]);
    expect(await screen.findByText("tour.timbre.aucun")).toBeTruthy();
    cleanup();
    tour.timbreADeclarer.mockRejectedValue(new Error("refus"));
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <LeTimbreADeclarer />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("tour.timbre.aucun")).toBeNull();
  });
});
