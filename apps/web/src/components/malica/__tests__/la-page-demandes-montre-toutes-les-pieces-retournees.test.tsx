// @vitest-environment jsdom
/**
 * La page Demandes montre chaque pièce dont le complément est attendu, autant que son compte
 * l'annonce. Aujourd'hui en montre les premières seulement.
 */
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@tanstack/react-router",
  async () => (await import("./banc-des-ecrans-du-cabinet")).routeur,
);
vi.mock(
  "@/components/malica/cabinet-context",
  async () => (await import("./banc-des-ecrans-du-cabinet")).contexteDuCabinet,
);
vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./banc-des-ecrans-du-cabinet")).serveur.office,
}));

import { Route as Aujourdhui } from "@/routes/_authenticated/cabinet.index";
import { Route as Demandes } from "@/routes/_authenticated/cabinet.demandes";

import { clientDEssai, monterLaRoute, serveur } from "./banc-des-ecrans-du-cabinet";

const retours = (combien: number) =>
  Array.from({ length: combien }, (_, i) => ({
    pieceId: `p${i}`,
    tenantId: "c1",
    clientName: "Atelier Samia",
    status: "retournee",
    statut: "retournee",
    envoyeeLe: "2026-11-03T08:00:00Z",
    libelle: null,
    tiers: `Fournisseur ${i + 1}`,
    montant: null,
    montantLu: null,
    ecritureId: null,
    doublonDe: null,
    demandeEnAttente: null,
    collaborateur: null,
  }));

const complements = async () => {
  const titre = await screen.findByRole("heading", { name: "Compléments en attente" });
  return within(titre.closest("section")!);
};

beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond("supervision.listClients", async () => [clientDEssai("c1", "Atelier Samia")]);
  serveur.repond("supervision.queue", async () => retours(12));
});
afterEach(cleanup);

describe("les pièces retournées dont le complément est attendu", () => {
  it("la page Demandes les ouvre toutes, sous « Tout » comme sous « Retours »", async () => {
    monterLaRoute(Demandes);
    const bouton = await screen.findByRole("button", { name: /^Retours/ });
    await complements();
    expect(bouton.textContent).toContain("12");
    expect((await complements()).getAllByRole("link", { name: "Ouvrir" })).toHaveLength(12);
    fireEvent.click(bouton);
    expect((await complements()).getAllByRole("link", { name: "Ouvrir" })).toHaveLength(12);
  });

  it("Aujourd'hui n'en montre que les premières, avec le compte entier", async () => {
    monterLaRoute(Aujourdhui);
    const bloc = await complements();
    expect(bloc.getByText("12")).toBeTruthy();
    expect(bloc.getAllByRole("link", { name: "Ouvrir" }).length).toBeLessThan(12);
  });
});
