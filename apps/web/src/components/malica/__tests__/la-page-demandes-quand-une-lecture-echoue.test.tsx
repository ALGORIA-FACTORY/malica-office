// @vitest-environment jsdom
/**
 * La page Demandes réunit trois lectures. Que l'une échoue, et la page le dit et propose de
 * réessayer : elle n'attend pas sans fin et ne compte pas zéro demande.
 */
import { cleanup, screen, within } from "@testing-library/react";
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

import { Route } from "@/routes/_authenticated/cabinet.demandes";

import {
  clientDEssai,
  laPanneSeDitEtSeReprend,
  laisserLire,
  monterLaRoute,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const lireLesClients = async () => [clientDEssai("c1", "Atelier Samia")];

beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond("supervision.listClients", lireLesClients);
});
afterEach(cleanup);

describe("la page Demandes", () => {
  it("lue et vide : elle dit qu'il n'y a aucune demande", async () => {
    monterLaRoute(Route);
    expect(await screen.findByText("Aucune demande pour vos clients")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["supervision.queue", async () => [], ["Mandats"]],
    ["collab.invitationsPourMoi", async () => [], ["Suppressions", "Rappels", "Retours"]],
    ["supervision.listClients", lireLesClients, ["Mandats"]],
  ] as const)("%s en échec : la page le dit et se reprend", async (methode, guerie, lus) => {
    serveur.tombe(methode);
    monterLaRoute(Route);
    await laisserLire();
    expect(screen.queryByText("Chargement…")).toBeNull();
    // Seules les familles dont toutes les lectures ont réussi donnent leur compte.
    const familles = within(screen.getByRole("group", { name: "Demandes" }));
    expect(
      familles
        .getAllByRole("button")
        .map((famille) => famille.textContent?.trim())
        .filter((texte) => /\d/.test(texte ?? "")),
    ).toEqual(lus.map((famille) => `${famille} 0`));
    await laPanneSeDitEtSeReprend(methode, guerie);
    expect(screen.getByText("Aucune demande pour vos clients")).toBeTruthy();
  });
});
