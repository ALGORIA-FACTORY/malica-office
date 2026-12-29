// @vitest-environment jsdom
/**
 * La cloche de la comptabilité : un avis d'un autre jour porte son jour, pas seulement son
 * heure ; des notifications non lues par l'écran ne se disent pas « aucune notification ».
 */
import { useQuery } from "@tanstack/react-query";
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
import { office } from "@/verticals/malica-office/composition";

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
const LISTE = "supervision.listClients";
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

/** La liste des clients vient de la coque, qui la lit. */
function Cloche() {
  const clients = useQuery({
    queryKey: ["cab-clients", CABINET.id],
    queryFn: () => office().supervision.listClients(CABINET.id),
  });
  return <ClocheDuCabinet cabinetId={CABINET.id} clients={clients} actif={false} />;
}

const ouvrir = async () => {
  monter(<Cloche />);
  await laisserLire();
  fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
};
const lireLAvis = () => screen.getByRole("listitem").textContent ?? "";

beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond(LISTE, async () => CLIENTS);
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

  it("tant que ses clients se lisent, elle ne se dit pas vide", async () => {
    serveur.repond(LISTE, () => new Promise(() => {}));
    await ouvrir();
    expect(screen.queryByText(AUCUNE)).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("quand ses clients ne se lisent pas, elle le dit et se reprend", async () => {
    serveur.repond("collab.notifications", avisDu("2026-11-10T10:32:00Z"));
    serveur.tombe(LISTE);
    await ouvrir();
    expect(screen.queryByText(AUCUNE)).toBeNull();
    await laPanneSeDitEtSeReprend(LISTE, async () => CLIENTS);
    expect(lireLAvis()).toContain("Atelier Samia");
  });
});
