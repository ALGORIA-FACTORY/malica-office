// @vitest-environment jsdom
/**
 * Indicateurs, vue Clients : une comptabilité sans client actif lit qu'elle n'a aucun client,
 * pas qu'il lui manque un collaborateur.
 */
import { cleanup, fireEvent, screen } from "@testing-library/react";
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

import { Route } from "@/routes/_authenticated/cabinet.pilotage";

import {
  clientDEssai,
  laPanneSeDitEtSeReprend,
  laisserLire,
  monterLaRoute,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const ouvrirLesClients = async () => {
  monterLaRoute(Route);
  fireEvent.click(screen.getByRole("button", { name: "Clients" }));
  const titre = await screen.findByRole("heading", { name: "Les clients par l’axe collaborateur" });
  return titre.closest("section")!.textContent;
};

beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond("supervision.indicateurs", () => new Promise(() => undefined));
  serveur.repond("collab.members", async () => [
    {
      tenantId: "cabinet",
      userId: "u1",
      email: "expert@essai.local",
      nom: "Experte",
      role: "expert",
    },
  ]);
});
afterEach(cleanup);

describe("les statistiques des indicateurs", () => {
  const nul = { lues: 0, proposees: 0, comptabilisees: 0, recues: 0, prouvees: 0, jugees: 0 };
  const VIDES = [/Aucune écriture supervisée/, /Aucun retour/];
  beforeEach(() => {
    serveur.repond("supervision.indicateurs", async () => ({
      totaux: { ...nul, delaiMedianHeures: null },
      serie: [],
      pas: "jour",
      sources: { photo: 0, pdf: 0, depot: 0 },
      delais: { moinsDe4h: 0, de4a24h: 0, de1a3j: 0, plusDe3j: 0 },
    }));
    serveur.repond("conseil.statistiques", async () => null);
  });
  const lireLesStatistiques = async () => ({ parMois: [], motifsDeRetour: [] });

  it("en échec, elles se disent et ne se donnent pas pour vides", async () => {
    serveur.tombe("supervision.statistiques");
    monterLaRoute(Route);
    await laisserLire();
    for (const vide of VIDES) expect(screen.queryByText(vide)).toBeNull();
    await laPanneSeDitEtSeReprend("supervision.statistiques", lireLesStatistiques);
    for (const vide of VIDES) expect(screen.getByText(vide)).toBeTruthy();
  });
});

describe("les clients dans les indicateurs", () => {
  it("un client actif se lit dans le tableau", async () => {
    serveur.repond("supervision.listClients", async () => [clientDEssai("c1", "Atelier Samia")]);
    expect(await ouvrirLesClients()).toContain("Atelier Samia");
  });

  it("aucun client actif : le tableau parle de clients, pas de collaborateurs", async () => {
    serveur.repond("supervision.listClients", async () => [
      clientDEssai("c1", "Atelier Samia", { engagementStatus: "termine" }),
    ]);
    const texte = await ouvrirLesClients();
    expect(texte).not.toContain("Aucun collaborateur");
    expect(texte).toMatch(/aucun client/i);
  });
});
