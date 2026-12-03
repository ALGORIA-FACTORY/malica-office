// @vitest-environment jsdom
/**
 * « Mes recharges » ne fait jamais tomber l'écran des réglages.
 *
 * Staging, 29 octobre 2026 : une recharge sans échéance est arrivée avec
 * `expire_le: "infinity"`, le formateur de date a levé « Invalid time value »
 * et tout l'écran /pme/reglages a disparu. L'API rend désormais `null` ; une
 * date illisible, d'où qu'elle vienne, part au journal et s'affiche neutre.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  mesRecharges: vi.fn(),
  auto: vi.fn(),
  noter: vi.fn(),
  offre: { code: "solo" },
  catalogue: undefined as unknown,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, p?: Record<string, unknown>) => (p ? `${cle} ${JSON.stringify(p)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-essai",
    currency: "TND",
    forfait: { ligne: { offre: api.offre.code, prix_mensuel_ht: "30.000", titulaire: true } },
  }),
}));
vi.mock("@/hooks/use-decimales", () => ({ usePrix: () => (v: unknown) => String(v ?? "") }));
vi.mock("@/hooks/use-offres", () => ({
  useCatalogueDesOffres: () => ({ data: api.catalogue }),
  libelleDOffre: (_c: unknown, code: string) => code,
  offreQuiPermetDeRecharger: () => undefined,
}));
vi.mock("@/lib/journal-atelier", () => ({ noterAuJournal: api.noter }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      paliersDeRecharge: async () => [],
      mesRecharges: api.mesRecharges,
      maRechargeAutomatique: api.auto,
    },
  }),
}));

import { MesRecharges } from "../abonnement-pilote";

function recharge(expire_le: string | null) {
  return {
    recharge_id: `r-${expire_le ?? "sans"}`,
    recharge_code: "recharge_20",
    lectures: 20,
    prix_ht: "5.000",
    achetee_le: "2026-10-23",
    expire_le,
    origine: "achat",
    restantes: 20,
    utilisable: true,
    gelee: false,
    payee: true,
    expiree: false,
  };
}

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MesRecharges />
    </QueryClientProvider>,
  );
}

describe("mes recharges", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.offre.code = "solo";
    api.catalogue = undefined;
    api.auto.mockResolvedValue({
      active: false,
      recharge_code: null,
      plafond_mois_ht: null,
      decide_le: null,
      disponible: false,
      inoperante: null,
    });
  });
  afterEach(cleanup);

  it("une recharge sans échéance se dit « sans date limite »", async () => {
    api.mesRecharges.mockResolvedValue([recharge(null)]);
    monter();
    const ligne = await screen.findByText(/pme\.reglages\.recharges\.reste\.sansDateLimite/);
    expect(ligne.textContent).toContain('"restantes":20');
    expect(api.noter).not.toHaveBeenCalled();
  });

  it("une recharge datée dit jusqu'à quand, en lettres", async () => {
    api.mesRecharges.mockResolvedValue([recharge("2027-10-23")]);
    monter();
    const ligne = await screen.findByText(/pme\.reglages\.recharges\.reste /);
    expect(ligne.textContent).toContain("23 octobre 2027");
  });

  it("une date illisible ne fait pas tomber l'écran : elle part au journal", async () => {
    api.mesRecharges.mockResolvedValue([recharge("infinity")]);
    monter();
    const ligne = await screen.findByText(/pme\.reglages\.recharges\.reste /);
    expect(ligne.textContent).not.toContain("infinity");
    expect(api.noter).toHaveBeenCalledOnce();
  });

  it("en Basic, une recharge payée reste visible, « en sommeil » (recette du 11 novembre, 1.5)", async () => {
    api.offre.code = "basic";
    api.catalogue = [
      { code: "basic", libelle: "Basic", rang: 1, recharges_permises: false },
      { code: "solo", libelle: "Solo", rang: 2, recharges_permises: true },
    ];
    api.mesRecharges.mockResolvedValue([
      { ...recharge("2027-10-23"), utilisable: false, gelee: true },
    ]);
    monter();
    expect(await screen.findByText("pme.reglages.recharges.gelee")).toBeTruthy();
    expect(screen.getByText("pme.reglages.recharges.verrou")).toBeTruthy();
    expect(screen.getByText(/pme\.reglages\.recharges\.reste /)).toBeTruthy();
  });

  it("payer d'avance : une recharge achetée et pas encore payée le dit ; l'automatique attend le débit", async () => {
    api.offre.code = "solo";
    api.mesRecharges.mockResolvedValue([{ ...recharge(null), utilisable: false, payee: false }]);
    monter();
    expect(await screen.findByText("pme.reglages.recharges.aPayer")).toBeTruthy();
    expect(await screen.findByText("pme.reglages.recharges.auto.indisponible")).toBeTruthy();
    expect(screen.queryByText("pme.reglages.recharges.auto.activer")).toBeNull();
  });

  it("S21 : une recharge automatique qui ne peut pas s'acheter le dit, avec sa cause", async () => {
    api.mesRecharges.mockResolvedValue([]);
    api.auto.mockResolvedValue({
      active: true,
      recharge_code: "recharge_20",
      plafond_mois_ht: "20.000",
      decide_le: "2026-11-01",
      disponible: true,
      inoperante: "refus.recharge.automatique_sans_debit",
    });
    monter();
    const alerte = await screen.findByRole("alert");
    expect(alerte.hasAttribute("data-auto-inoperante")).toBe(true);
    expect(alerte.textContent).toContain("pme.reglages.recharges.auto.inoperante");
    expect(alerte.textContent).toContain("refus.recharge.automatique_sans_debit");
  });
});
