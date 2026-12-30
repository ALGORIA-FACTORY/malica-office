// @vitest-environment jsdom
/**
 * Le solde créditeur du titulaire se dit dans sa liste de factures (décision du CEO du 25 novembre
 * 2026) : de l'argent reçu en trop, gardé pour la période suivante ou rendu sur demande. Sans
 * solde, la ligne n'existe pas.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ solde: null as unknown }));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => children,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({ tenantId: "t-1", forfait: { ligne: { offre: "solo", titulaire: true } } }),
}));
vi.mock("@/hooks/use-telecharger-la-facture", () => ({
  useTelechargerLaFacture: () => ({
    telecharger: { isPending: false, mutate: vi.fn() },
    erreur: null,
  }),
  // La miniature de chaque facture : un dessin qui ne finit pas, la feuille esquissée reste.
  useRendreLaFacture: () => () => new Promise(() => {}),
  erreurDuPdf: () => "erreur",
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      mesFactures: async () => [
        {
          facture_id: "f-1",
          numero: "MO-1",
          periode: "2026-11-01",
          etat: "payee",
          reste_du: "0",
          montant_ttc: "11.710",
          devise: "TND",
          avoirs: [],
        },
      ],
      monSolde: async () => api.solde,
      payerFacture: vi.fn(),
    },
  }),
}));

import { MesFactures } from "../abonnement-pilote";

function monter() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MesFactures />
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe("le solde créditeur dans la liste des factures", () => {
  it("un solde se dit, avec son montant et sa devise", async () => {
    api.solde = {
      solde: "11.710",
      devise: "TND",
      depuis: "2026-11-29T10:00:00Z",
      avoirs: ["AV-1"],
    };
    monter();
    const ligne = await screen.findByText(/^pme\.reglages\.factures\.solde /);
    expect(ligne.textContent).toContain("TND");
    expect(ligne.textContent).toContain("11");
    expect(ligne.textContent).toContain("AV-1");
  });

  it("sans solde, aucune ligne n'est dite", async () => {
    api.solde = null;
    monter();
    expect(await screen.findByText("MO-1")).toBeTruthy();
    expect(screen.queryByText(/^pme\.reglages\.factures\.solde /)).toBeNull();
  });
});
