// @vitest-environment jsdom
/**
 * Aujourd'hui n'affirme « aucune échéance » qu'après les avoir lues : une lecture en cours ne
 * conclut rien, une lecture en échec se dit et se reprend.
 */
import { cleanup, screen } from "@testing-library/react";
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

import { Route } from "@/routes/_authenticated/cabinet.index";

import {
  clientDEssai,
  laPanneSeDitEtSeReprend,
  laisserLire,
  monterLaRoute,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const AUCUNE = "Aucune échéance dans les trente jours.";
const DEMAIN = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond("supervision.listClients", async () => [clientDEssai("c1", "Atelier Samia")]);
});
afterEach(cleanup);

describe("les échéances d'Aujourd'hui", () => {
  it("lues et vides : l'écran dit qu'il n'y en a aucune", async () => {
    monterLaRoute(Route);
    expect(await screen.findByText(AUCUNE)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("la file non lue se dit et se reprend", async () => {
    serveur.tombe("supervision.queue");
    monterLaRoute(Route);
    await laPanneSeDitEtSeReprend("supervision.queue", async () => []);
    expect(screen.getByText(AUCUNE)).toBeTruthy();
  });

  it("non lues : l'écran le dit, propose de réessayer, et n'affirme pas qu'il n'y en a aucune", async () => {
    serveur.tombe("collab.echeances");
    monterLaRoute(Route);
    await laisserLire();
    expect(serveur.appels("collab.echeances").length).toBeGreaterThan(0);
    expect(screen.queryByText(AUCUNE)).toBeNull();
    await laPanneSeDitEtSeReprend("collab.echeances", async () => [
      { tenantId: "c1", label: "Déclaration d'essai", dueDate: DEMAIN, status: "a_venir" },
    ]);
    expect(screen.getByText("Déclaration d'essai")).toBeTruthy();
  });

  it("en cours de lecture : l'écran n'affirme pas encore qu'il n'y en a aucune", async () => {
    serveur.repond("collab.echeances", () => new Promise(() => undefined));
    monterLaRoute(Route);
    await laisserLire();
    expect(serveur.appels("collab.echeances").length).toBeGreaterThan(0);
    expect(screen.queryByText(AUCUNE)).toBeNull();
  });
});
