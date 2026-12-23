// @vitest-environment jsdom
/**
 * Un compte qui existe déjà clique une offre sur le site (maquette validée le 23 décembre 2026) :
 * « Changer d'offre » l'arme d'avance et la marque « Choisie sur le site », sans rien engager.
 * Une offre que la base ne permet pas ne s'arme pas et ne porte aucune étiquette (R4).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  changerForfait: vi.fn(),
  mesOffres: vi.fn(),
  maDescente: vi.fn(),
  monteeDevis: vi.fn(),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-essai",
    currency: "TND",
    forfait: { ligne: { offre: "basic", titulaire: true } },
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
  useNavigate: () => vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ facturation: api }),
}));

import { ChangerDOffre } from "../abonnement-pilote";

const SOLO = {
  code: "solo",
  libelle: "Solo",
  rang: 2,
  courant: false,
  empechement: null,
  prix_mensuel_ht: "19.000",
  prix_ttc: "23.610",
  lectures_par_organisation: 100,
  sieges_inclus: 0,
  organisations_incluses: 1,
};
const TEAM = { ...SOLO, code: "team", libelle: "Team", rang: 3, empechement: "sieges_occupes" };

function dessiner(offreDuSite: string | null) {
  api.mesOffres.mockResolvedValue([SOLO, TEAM]);
  api.maDescente.mockResolvedValue(null);
  api.monteeDevis.mockResolvedValue({ rien_a_regler: false, a_regler_ttc: null });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChangerDOffre offreDuSite={offreDuSite} />
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe("l'offre cliquée sur le site, pour un compte existant", () => {
  it("est armée d'avance et marquée, sans demande de changement", async () => {
    dessiner("solo");
    expect(await screen.findByText("pme.reglages.offres.confirmer")).toBeTruthy();
    expect(screen.getByText("arrivee.offre.site")).toBeTruthy();
    expect(document.querySelector('[data-offre="solo"]')?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(api.changerForfait).not.toHaveBeenCalled();
  });

  it("ne s'arme pas quand la base l'empêche", async () => {
    dessiner("team");
    await waitFor(() => expect(document.querySelector('[data-offre="team"]')).toBeTruthy());
    expect(screen.queryByText("pme.reglages.offres.confirmer")).toBeNull();
    expect(screen.queryByText("arrivee.offre.site")).toBeNull();
  });

  it("sans offre du site, rien n'est armé", async () => {
    dessiner(null);
    await waitFor(() => expect(document.querySelector('[data-offre="solo"]')).toBeTruthy());
    expect(screen.queryByText("pme.reglages.offres.confirmer")).toBeNull();
  });
});
