// @vitest-environment jsdom
/** Les rappels d'adresse, réglés dans la tour : des jours, un plafond, un motif ; la base juge. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const tour = vi.hoisted(() => ({ reglageDeLAdresse: vi.fn(), reglerLAdresse: vi.fn() }));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { LesRappelsDAdresse } from "../rappels-d-adresse";

const REGLAGE = { rappels_jours: [1, 3, 7], comptes_par_jour: 5, decide_le: "2026-12-29" };

async function monter() {
  tour.reglageDeLAdresse.mockResolvedValue(REGLAGE);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LesRappelsDAdresse />
    </QueryClientProvider>,
  );
  const jours = screen.getByLabelText(/tour\.adresse\.jours/) as HTMLInputElement;
  await waitFor(() => expect(jours.value).toBe("1 3 7"));
  return jours;
}
const bouton = () => screen.getByRole("button", { name: "tour.enregistrer" }) as HTMLButtonElement;
const motiver = () =>
  fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Décision" } });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("les rappels d'adresse", () => {
  it("envoie les jours et le plafond saisis, avec le motif", async () => {
    const jours = await monter();
    fireEvent.change(jours, { target: { value: "2, 5  12" } });
    expect(bouton().disabled).toBe(true);
    motiver();
    tour.reglerLAdresse.mockResolvedValue({ ...REGLAGE, rappels_jours: [2, 5, 12] });
    fireEvent.click(bouton());
    expect(await screen.findByText("tour.fait")).toBeTruthy();
    expect(tour.reglerLAdresse).toHaveBeenCalledWith([2, 5, 12], 5, "Décision");
    expect(jours.value).toBe("2 5 12");
  });

  it("vide : aucun rappel ; un mot n'est pas un jour", async () => {
    const jours = await monter();
    motiver();
    fireEvent.change(jours, { target: { value: "demain" } });
    expect(bouton().disabled).toBe(true);
    fireEvent.change(jours, { target: { value: "" } });
    tour.reglerLAdresse.mockResolvedValue({ ...REGLAGE, rappels_jours: [] });
    fireEvent.click(bouton());
    await waitFor(() => expect(tour.reglerLAdresse).toHaveBeenCalledWith([], 5, "Décision"));
  });

  it("le refus de la base se dit", async () => {
    await monter();
    motiver();
    tour.reglerLAdresse.mockRejectedValue(new Error("refus.adresse.reglage"));
    fireEvent.click(bouton());
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
