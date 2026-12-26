// @vitest-environment jsdom
/**
 * La carte « Lecteur Google » de la tour (maquette approuvée le 26 décembre 2026) : les pages
 * prises sur la limite, ce que Google facture au-delà de sa partie gratuite, et le réglage transmis
 * tel quel. La base décide ; l'écran ne refuse que ce qui n'est pas un nombre.
 */
import type { EtatDuLecteurGoogle } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));

const ETAT: EtatDuLecteurGoogle = {
  en_marche: false,
  pages_par_mois: 1000,
  pages: 123,
  epuise: false,
  mois: "2026-12-01",
  pages_gratuites: 1000,
  prix_mille_usd: 1.5,
  motif: "Livré arrêté",
  decide_le: "2026-12-26T00:00:00.000Z",
};
let etat = ETAT;
const reglerLecteurGoogle = vi.fn(async (en_marche: boolean, pages_par_mois: number) => ({
  ...etat,
  en_marche,
  pages_par_mois,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ tour: { lecteurGoogle: async () => etat, reglerLecteurGoogle } }),
}));

import { LeLecteurGoogle } from "../tour/lecteur-google";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  etat = ETAT;
});

async function carte() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LeLecteurGoogle />
    </QueryClientProvider>,
  );
  return waitFor(() => screen.getByLabelText<HTMLInputElement>("tour.google.limite"));
}
const texte = () => document.body.textContent ?? "";

describe("la carte du lecteur Google", () => {
  it("dit les pages prises, la limite et le mois ; gratuit jusqu'à la limite", async () => {
    const limite = await carte();
    expect(limite.value).toBe("1000");
    expect(texte()).toContain("123");
    expect(texte()).toContain("Décembre 2026");
    expect(texte()).toContain("tour.google.gratuit");
    expect(texte()).not.toContain("tour.google.limiteAtteinte");
    expect(screen.getByRole("radio", { name: "tour.google.arrete" })).toHaveProperty(
      "ariaChecked",
      "true",
    );
  });

  it("au-delà de la partie gratuite, dit le coût le plus haut du mois", async () => {
    fireEvent.change(await carte(), { target: { value: "3 000" } });
    expect(texte()).toContain("tour.google.payant");
    expect(texte()).toContain("3,00");
  });

  it("limite atteinte : le dit, jauge pleine", async () => {
    etat = { ...ETAT, en_marche: true, pages: 0, pages_par_mois: 0, epuise: true };
    await carte();
    expect(texte()).toContain("tour.google.limiteAtteinte");
    expect(screen.getByRole("meter").getAttribute("aria-valuenow")).toBe("100");
  });

  it("transmet le réglage avec son motif, et montre ce que la base a retenu", async () => {
    const limite = await carte();
    const bouton = screen.getByText<HTMLButtonElement>("tour.enregistrer");
    fireEvent.click(screen.getByRole("radio", { name: "tour.google.enMarche" }));
    fireEvent.change(limite, { target: { value: "800" } });
    expect(bouton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Essai" } });
    fireEvent.click(bouton);
    await waitFor(() => expect(texte()).toContain("tour.fait"));
    expect(reglerLecteurGoogle).toHaveBeenCalledWith(true, 800, "Essai");
    expect(texte()).toContain("800");
    fireEvent.change(limite, { target: { value: "mille" } });
    fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Essai" } });
    expect(bouton.disabled).toBe(true);
  });
});
