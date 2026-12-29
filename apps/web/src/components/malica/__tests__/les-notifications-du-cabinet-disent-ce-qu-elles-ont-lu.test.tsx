// @vitest-environment jsdom
/**
 * La page des notifications de la comptabilité : une lecture en échec se dit et se reprend, au
 * lieu de « Rien en attente » ; les informations ouvertes sont celles que le bouton compte ; un
 * avis se range au jour de la comptabilité, pas au jour universel.
 */
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

import { Route } from "@/routes/_authenticated/cabinet.notifications";

import {
  clientDEssai,
  laPanneSeDitEtSeReprend,
  laisserLire,
  monterLaRoute,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const RIEN = "Rien en attente";
const AUCUNE = "Aucune notification pour l’instant.";
const RECUE = "Pièce reçue du client.";
const ACCEPTE = "Le dossier a accepté le mandat de la comptabilité.";

const lireLesClients = async () => [clientDEssai("c1", "Atelier Samia")];
const avis = (id: string, kind: string, createdAt: string) => ({
  id,
  tenantId: "c1",
  kind,
  payload: {},
  readAt: null,
  createdAt,
});

const fuseauDuPoste = process.env["TZ"];
beforeAll(() => {
  process.env["TZ"] = "Africa/Tunis";
});
afterAll(() => {
  if (fuseauDuPoste === undefined) delete process.env["TZ"];
  else process.env["TZ"] = fuseauDuPoste;
});
beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond("supervision.listClients", lireLesClients);
  serveur.repond("parametrage.fuseauDuCabinet", async () => ({
    fuseau: "Africa/Tunis",
    defaut: "Africa/Tunis",
    regle: false,
    aujourdhui: "2026-11-04",
  }));
});
afterEach(cleanup);

describe("les notifications de la comptabilité", () => {
  it("lues et vides : rien n'attend", async () => {
    monterLaRoute(Route);
    expect(await screen.findByText(AUCUNE)).toBeTruthy();
    expect(screen.getByText(RIEN)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["supervision.listClients", lireLesClients],
    ["collab.notifications", async () => []],
  ] as const)("%s en échec : la page le dit et se reprend", async (methode, guerie) => {
    serveur.tombe(methode);
    monterLaRoute(Route);
    await laisserLire();
    expect(screen.queryByText("Chargement…")).toBeNull();
    expect(screen.queryByText(RIEN)).toBeNull();
    expect(screen.queryByText(AUCUNE)).toBeNull();
    await laPanneSeDitEtSeReprend(methode, guerie);
    expect(screen.getByText(AUCUNE)).toBeTruthy();
  });

  it("les informations ouvertes sont celles que le bouton compte, sans ce qui est à traiter", async () => {
    serveur.repond("collab.notifications", async () => [
      avis("a1", "piece.partagee", "2026-11-04T08:00:00Z"),
      avis("a2", "piece.partagee", "2026-11-04T08:01:00Z"),
      avis("i1", "mandat.accepte", "2026-11-04T08:02:00Z"),
      avis("i2", "mandat.accepte", "2026-11-04T08:03:00Z"),
      avis("i3", "mandat.accepte", "2026-11-03T08:04:00Z"),
    ]);
    monterLaRoute(Route);
    fireEvent.click(await screen.findByRole("button", { name: "Voir les 3 informations" }));
    // Les groupes « À traiter » restent fermés : les lignes ouvertes sont les informations.
    const lignes = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(lignes.filter((l) => l.includes(RECUE))).toEqual([]);
    expect(lignes.filter((l) => l.includes(ACCEPTE))).toHaveLength(3);
  });

  it("un avis arrivé à 0 h 30 se range au jour qui commence", async () => {
    serveur.repond("collab.notifications", async () => [
      avis("i1", "mandat.accepte", "2026-11-03T23:30:00Z"),
      avis("i2", "mandat.accepte", "2026-11-04T09:00:00Z"),
    ]);
    monterLaRoute(Route);
    fireEvent.click(await screen.findByRole("button", { name: "Voir les 2 informations" }));
    expect(screen.getByText(/00:30/)).toBeTruthy();
    expect(screen.getAllByText("Mercredi 4 novembre")).toHaveLength(1);
    expect(screen.queryByText("Mardi 3 novembre")).toBeNull();
  });
});
