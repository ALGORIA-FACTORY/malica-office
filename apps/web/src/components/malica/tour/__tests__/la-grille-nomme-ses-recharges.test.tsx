// @vitest-environment jsdom
/**
 * La grille de la Tour nomme chaque recharge dans la langue de l'opérateur
 * (recette H, H-02) : « Recharge 10 lectures » venait tel quel de
 * `ref.recharges.libelle`, en français sur l'écran arabe.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
