// @vitest-environment jsdom
/**
 * Mes alertes : lues en base, réglées d'un geste, rien à enregistrer tant que rien ne change,
 * et le refus de la base (un fuseau inconnu) dit à l'écran sans perdre la saisie.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ lire: vi.fn(), regler: vi.fn() }));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (k: string) => k, locale: "fr" }) }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ identity: { mesAlertes: api.lire, reglerMesAlertes: api.regler } }),
}));

import contrat from "../../../../../../contrat/rpc.json?raw";
import { MesAlertes } from "../mes-alertes";

const LUES = {
  cadence: "echeance",
  push: true,
  email: true,
  silenceDe: "21:00",
  silenceA: "07:00",
  fuseau: "Africa/Tunis",
};

function monter() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MesAlertes />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.lire.mockResolvedValue(LUES);
});
afterEach(cleanup);

describe("mes alertes", () => {
  it("rien à enregistrer tant que rien ne change, puis enregistre la cadence et le canal", async () => {
    api.regler.mockImplementation(async (a: unknown) => a);
    monter();
    const bouton = await screen.findByRole("button", { name: "cab.alertes.enregistrer" });
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "cab.alertes.cadence.matin" }));
    fireEvent.click(screen.getByRole("switch", { name: "cab.alertes.email" }));
    fireEvent.click(screen.getByRole("button", { name: "cab.alertes.enregistrer" }));
    await waitFor(() =>
      expect(api.regler).toHaveBeenCalledWith({ ...LUES, cadence: "matin", email: false }),
    );
  });

  it("n'offre pas de notification sur le téléphone tant que rien ne peut en recevoir", async () => {
    // Un avis poussé va à un appareil inscrit. Le contrat n'a aucune porte pour en inscrire
    // un : aucun ne partirait. Le jour où elle existe, cette épreuve tombe, et le réglage revient.
    expect(contrat).not.toMatch(/push|appareil|device/i);
    monter();
    const reglages = await screen.findAllByRole("switch");
    expect(reglages.map((r) => r.getAttribute("aria-label"))).toEqual(["cab.alertes.email"]);
  });

  it("dit le refus de la base et garde la saisie", async () => {
    api.regler.mockRejectedValue(new Error("refus.alertes.fuseau_inconnu"));
    monter();
    const fuseau = (await screen.findByDisplayValue("Africa/Tunis")) as HTMLInputElement;
    fireEvent.change(fuseau, { target: { value: "Mars/Olympe" } });
    fireEvent.click(screen.getByRole("button", { name: "cab.alertes.enregistrer" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(fuseau.value).toBe("Mars/Olympe");
  });
});
