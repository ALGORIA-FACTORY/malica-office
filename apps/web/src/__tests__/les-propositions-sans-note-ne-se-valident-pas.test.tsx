// @vitest-environment jsdom
/**
 * Les propositions : une pièce lue par une recette n'a pas de note de confiance. Tant que
 * l'écran ne sait pas lesquelles, il n'affiche aucun pourcentage et ne valide rien en lot.
 */
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const serveur = vi.hoisted(() => ({
  supervision: { listClients: vi.fn(), queue: vi.fn() },
  parametrage: { reglagesCabinet: vi.fn() },
  collab: { members: vi.fn(), assignments: vi.fn() },
  fabrique: { piecesLuesParRecette: vi.fn() },
  office: { ecrituresByIds: vi.fn() },
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => serveur }));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({
    data: { role: "expert", droits: [] },
    error: null,
    isPending: false,
    isSuccess: true,
    refetch: async () => undefined,
  }),
}));

import { Route } from "../routes/_authenticated/cabinet.propositions";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { relireApresLEchec } from "./lecture-en-echec-d-essai";

const { piecesLuesParRecette } = serveur.fabrique;
const PIECE = {
  pieceId: "p-1",
  tenantId: "client",
  clientName: "Client",
  status: "comptabilisee",
  statut: "recue",
  ecritureId: "e-1",
  confiance: 1,
  montant: "10.000",
  montantLu: null,
  doublonDe: null,
  demandeEnAttente: null,
  verdict: "comptabilisable",
};

beforeEach(() => {
  serveur.supervision.listClients.mockResolvedValue([
    { tenantId: "client", name: "Client", engagementStatus: "actif", legalId: null },
  ]);
  serveur.supervision.queue.mockResolvedValue([PIECE]);
  serveur.parametrage.reglagesCabinet.mockResolvedValue({
    seuilConfianceLot: 0.9,
    seuilConfianceRevue: 0.7,
  });
  serveur.collab.members.mockResolvedValue([]);
  serveur.collab.assignments.mockResolvedValue([]);
  serveur.office.ecrituresByIds.mockResolvedValue([]);
  piecesLuesParRecette.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const ouvrir = () => ouvrirLEcran(Route, "/cabinet/propositions");
/** Les boutons qui valident un lot, encore actifs. */
const validations = () =>
  screen
    .queryAllByRole("button", { name: /^Valider/ })
    .filter((b) => !(b as HTMLButtonElement).disabled);

describe("la note de confiance des propositions", () => {
  it("sait qu'aucune recette n'a lu la pièce : sa note s'affiche et se valide", async () => {
    ouvrir();
    expect(await screen.findByText("100 %")).toBeTruthy();
    expect(validations()).toHaveLength(1);
  });

  it("sait qu'une recette a lu la pièce : ni pourcentage, ni validation en lot", async () => {
    piecesLuesParRecette.mockResolvedValue([{ pieceId: "p-1" }]);
    ouvrir();
    await screen.findByRole("checkbox", { name: /Client/ });
    await waitFor(() => expect(screen.queryByText("100 %")).toBeNull());
    expect(validations()).toHaveLength(0);
  });

  it("ne le sait pas, la lecture a échoué : le dit, relit, n'affiche ni ne valide rien", async () => {
    piecesLuesParRecette.mockRejectedValue(new Error("panne"));
    ouvrir();
    await relireApresLEchec(piecesLuesParRecette);
    expect(screen.queryByText("100 %")).toBeNull();
    expect(validations()).toHaveLength(0);
  });

  it("ne le sait pas encore, la lecture est en route : n'affiche ni ne valide rien", async () => {
    piecesLuesParRecette.mockReturnValue(new Promise(() => undefined));
    ouvrir();
    await waitFor(() => expect(piecesLuesParRecette).toHaveBeenCalled());
    expect(screen.queryByText("100 %")).toBeNull();
    expect(validations()).toHaveLength(0);
  });
});
