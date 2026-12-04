// @vitest-environment jsdom
/**
 * La garde d'abonnement de la PME (D7, D12) : ce qui est dû se dit avec son bouton de
 * paiement, et le solde créditeur déjà déduit se dit aussi (comme le « solde appliqué »
 * d'Anthropic, 25 novembre 2026).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MonEcheance } from "@malica/socle/ports/repositories";

const api = vi.hoisted(() => ({
  echeance: null as unknown,
  essai: null as unknown,
  navigate: vi.fn(),
  changerForfait: vi.fn(),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => api.navigate,
  useRouterState: () => "/pme",
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({ tenantId: "t-1", forfait: { ligne: { offre: "solo" } } }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      monEssai: async () => api.essai,
      monEcheance: async () => api.echeance,
      changerForfait: api.changerForfait,
      mesPaiements: async () => [],
    },
  }),
}));

import GardeDAbonnement from "../garde-d-abonnement";

const DU: MonEcheance = {
  etat: "a_payer",
  due_depuis: "2026-11-25",
  dernier_jour: "2026-12-08",
  jours_restants: 13,
  paiement_id: "p-1",
  montant_ttc: "22.610",
  credit_deduit: "0",
  devise: "TND",
  titulaire: true,
  premiere: false,
};

function monter(client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <GardeDAbonnement>
        <p>contenu</p>
      </GardeDAbonnement>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  api.echeance = null;
  api.essai = null;
});

describe("la garde d'abonnement", () => {
  it("ce qui est dû se dit, avec son bouton de paiement, et la page reste lisible", async () => {
    api.echeance = DU;
    monter();
    expect(await screen.findByText(/^pme\.abonnement\.aPayer /)).toBeTruthy();
    expect(screen.getByText("pme.abonnement.payer")).toBeTruthy();
    expect(screen.getByText("contenu")).toBeTruthy();
  });

  it("un solde déjà déduit se dit, avec ce qui reste à payer", async () => {
    api.echeance = { ...DU, credit_deduit: "6.950" };
    monter();
    const ligne = await screen.findByText(/^pme\.abonnement\.aPayer\.credit /);
    expect(ligne.textContent).toContain("6,950\u00A0TND");
    expect(ligne.textContent).toContain("22,610\u00A0TND");
  });

  it("un premier paiement ne se dit jamais « à renouveler » (ONB-01, UX-06, REV-25)", async () => {
    api.echeance = { ...DU, premiere: true };
    monter();
    expect(await screen.findByText(/^pme\.abonnement\.aPayer\.premiere /)).toBeTruthy();
    expect(screen.queryByText(/^pme\.abonnement\.aPayer /)).toBeNull();
  });

  it("un premier paiement avec un solde déjà déduit se dit, lui aussi, sans « renouveler »", async () => {
    api.echeance = { ...DU, premiere: true, credit_deduit: "6.950" };
    monter();
    const ligne = await screen.findByText(/^pme\.abonnement\.aPayer\.premiere\.credit /);
    expect(ligne.textContent).toContain("6,950\u00A0TND");
    expect(ligne.textContent).toContain("22,610\u00A0TND");
  });

  it("un renouvellement garde son mot", async () => {
    api.echeance = { ...DU, premiere: false };
    monter();
    expect(await screen.findByText(/^pme\.abonnement\.aPayer /)).toBeTruthy();
  });

  it("« Passer à l'abonnement » relit ce qui est à régler avant d'ouvrir la page de paiement (B-01)", async () => {
    api.essai = {
      etat: "en_cours",
      debut: "2026-12-03",
      dernier_jour: "2026-12-16",
      jours: 14,
      jours_restants: 14,
      titulaire: true,
    };
    api.changerForfait.mockResolvedValue({ paiement: { paiement_id: "p-neuf" } });
    const client = new QueryClient();
    client.setQueryData(["mes-paiements"], []);
    let perimeeALArrivee: boolean | undefined;
    api.navigate.mockImplementation(() => {
      perimeeALArrivee = client.getQueryState(["mes-paiements"])?.isInvalidated;
    });
    monter(client);
    fireEvent.click(await screen.findByText("pme.essai.passer"));
    await waitFor(() => expect(api.navigate).toHaveBeenCalled());
    expect(perimeeALArrivee).toBe(true);
  });
});
