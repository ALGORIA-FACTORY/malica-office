// @vitest-environment jsdom
/**
 * Ce que devient l'abonnement se dit AVANT le geste (recette D du 3 décembre 2026, D-04).
 *
 * Accepter le mandat d'une autre comptabilité (« Accepter et quitter ») ou révoquer la sienne met
 * fin à l'abonnement qu'elle payait : la société le garde, à sa charge (décision du 20 octobre
 * 2026, `mandat_revoquer`). La PME ne l'apprenait qu'après, par la notification `acces.repris`.
 * Une phrase le dit au moment du geste : qui paiera, quelle offre. Aucune règle nouvelle : l'offre
 * est celle de la licence (`mon_forfait`), le payeur celui que la base rend (`acces_pour_moi`).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const monde = vi.hoisted(() => ({
  acces: [] as Array<{ statut: string; cabinet_nom: string; offre_code: string }>,
  forfait: { offre: "solo" } as { offre: string | null } | null,
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      abonnementsPourMoi: async () => monde.acces,
      monForfait: async () => monde.forfait,
      catalogueDesOffres: async () => [{ code: "solo", libelle: "Solo", rang: 1 }],
    },
  }),
}));

import { LAbonnementApresLeMandat } from "@/components/malica/l-abonnement-apres-le-mandat";

function rendre() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LAbonnementApresLeMandat tenantId="pme-1" />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  monde.acces = [];
  monde.forfait = { offre: "solo" };
});

describe("ce que devient l'abonnement se dit avant le geste", () => {
  it("la comptabilité paie : la phrase dit qu'elle cesse et que la société garde son offre, à sa charge", async () => {
    monde.acces = [{ statut: "actif", cabinet_nom: "Alpha", offre_code: "solo" }];
    rendre();
    expect(
      await screen.findByText(
        `pme.mandat.abonnementApres ${JSON.stringify({ cabinet: "Alpha", offre: "Solo" })}`,
      ),
    ).toBeTruthy();
  });

  it("une offre seulement proposée par la comptabilité : rien ne change, rien n'est dit", async () => {
    monde.acces = [{ statut: "propose", cabinet_nom: "Alpha", offre_code: "solo" }];
    const { container } = rendre();
    await new Promise((r) => setTimeout(r, 30));
    expect(container.textContent).toBe("");
  });
});
