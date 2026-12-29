// @vitest-environment jsdom
/**
 * La cloche de la comptabilité : un avis d'un autre jour porte son jour, pas seulement son
 * heure ; des notifications non lues par l'écran ne se disent pas « aucune notification ».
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

import { ClocheDuCabinet } from "@/components/malica/cloche-du-cabinet";

import {
  CABINET,
  clientDEssai,
  laPanneSeDitEtSeReprend,
  laisserLire,
  monter,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const AUCUNE = "Aucune notification pour l’instant.";
const CLIENTS = [clientDEssai("c1", "Atelier Samia")];
const avisDu = (instant: string) => async () => [
  {
    id: "n1",
    tenantId: "c1",
    kind: "piece.partagee",
    payload: {},
    readAt: null,
    createdAt: instant,
  },
];

const ouvrir = async () => {
  monter(<ClocheDuCabinet cabinetId={CABINET.id} clients={CLIENTS} actif={false} />);
  await laisserLire();
  fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
};
const lireLAvis = () => screen.getByRole("listitem").textContent ?? "";

beforeEach(() => {
  serveur.remettreANeuf();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T12:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("la cloche de la comptabilité", () => {
  it("un avis du jour donne son heure", async () => {
    serveur.repond("collab.notifications", avisDu("2026-11-10T10:32:00Z"));
    await ouvrir();
    expect(lireLAvis()).toMatch(/\d{2}:32/);
  });

  it("un avis de trois jours donne aussi son jour", async () => {
    serveur.repond("collab.notifications", avisDu("2026-11-07T10:32:00Z"));
    await ouvrir();
    expect(lireLAvis()).toMatch(/(^|\D)0?7(\D|$)|\bsam(edi|\.)|il y a 3 jours/i);
  });

  it("lue et vide, elle dit qu'il n'y a aucune notification", async () => {
    await ouvrir();
    expect(screen.getByText(AUCUNE)).toBeTruthy();
  });

  it("en échec, elle le dit et se reprend", async () => {
    serveur.tombe("collab.notifications");
    await ouvrir();
    expect(screen.queryByText(AUCUNE)).toBeNull();
    await laPanneSeDitEtSeReprend("collab.notifications", async () => []);
    expect(screen.getByText(AUCUNE)).toBeTruthy();
  });
});
