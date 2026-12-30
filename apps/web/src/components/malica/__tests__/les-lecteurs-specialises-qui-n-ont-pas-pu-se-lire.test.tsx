// @vitest-environment jsdom
/**
 * Lecteurs spécialisés : une rubrique dit « il n'y a rien » quand elle l'a lu. Une lecture en
 * échec — celle des clients comprise, dont toutes dépendent — se dit et se reprend.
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

import { Route } from "@/routes/_authenticated/cabinet.lecteurs";

import {
  clientDEssai,
  laPanneSeDitEtSeReprend,
  laisserLire,
  monterLaRoute,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const RECETTES = /Aucune recette n’existe/;
const EXEMPLES = /Aucun exemple n’a été qualifié/;
const DERIVES = /Aucune dérive constatée/;

const lireLesClients = async () => [clientDEssai("c1", "Atelier Samia")];
const lireLesFormats = async () => ({ minimumPourUneOssature: 3, formats: [] });

beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond("supervision.listClients", lireLesClients);
  serveur.repond("fabrique.signatures", lireLesFormats);
});
afterEach(cleanup);

describe("les trois rubriques des lecteurs spécialisés", () => {
  it("lues et vides : chacune dit qu'il n'y a rien", async () => {
    monterLaRoute(Route);
    for (const vide of [RECETTES, EXEMPLES, DERIVES])
      expect(await screen.findByText(vide)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["fabrique.recettes", async () => [], [RECETTES]],
    ["fabrique.signatures", lireLesFormats, [EXEMPLES]],
    ["fabrique.derives", async () => [], [DERIVES]],
    ["supervision.listClients", lireLesClients, [RECETTES, EXEMPLES, DERIVES]],
  ] as const)(
    "%s en échec : aucun vide affirmé, et on peut réessayer",
    async (methode, guerie, vides) => {
      serveur.tombe(methode);
      monterLaRoute(Route);
      await laisserLire();
      for (const vide of vides) expect(screen.queryByText(vide)).toBeNull();
      await laPanneSeDitEtSeReprend(methode, guerie);
      for (const vide of vides) expect(screen.getByText(vide)).toBeTruthy();
    },
  );
});
