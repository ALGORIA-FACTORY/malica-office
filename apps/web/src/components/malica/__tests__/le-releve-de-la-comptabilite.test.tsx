// @vitest-environment jsdom
/**
 * Le relevé de la comptabilité, chez elle (D8, D11 ; 25 novembre 2026) : ce qu'elle doit se
 * dit avant ses factures, avec son lien de paiement Malica, le compte où virer le montant
 * exact, et le jour où ses attributions ferment puis où ses clients sont suspendus.
 */
import type { RelevesDuCabinet } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  releves: null as unknown,
  role: "expert",
  factures: [] as unknown[],
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to, params }: { children: ReactNode; to: string; params?: object }) => (
    <a href={to} data-params={JSON.stringify(params ?? {})}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({ data: { role: api.role } }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    supervision: { listClients: async () => [] },
    facturation: {
      offresDuCabinet: async () => [],
      abonnementsDuCabinet: async () => [],
      facturesDuCabinet: async () => api.factures,
      relevesDuCabinet: async () => api.releves,
    },
  }),
}));

import { AbonnementsDuCabinet } from "../abonnements-du-cabinet";

const RELEVES: RelevesDuCabinet = {
  banque: {
    titulaire: "TITULAIRE D'ESSAI",
    banque: "BANQUE D'ESSAI",
    agence: null,
    rib: "00 000 0000000000000 00",
    iban: null,
    bic: null,
    devise: null,
  },
  releves: [
    {
      releve_id: "r-1",
      periode: "2026-10-01",
      etabli_le: "2026-11-01",
      abonnements: 1,
      montant_ht: "58.000",
      montant_tva: "11.020",
      timbre: "1.000",
      montant_ttc: "70.020",
      devise: "TND",
      facture_id: null,
      numero: null,
      paiement_id: "p-1",
      bloque_le: "2099-01-01",
      suspendu_le: "2099-01-17",
      lignes: [{ libelle: "Abonnement Team — Atelier d'essai", montant_ht: "58.000" }],
    },
  ],
};

function monter() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AbonnementsDuCabinet
        cabinet={{ id: "c-1", name: "Comptabilité d'essai", currency: "TND" }}
        facturesSeules
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  api.role = "expert";
});

describe("les factures de la comptabilité", () => {
  it("un avoir se lit avec la facture qu'il corrige, sans échéance ni paiement, et se télécharge", async () => {
    const facture = {
      id: "f-1",
      numero: "MO-TN-I11-2026-000002",
      periode: "2026-11-01",
      emise_le: "2026-12-01",
      echeance_le: "2026-12-16",
      montant_ht: "58.000",
      montant_tva: "11.020",
      timbre: "1.000",
      montant_ttc: "70.020",
      devise: "TND",
      organisations: 1,
      reste_du: "0.000",
      etat: "payee",
      origine_numero: null,
      avoirs: ["AV-1"],
    };
    api.releves = { ...RELEVES, releves: [] };
    api.factures = [
      {
        ...facture,
        id: "a-1",
        numero: "AV-1",
        montant_ttc: "-69.020",
        etat: null,
        origine_numero: facture.numero,
        avoirs: [],
      },
      facture,
    ];
    monter();
    const avoir = (await screen.findByText("AV-1")).closest("tr")!;
    expect(avoir.textContent).toContain("pme.reglages.factures.etat.avoir");
    expect(avoir.textContent).toContain(facture.numero);
    expect(avoir.textContent).toMatch(/69[,.]020/);
    expect(avoir.textContent).not.toMatch(/2026-12-16|déc/);
    expect(screen.getByText(/factures\.corrigee_par/).textContent).toContain("AV-1");
    expect(screen.getAllByText("pme.reglages.factures.pdf")).toHaveLength(2);
    expect(screen.queryByText("pme.reglages.paiement.payer")).toBeNull();
    api.factures = [];
  });
});

describe("le relevé de la comptabilité", () => {
  it("à régler : son montant, son lien de paiement Malica, le compte où virer, son échéance", async () => {
    api.releves = RELEVES;
    monter();
    const ligne = await screen.findByText(/^cab\.releve\.ligne /);
    expect(ligne.textContent).toContain("2026-10");
    const payer = screen.getByText("cab.releve.payer").closest("a")!;
    expect(payer.getAttribute("href")).toBe("/cabinet/payer/$paiementId");
    expect(payer.dataset["params"]).toContain("p-1");
    expect(document.querySelector("[data-virement]")!.textContent).toContain(
      "00 000 0000000000000 00",
    );
    expect(screen.getByText(/^cab\.releve\.avant /)).toBeTruthy();
    expect(screen.getByText("Abonnement Team — Atelier d'essai")).toBeTruthy();
  });

  it("impayé passé les délais : attributions fermées, puis clients suspendus, dits en alerte", async () => {
    api.releves = {
      ...RELEVES,
      releves: [{ ...RELEVES.releves[0]!, bloque_le: "2000-01-15", suspendu_le: "2099-01-01" }],
    };
    monter();
    expect((await screen.findByRole("alert")).textContent).toContain("cab.releve.bloque");
    cleanup();
    api.releves = {
      ...RELEVES,
      releves: [{ ...RELEVES.releves[0]!, bloque_le: "2000-01-15", suspendu_le: "2000-02-01" }],
    };
    monter();
    expect((await screen.findByRole("alert")).textContent).toContain("cab.releve.suspendu");
  });

  it("un collaborateur lit le relevé sans pouvoir le payer ; réglé, il ne s'affiche plus", async () => {
    api.role = "collaborateur";
    api.releves = RELEVES;
    monter();
    await screen.findByText(/^cab\.releve\.ligne /);
    expect(screen.queryByText("cab.releve.payer")).toBeNull();
    cleanup();
    api.releves = {
      ...RELEVES,
      releves: [{ ...RELEVES.releves[0]!, facture_id: "f-1", numero: "MO-1", paiement_id: null }],
    };
    monter();
    await screen.findByText("cab.abo.factures.vide");
    expect(screen.queryByText(/^cab\.releve\.ligne /)).toBeNull();
  });
});
