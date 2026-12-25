// @vitest-environment jsdom
/**
 * Le plafond des modèles atteint se dit dans la tour, sous son réglage : les organisations que la
 * base nomme. Personne au plafond : la carte ne dit rien de plus.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
const reglageIa = vi.fn();
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ tour: { reglageIa } }),
}));

import { ReglerLePlafondIa } from "../tour/plafond-des-modeles";

const montrer = async (atteints: string[]) => {
  reglageIa.mockResolvedValue({
    plafond_usd_par_org_mois: "10",
    motif: "Valeur livrée",
    decide_le: "2026-11-02T00:00:00.000Z",
    atteints,
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReglerLePlafondIa />
    </QueryClientProvider>,
  );
  await screen.findByText(/tour\.ia\.enVigueur/);
};

describe("le plafond des modèles atteint", () => {
  afterEach(cleanup);

  it("nomme les organisations qui l'ont atteint", async () => {
    await montrer(["Atlas", "Bêta"]);
    expect(screen.getByText('tour.ia.atteint {"noms":"Atlas et Bêta"}')).toBeTruthy();
  });

  it("ne dit rien quand aucune ne l'a atteint", async () => {
    await montrer([]);
    expect(screen.queryByText(/tour\.ia\.atteint/)).toBeNull();
  });
});
