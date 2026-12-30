// @vitest-environment jsdom
/**
 * La garde d'abonnement de la PME (D7, D12) : ce qui est dû se dit avec son bouton de
 * paiement, et le solde créditeur déjà déduit se dit aussi (comme le « solde appliqué »
 * d'Anthropic, 25 novembre 2026). L'essai (maquettes G1 à G3, 4 décembre 2026) : une pilule dit les
 * jours qui restent, passe en Amber pendant le préavis que la base dit, et la fin d'essai propose
 * les offres avec celle cliquée sur le site déjà armée.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MonEcheance } from "@malica/socle/ports/repositories";

const api = vi.hoisted(() => ({
  echeance: null as unknown,
  essai: null as unknown,
  pause: null as unknown,
  chemin: "/pme",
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
  useRouterState: () => api.chemin,
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({ tenantId: "t-1", forfait: { ligne: { offre: "solo" } } }),
}));
vi.mock("@/components/malica/abonnement-pilote", () => ({
  ChangerDOffre: (props: Record<string, unknown>) => (
    <p>{`choix des offres ${"offreSuggeree" in props ? "armée" : "aucune armée"}`}</p>
  ),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      monEssai: async () => api.essai,
      monEcheance: async () => api.echeance,
      maPause: async () => api.pause,
      changerForfait: api.changerForfait,
      mesPaiements: async () => [],
    },
  }),
}));

import { garderLOffreDuSite, oublierLOffreDuSite } from "@/lib/offre-du-site";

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

const ESSAI = {
  etat: "en_cours",
  debut: "2026-12-03",
  dernier_jour: "2026-12-16",
  jours: 14,
  jours_restants: 9,
  preavis: false,
  titulaire: true,
};

afterEach(() => {
  cleanup();
  api.echeance = null;
  api.essai = null;
  oublierLOffreDuSite();
});

describe("la garde d'abonnement", () => {
  it("ce qui est dû se dit, avec son bouton de paiement, et la page reste lisible", async () => {
    api.echeance = DU;
    monter();
    expect(await screen.findByText(/^pme\.abonnement\.aPayer /)).toBeTruthy();
    expect(screen.getByText("pme.abonnement.payer")).toBeTruthy();
    expect(screen.getByText("contenu")).toBeTruthy();
  });

  it("le bandeau dit l'échéance, sans montant ni solde : ils sont sur la page de paiement", async () => {
    for (const echeance of [
      { ...DU, credit_deduit: "6.950" },
      { ...DU, premiere: true },
      { ...DU, premiere: true, credit_deduit: "6.950" },
    ]) {
      api.echeance = echeance;
      monter();
      const ligne = await screen.findByText(/^pme\.abonnement\.aPayer /);
      expect(ligne.textContent).not.toMatch(/TND|montant|credit/);
      cleanup();
    }
  });

  it("un renouvellement garde son mot", async () => {
    api.echeance = { ...DU, premiere: false };
    monter();
    expect(await screen.findByText(/^pme\.abonnement\.aPayer /)).toBeTruthy();
  });

  it("pendant l'essai, la pilule dit les jours qui restent et « Choisir une offre »", async () => {
    api.essai = ESSAI;
    monter();
    expect(await screen.findByText(/^pme\.essai\.bandeau \{"count":9\}/)).toBeTruthy();
    expect(screen.getByRole("status").hasAttribute("data-essai-alerte")).toBe(false);
    expect(screen.getByText("pme.essai.choisir")).toBeTruthy();
    expect(screen.getByText("contenu")).toBeTruthy();
  });

  it("pendant le préavis que la base dit, la pilule passe en alerte (G2)", async () => {
    api.essai = { ...ESSAI, jours_restants: 3, preavis: true };
    monter();
    expect(await screen.findByText(/^pme\.essai\.bandeau\.alerte /)).toBeTruthy();
    expect(screen.getByRole("status").hasAttribute("data-essai-alerte")).toBe(true);
  });

  it("le dernier jour se dit comme tel", async () => {
    api.essai = { ...ESSAI, jours_restants: 1, preavis: true };
    monter();
    expect(await screen.findByText(/^pme\.essai\.bandeau\.dernier/)).toBeTruthy();
  });

  it("la fin d'essai garde l'offre en un geste et propose les autres, aucune armée d'avance (11 déc. 2026)", async () => {
    garderLOffreDuSite("team");
    api.essai = { ...ESSAI, etat: "termine", jours_restants: 0 };
    monter();
    expect(await screen.findByText("pme.essai.termine.titre")).toBeTruthy();
    expect(screen.getByText("pme.essai.passer")).toBeTruthy();
    expect(screen.getByText("choix des offres aucune armée")).toBeTruthy();
    expect(screen.queryByText("contenu")).toBeNull();
  });

  it("« Passer à l'abonnement » relit ce qui est à régler avant d'ouvrir la page de paiement (B-01)", async () => {
    api.essai = { ...ESSAI, etat: "termine", jours_restants: 0 };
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

describe("ce qui est en pause au terme d'un package offert", () => {
  afterEach(() => {
    cleanup();
    api.pause = null;
    api.chemin = "/pme";
  });

  it("la société en pause propose les offres, la place en pause renvoie au propriétaire", async () => {
    api.echeance = null;
    api.essai = null;
    api.pause = "societe";
    monter();
    expect(await screen.findByText("pme.abonnement.pause.societe.corps")).toBeTruthy();
    expect(screen.queryByText("contenu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "pme.abonnement.pause.offres" }));
    expect(api.navigate).toHaveBeenCalledWith({
      to: "/pme/reglages",
      search: { page: "abonnement" },
    });
    cleanup();
    api.pause = "place";
    monter();
    expect(await screen.findByText("pme.abonnement.pause.place.corps")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("les Réglages restent ouverts, et une somme due passe d'abord", async () => {
    api.pause = "societe";
    api.chemin = "/pme/reglages";
    monter();
    expect(await screen.findByText("contenu")).toBeTruthy();
    expect(screen.queryByText("pme.abonnement.pause.societe")).toBeNull();
    cleanup();
    api.chemin = "/pme";
    api.echeance = { ...DU, etat: "ferme" };
    monter();
    expect(await screen.findByText("pme.abonnement.ferme.titre")).toBeTruthy();
    api.echeance = null;
  });

  it("ce qui est ajouté au-delà du payé attend son paiement : payer pour une société, attendre pour une place", async () => {
    api.pause = "societe_a_payer";
    monter();
    expect(await screen.findByText("pme.abonnement.pause.societe_a_payer.corps")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "pme.abonnement.pause.payer" }));
    expect(api.navigate).toHaveBeenCalledWith({
      to: "/pme/reglages",
      search: { page: "abonnement" },
    });
    cleanup();
    api.pause = "place_a_payer";
    monter();
    expect(await screen.findByText("pme.abonnement.pause.place_a_payer.corps")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("un dossier fermé dit ce que son paiement ouvre", () => {
  const RETOUR = { du: "2026-12-27", au: "2027-01-26", offerts: null };

  it("la période part du jour du paiement", async () => {
    api.echeance = { ...DU, etat: "ferme", retour: RETOUR };
    monter();
    expect(await screen.findByText(/^pme\.abonnement\.retour\.periode .*2027/)).toBeTruthy();
    expect(screen.queryByText(/^pme\.abonnement\.retour\.offerts/)).toBeNull();
  });

  it("les jours servis avant la fermeture se disent offerts, avec leurs dates", async () => {
    api.echeance = {
      ...DU,
      etat: "ferme",
      retour: { ...RETOUR, offerts: { nombre: 14, du: "2026-11-25", au: "2026-12-08" } },
    };
    monter();
    expect(await screen.findByText(/^pme\.abonnement\.retour\.offerts .*2026/)).toBeTruthy();
    expect(screen.getByText(/^pme\.abonnement\.retour\.periode /)).toBeTruthy();
  });
});
