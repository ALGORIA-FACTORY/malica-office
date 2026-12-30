// @vitest-environment jsdom
/**
 * À quoi sert le véhicule d'un achat : la question ne s'affiche que sous sa réserve, ses réponses
 * viennent de la base, dans la langue, et un clic répond puis relit. Un refus se dit.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "ar" }) }));
vi.mock("@/components/malica/aide", () => ({ Aide: () => null }));
const api = vi.hoisted(() => ({ direLUsageDuVehicule: vi.fn(), usagesDuVehicule: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ office: api }) }));

import { VehiculeADire } from "../vehicule-a-dire";

const monter = (reserves: Array<{ code: string }>) => {
  api.usagesDuVehicule.mockResolvedValue([
    { code: "utilitaire", libelle: "Utilitaire" },
    { code: "tourisme", libelle: "Voiture de tourisme" },
  ]);
  const onDit = vi.fn(async () => undefined);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <VehiculeADire
        pieceId="p1"
        proposition={
          { ok: true, proposition: { lignes: [] }, reserves } as unknown as PropositionDePiece
        }
        onDit={onDit}
      />
    </QueryClientProvider>,
  );
  return onDit;
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("l'usage du véhicule", () => {
  it("sans la réserve, rien ne se demande et rien ne se lit", () => {
    monter([{ code: "timbre_a_qualifier" }]);
    expect(screen.queryByText("cab.vehicule.titre")).toBeNull();
    expect(api.usagesDuVehicule).not.toHaveBeenCalled();
  });

  it("sous la réserve : un clic répond puis relit la proposition", async () => {
    api.direLUsageDuVehicule.mockResolvedValue({ ok: true });
    const onDit = monter([{ code: "vehicule_a_dire" }]);
    fireEvent.click(await screen.findByRole("button", { name: "Utilitaire" }));
    await waitFor(() => expect(onDit).toHaveBeenCalled());
    expect(api.usagesDuVehicule).toHaveBeenCalledWith("ar");
    expect(api.direLUsageDuVehicule).toHaveBeenCalledWith("p1", "utilitaire");
  });

  it("une réponse refusée se dit, et la question reste", async () => {
    api.direLUsageDuVehicule.mockRejectedValue(new Error("refus"));
    const onDit = monter([{ code: "vehicule_a_dire" }]);
    fireEvent.click(await screen.findByRole("button", { name: "Utilitaire" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(onDit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Voiture de tourisme" })).toBeTruthy();
  });
});
