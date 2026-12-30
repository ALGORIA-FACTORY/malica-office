// @vitest-environment jsdom
/**
 * Payer, côté comptabilité : le lien d'un relevé déjà réglé mène à celui qui reste dû, avec son montant,
 * et une vérification qui échoue se dit et se redemande.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useParams: () => ({ paiementId: "r-1" }) }),
  useNavigate: () => vi.fn(),
  Link: (p: { children?: ReactNode; to: string; params?: { paiementId: string } }) => (
    <a href={p.params ? p.to.replace("$paiementId", p.params.paiementId) : p.to}>{p.children}</a>
  ),
}));

const api = vi.hoisted(() => ({
  paiements: [] as Array<Record<string, unknown>>,
  verifier: vi.fn(async (): Promise<unknown> => ({ etat: "paye", objet: "releve", impute: true })),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      mesPaiements: async () => api.paiements,
      moyensDePaiementEnLigne: async () => ({
        prestataire: { code: "flouci", libelle: "Flouci", logo: null },
        virement: null,
        moyens: [],
        cgv: { id: "cgv-1", version: "2026-12-01", url: "https://exemple.tn/cgv" },
      }),
      payeurDuPaiement: async () => ({
        tenant_id: "cab-1",
        nom: "Comptabilité d'essai",
        matricule: "1234567A/M/000",
        adresse: "1 rue de l'Essai\n1000 Tunis",
        juridiction: "TN",
        complet: true,
      }),
      verifierPaiement: api.verifier,
    },
  }),
}));

import { PayerEnLigneCabinet } from "../payer-en-ligne";

const releve = (id: string, etat: string, periode: string, ttc: string, payeur = "cab-1") => ({
  paiement_id: id,
  objet: "releve",
  libelle: `Relevé ${periode}`,
  montant_ht: "0.000",
  montant_tva: "0.000",
  timbre: "1.000",
  montant_ttc: ttc,
  devise: "TND",
  etat,
  prestataire: null,
  reference: null,
  lien: null,
  impute: false,
  cree_le: periode,
  payeur_tenant_id: payeur,
  par_virement: true,
  detail: null,
});

const rendre = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PayerEnLigneCabinet />
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/cabinet/payer/r-1");
});

describe("la page de paiement de la comptabilité", () => {
  it("le relevé du lien est réglé, un autre reste dû : la page dit lequel, combien, et y mène", async () => {
    api.paiements = [
      releve("r-1", "remplace", "2026-10-01", "100.000"),
      releve("r-3", "a_payer", "2026-12-01", "300.000"),
      releve("r-2", "a_payer", "2026-11-01", "200.000"),
      releve("x-9", "a_payer", "2026-09-01", "900.000", "un-autre-payeur"),
    ];
    const { container } = rendre();
    await screen.findByText("pme.payer.rienARegler");
    const bloc = container.querySelector("[data-encore-du]")!;
    expect(bloc.textContent).toContain("200,000");
    expect(bloc.querySelector("a")!.getAttribute("href")).toBe("/cabinet/payer/r-2");
    expect(container.textContent).not.toContain("900,000");
  });

  it("rien d'autre n'est dû : la page le dit et mène à la facturation", async () => {
    api.paiements = [releve("r-1", "remplace", "2026-10-01", "100.000")];
    const { container } = rendre();
    await screen.findByText("pme.payer.rienARegler");
    expect(container.querySelector("[data-encore-du]")).toBeNull();
    expect(screen.getByRole("link", { name: "cab.regler.voir" })).toBeTruthy();
  });

  it("revenu, mais la vérification échoue : la page le dit et la redemande", async () => {
    api.paiements = [releve("r-1", "lien_cree", "2026-10-01", "100.000")];
    api.verifier.mockRejectedValueOnce(new Error("refus.paiement.prestataire_indisponible"));
    window.history.replaceState(null, "", "/cabinet/payer/r-1?paiement=r-1");
    rendre();
    fireEvent.click(await screen.findByRole("button", { name: "pme.payer.verifierANouveau" }));
    await waitFor(() => expect(api.verifier).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("pme.reglages.paiement.paye")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "pme.payer.verifierANouveau" })).toBeNull();
  });
});
