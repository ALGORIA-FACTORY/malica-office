// @vitest-environment jsdom
/**
 * La garde d'abonnement suit l'état réel de la licence (re-test du 4 décembre 2026).
 *
 *   - B-17 : une licence résiliée ne se dit plus « en essai » : ni « il vous reste 14 jours », ni
 *     « Passer à l'abonnement ». L'écran dit la date de fin, ce qui reste consultable et comment
 *     repartir ; hors des Réglages, le dossier est fermé (la base refuse toute écriture).
 *   - B-18 : une offre déjà demandée pendant l'essai n'est pas remplacée par le bouton du
 *     bandeau : il ouvre le paiement de la demande en cours ; sans demande, il mène au choix des
 *     offres des Réglages. À la fin de l'essai, « Passer à l'abonnement » en crée une.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  chemin: "/pme",
  statut: "active" as string,
  essai: null as unknown,
  paiements: [] as unknown[],
  navigate: vi.fn(),
  changerForfait: vi.fn(),
  maResiliation: vi.fn(),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => api.navigate,
  useRouterState: () => api.chemin,
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "t-1",
    forfait: { ligne: { offre: "basic", statut: api.statut, titulaire: true } },
  }),
}));
vi.mock("@/components/malica/abonnement-pilote", () => ({ ChangerDOffre: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      monEssai: async () => api.essai,
      monEcheance: async () => null,
      mesPaiements: async () => api.paiements,
      maResiliation: api.maResiliation,
      changerForfait: api.changerForfait,
    },
  }),
}));

import GardeDAbonnement from "../garde-d-abonnement";

const ESSAI = {
  etat: "en_cours",
  debut: "2026-12-03",
  dernier_jour: "2026-12-16",
  jours: 14,
  jours_restants: 14,
  preavis: false,
  titulaire: true,
};

function monter() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GardeDAbonnement>
        <p>contenu</p>
      </GardeDAbonnement>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.chemin = "/pme";
  api.statut = "active";
  api.essai = ESSAI;
  api.paiements = [];
});
afterEach(cleanup);

describe("B-17 : une licence résiliée", () => {
  beforeEach(() => {
    api.statut = "resiliee";
    api.maResiliation.mockResolvedValue({ effet_le: "2026-12-03", appliquee: true });
  });

  it("ne se dit plus en essai, dit sa date de fin, et ferme le dossier hors des Réglages", async () => {
    monter();
    expect(await screen.findByText("pme.abonnement.resiliee.titre")).toBeTruthy();
    expect(await screen.findByText(/^pme\.abonnement\.resiliee\.corps .*2026/)).toBeTruthy();
    expect(screen.getByText("pme.abonnement.resiliee.repartir")).toBeTruthy();
    expect(screen.queryByText("pme.essai.passer")).toBeNull();
    expect(screen.queryByText(/^pme\.essai\.bandeau/)).toBeNull();
    expect(screen.queryByText("pme.essai.choisir")).toBeNull();
    expect(screen.queryByText("contenu")).toBeNull();
  });

  it("dans les Réglages, le contenu reste consultable sous la même phrase", async () => {
    api.chemin = "/pme/reglages";
    monter();
    expect(await screen.findByText("pme.abonnement.resiliee.titre")).toBeTruthy();
    expect(screen.getByText("contenu")).toBeTruthy();
    expect(screen.queryByText("pme.essai.passer")).toBeNull();
  });
});

describe("B-18 : une offre déjà demandée pendant l'essai", () => {
  it("le bandeau ouvre le paiement de la demande en cours, sans la remplacer", async () => {
    api.paiements = [
      {
        paiement_id: "p-team",
        objet: "montee_demandee",
        etat: "a_payer",
        cree_le: "2026-12-04T08:00:00Z",
      },
    ];
    monter();
    fireEvent.click(await screen.findByText("pme.essai.choisir"));
    await waitFor(() =>
      expect(api.navigate).toHaveBeenCalledWith({
        to: "/pme/payer/$paiementId",
        params: { paiementId: "p-team" },
      }),
    );
    expect(api.changerForfait).not.toHaveBeenCalled();
  });

  it("sans demande en cours, le bandeau mène au choix des offres, sans rien demander", async () => {
    api.paiements = [
      {
        paiement_id: "p-vieux",
        objet: "montee_demandee",
        etat: "remplace",
        cree_le: "2026-12-03T08:00:00Z",
      },
    ];
    monter();
    fireEvent.click(await screen.findByText("pme.essai.choisir"));
    await waitFor(() =>
      expect(api.navigate).toHaveBeenCalledWith({
        to: "/pme/reglages",
        search: { page: "abonnement" },
      }),
    );
    expect(api.changerForfait).not.toHaveBeenCalled();
  });

  it("à la fin de l'essai, sans demande en cours, « Passer à l'abonnement » en crée une", async () => {
    api.essai = { ...ESSAI, etat: "termine", jours_restants: 0 };
    api.changerForfait.mockResolvedValue({ paiement: { paiement_id: "p-neuf" } });
    monter();
    fireEvent.click(await screen.findByText("pme.essai.passer"));
    await waitFor(() => expect(api.changerForfait).toHaveBeenCalledTimes(1));
  });
});
