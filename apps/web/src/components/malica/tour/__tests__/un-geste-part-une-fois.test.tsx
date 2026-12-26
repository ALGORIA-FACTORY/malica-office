// @vitest-environment jsdom
/**
 * Recette de la tour du 3 décembre 2026 : un double clic sur « Archiver la société » ou « Réactiver »
 * envoyait deux appels ; le second échouait et l'écran disait une erreur après un geste réussi (G-02).
 * Et la liste des sociétés archivées ne se rafraîchissait pas après un archivage (G-05).
 * Données d'essai manifestement fictives.
 */
import type { PmeDeLaTour } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

const tour = vi.hoisted(() => ({
  interventions: vi.fn(async () => []),
  archiverOrganisation: vi.fn(),
  reactiverOrganisation: vi.fn(),
  societesArchivees: vi.fn(),
}));

vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { CLE_ARCHIVEES } from "../donnees";
import { FicheDeLaPme } from "../fiche-pme";
import { SocietesArchivees } from "../societes-archivees";

const PME: PmeDeLaTour = {
  id: "pme-essai",
  nom: "Société d'essai SARL",
  matricule: null,
  devise: "TND",
  cabinet_id: null,
  cabinet_nom: null,
  paye_par_cabinet: false,
  origine_abonnement: null,
  licence_id: "licence-essai",
  offre_code: "solo",
  offre_libelle: "Solo",
  statut: "active",
  lectures_consommees: 0,
  lectures_droit: 10,
  documents: 0,
  transmis_mois: 0,
  dernier_depot_le: null,
  etat: null,
  reste_du: null,
  devise_du: null,
  echeance_le: null,
  couvert_au: null,
  offert: null,
};

/** Une réponse qui n'arrive qu'à la demande : le double clic tombe pendant l'appel. */
function enAttente<T>() {
  let rendre!: (v: T) => void;
  const promesse = new Promise<T>((r) => (rendre = r));
  return { promesse, rendre };
}

function monter(enfant: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{enfant}</QueryClientProvider>);
  return client;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("un geste de la tour ne part qu'une fois", () => {
  it("double clic sur « Archiver la société » : un seul appel, et le message du succès", async () => {
    const reponse = enAttente<unknown>();
    tour.archiverOrganisation.mockReturnValue(reponse.promesse);
    tour.societesArchivees.mockResolvedValue([]);
    const client = monter(<FicheDeLaPme pme={PME} fermer={() => {}} />);
    client.setQueryData(CLE_ARCHIVEES, []);
    fireEvent.click(screen.getByRole("radio", { name: "tour.geste.archiver" }));
    fireEvent.change(screen.getAllByLabelText("common.motif").at(-1)!, {
      target: { value: "Fermeture" },
    });
    const bouton = screen.getByRole("button", { name: "tour.geste.archiver.confirmer" });
    fireEvent.click(bouton);
    fireEvent.click(bouton);
    reponse.rendre({ organisation_id: PME.id });
    expect(await screen.findByText("tour.geste.archiver.fait")).toBeTruthy();
    expect(tour.archiverOrganisation).toHaveBeenCalledTimes(1);
    // G-05 : la liste des sociétés archivées est à relire.
    expect(client.getQueryState(CLE_ARCHIVEES)?.isInvalidated).toBe(true);
  });

  it("double clic sur « Réactiver » : un seul appel, et le message de la réactivation", async () => {
    tour.societesArchivees.mockResolvedValue([
      {
        id: "pme-essai",
        nom: "Société d'essai SARL",
        matricule: null,
        juridiction: "TN",
        archivee_le: "2026-12-03T10:00:00Z",
        motif: "Fermeture",
      },
    ]);
    const reponse = enAttente<unknown>();
    tour.reactiverOrganisation.mockReturnValue(reponse.promesse);
    monter(<SocietesArchivees />);
    fireEvent.click(await screen.findByRole("button", { name: "tour.geste.reactiver" }));
    fireEvent.change(screen.getAllByLabelText("common.motif").at(-1)!, {
      target: { value: "Erreur" },
    });
    const bouton = screen.getByRole("button", { name: "tour.geste.reactiver.confirmer" });
    fireEvent.click(bouton);
    fireEvent.click(bouton);
    reponse.rendre({ deja_active: false });
    expect(await screen.findByText("tour.geste.reactiver.fait")).toBeTruthy();
    expect(tour.reactiverOrganisation).toHaveBeenCalledTimes(1);
  });
});
