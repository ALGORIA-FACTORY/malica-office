// @vitest-environment jsdom
/**
 * La grille de la Tour nomme chaque recharge dans la langue de l'opérateur
 * (recette H, H-02) : « Recharge 10 lectures » venait tel quel de
 * `ref.recharges.libelle`, en français sur l'écran arabe.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const trousDeLaGrille = vi.hoisted(() => vi.fn(async (..._: unknown[]) => []));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (k: string, v?: Record<string, unknown>) => (v ? `${k} ${JSON.stringify(v)}` : k),
    locale: "ar",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    tour: {
      grilleEnVigueur: async () => ({
        offres: [],
        recharges: [
          { code: "recharge_5", libelle: "Recharge 10 lectures", prix_ht: 5, lectures: 10 },
        ],
      }),
      annoncesDePrix: async () => [],
      trousDeLaGrille,
    },
  }),
}));

import { LaGrille } from "../grille";

afterEach(cleanup);

describe("la grille nomme ses recharges (H-02)", () => {
  it("par une clé et le nombre de lectures, jamais par le libellé français de la base", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LaGrille />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('tour.grille.recharge {"count":10}')).toBeTruthy();
    expect(screen.queryByText("Recharge 10 lectures")).toBeNull();
  });
});

describe("un prix de la grille", () => {
  it("reste tel qu'il est tapé dans son champ, et part relu", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LaGrille />
      </QueryClientProvider>,
    );
    const prix = await screen.findByLabelText<HTMLInputElement>("tour.champ.prix_ht");
    fireEvent.change(prix, { target: { value: "1 250,5" } });
    expect(prix.value).toBe("1 250,5");
    fireEvent.click(screen.getByText("tour.grille.verifier"));
    await waitFor(() => expect(trousDeLaGrille).toHaveBeenCalled());
    expect(trousDeLaGrille.mock.lastCall![2]).toMatchObject([{ prix_ht: "1250.5", lectures: 10 }]);
  });
});

describe("la date proposée pour une grille", () => {
  const fuseau = process.env["TZ"];
  beforeAll(() => {
    process.env["TZ"] = "Africa/Tunis";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-30T23:30:00Z") });
  });
  afterAll(() => {
    vi.useRealTimers();
    if (fuseau === undefined) delete process.env["TZ"];
    else process.env["TZ"] = fuseau;
  });

  it("à minuit et demi à Tunis, est le lendemain de Tunis", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LaGrille />
      </QueryClientProvider>,
    );
    expect((await screen.findByLabelText(/tour\.grille\.date/)).getAttribute("value")).toBe(
      "2027-01-01",
    );
  });
});
