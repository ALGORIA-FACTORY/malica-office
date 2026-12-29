// @vitest-environment jsdom
/**
 * « À régler » : UN bouton par licence, qui paie tout ce qu'elle a d'ouvert (décision du CEO du
 * 6 décembre 2026). Le total est celui que la base chiffre — un règlement, une facture, un timbre :
 * l'écran ne l'additionne pas. Deux licences, deux blocs, titrés par leurs sociétés ; les opérations
 * restent listées, sans bouton chacune ; le bouton prépare le règlement et mène à la page de paiement.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  mesPaiements: vi.fn(),
  reglementsAPayer: vi.fn(),
  payerLaLicence: vi.fn(),
  paliersDeRecharge: vi.fn(),
  mesRecharges: vi.fn(),
  maRechargeAutomatique: vi.fn(),
}));
const naviguer = vi.hoisted(() => vi.fn());
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, string | number>) =>
      v ? `${cle} ${Object.values(v).join(" ")}` : cle,
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-essai",
    currency: "TND",
    forfait: { ligne: { offre: "solo", prix_mensuel_ht: "19.000", titulaire: true } },
  }),
}));
vi.mock("@/hooks/use-decimales", () => ({ usePrix: () => (v: unknown) => String(v ?? "") }));
vi.mock("@/hooks/use-offres", () => ({
  useCatalogueDesOffres: () => ({ data: undefined }),
  libelleDOffre: (_c: unknown, code: string) => code,
  offreQuiPermetDeRecharger: () => undefined,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => children,
  useNavigate: () => naviguer,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ facturation: api }),
}));

import { ARegler, MesRecharges } from "../abonnement-pilote";

function paiement(id: string, objet: string, libelle: string, ttc: string) {
  return {
    paiement_id: id,
    objet,
    libelle,
    montant_ht: ttc,
    montant_tva: "0.000",
    timbre: "1.000",
    montant_ttc: ttc,
    devise: "TND",
    cree_le: "2026-12-06T08:00:00Z",
    etat: "a_payer",
    prestataire: null,
    reference: null,
    lien: null,
    impute: false,
    payeur_tenant_id: null,
    detail: null,
  };
}

function monter(ecran = <ARegler />) {
  window.history.pushState({}, "", "/pme/reglages?page=abonnement");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{ecran}</QueryClientProvider>);
}

describe("« À régler » : un geste par licence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.mesPaiements.mockResolvedValue([
      paiement("p-1", "montee_demandee", "Abonnement Solo", "23.610"),
      paiement("p-2", "recharge", "Recharge 50 lectures", "12.900"),
      paiement("p-3", "recharge", "Recharge 50 lectures", "12.900"),
    ]);
    api.reglementsAPayer.mockResolvedValue([
      {
        licence_id: "l-1",
        societes: ["Alpha SARL", "Alpha Export"],
        membres: ["p-1", "p-2"],
        // Un timbre de moins que la somme des lignes : c'est la base qui le dit.
        montant_ttc: "35.510",
        timbre: "1.000",
        devise: "TND",
      },
      {
        licence_id: "l-2",
        societes: ["Beta SA"],
        membres: ["p-3"],
        montant_ttc: "12.900",
        timbre: "1.000",
        devise: "TND",
      },
    ]);
  });
  afterEach(cleanup);

  it("un bloc par licence, ses sociétés en titre, ses lignes, et UN bouton au total de la base", async () => {
    monter();
    const blocs = await waitFor(() => {
      const b = document.querySelectorAll("[data-licence]");
      expect(b).toHaveLength(2);
      return [...b] as HTMLElement[];
    });
    const [alpha, beta] = blocs;
    expect(within(alpha!).getByText("Alpha SARL et Alpha Export")).toBeTruthy();
    expect(alpha!.querySelectorAll("[data-paiement]")).toHaveLength(2);
    expect(within(alpha!).getAllByRole("button")).toHaveLength(1);
    expect(within(alpha!).getByRole("button").textContent).toContain("35,510");
    expect(within(beta!).getByText("Beta SA")).toBeTruthy();
    expect(beta!.querySelectorAll("[data-paiement]")).toHaveLength(1);
    expect(within(beta!).getAllByRole("button")).toHaveLength(1);
  });

  it("le bouton prépare le règlement de SA licence et mène à la page de paiement", async () => {
    api.payerLaLicence.mockResolvedValue({ ...paiement("r-1", "reglement", "x", "35.510") });
    monter();
    const alpha = await waitFor(() => {
      const b = document.querySelector<HTMLElement>('[data-licence="l-1"]');
      expect(b).not.toBeNull();
      return b!;
    });
    fireEvent.click(within(alpha).getByRole("button"));
    await waitFor(() => expect(api.payerLaLicence).toHaveBeenCalledWith("l-1"));
    await waitFor(() =>
      expect(naviguer).toHaveBeenCalledWith({
        to: "/pme/payer/$paiementId",
        params: { paiementId: "r-1" },
      }),
    );
  });

  it("rien d'ouvert : aucune carte", async () => {
    api.reglementsAPayer.mockResolvedValue([]);
    monter();
    await waitFor(() => expect(api.reglementsAPayer).toHaveBeenCalled());
    expect(document.querySelector("[data-licence]")).toBeNull();
  });

  it("une recharge réservée et pas encore payée se retire", async () => {
    const reservee = (id: string) => ({
      recharge_id: id,
      recharge_code: "recharge_50",
      lectures: 50,
      prix_ht: "10.000",
      achetee_le: "2026-12-06",
      expire_le: null,
      origine: "achat",
      restantes: 50,
      utilisable: false,
      gelee: false,
      payee: false,
      expiree: false,
    });
    api.mesRecharges.mockResolvedValue([reservee("rc-2"), reservee("rc-3")]);
    api.paliersDeRecharge.mockResolvedValue([]);
    api.maRechargeAutomatique.mockResolvedValue({
      active: false,
      recharge_code: null,
      plafond_mois_ht: null,
      decide_le: null,
      disponible: false,
      inoperante: null,
    });
    // Le geste peut vivre dans la carte « À régler » ou dans la réserve : les deux sont à l'écran.
    monter(
      <>
        <ARegler />
        <MesRecharges />
      </>,
    );
    await waitFor(() => {
      expect(document.querySelectorAll("[data-paiement]")).toHaveLength(3);
      expect(document.querySelectorAll("[data-recharge]")).toHaveLength(2);
    });
    const retraits = screen
      .getAllByRole("button")
      .filter((b) =>
        /retir|annul|supprim|enlev/i.test(`${b.getAttribute("aria-label") ?? ""} ${b.textContent}`),
      );
    expect(retraits.length).toBeGreaterThan(0);
  });
});
