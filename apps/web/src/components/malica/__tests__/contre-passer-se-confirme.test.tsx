// @vitest-environment jsdom
/**
 * Contre-passer l'écriture d'une comptabilité précédente se confirme : le premier clic n'inscrit
 * rien dans les livres.
 */
import type { Ecriture } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const contrePasser = vi.hoisted(() => vi.fn(async (_id: string) => "contre-passation"));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, valeurs?: Record<string, string>) =>
      valeurs ? `${cle} ${Object.values(valeurs).join(" | ")}` : cle,
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ office: { contrePasserLEcritureDuConfrere: contrePasser } }),
}));

import { dateEnChiffres, jourLocal } from "@/lib/lisible";

import { EcritureDuConfrere } from "../ecriture-du-confrere";

const ECRITURE = {
  id: "e1",
  pieceId: "p1",
  journal: "ACH",
  dateEcriture: "2026-10-02",
  devise: "TND",
  libelle: "Facture essai",
  status: "booked",
  vivante: true,
  packVersionId: "pack",
  bookedAt: null,
  inscritePar: "Compta Ancienne",
  lines: [],
} as unknown as Ecriture;

afterEach(() => {
  cleanup();
  contrePasser.mockClear();
});

const ouvrir = () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EcritureDuConfrere ecriture={ECRITURE} pieceId="p1" inscritePar="Compta Ancienne" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "cab.confrere.contrePasser" }));
};

it("le premier clic sur « Contre-passer » n'inscrit rien", async () => {
  ouvrir();
  await new Promise((fin) => setTimeout(fin, 20));
  expect(contrePasser.mock.calls).toEqual([]);
});

it("la fenêtre dit le journal, le jour et l'écriture qui reste ; « Annuler » n'inscrit rien", () => {
  ouvrir();
  const fenetre = screen.getByRole("dialog");
  expect(fenetre.textContent).toContain(
    `ACH | ${dateEnChiffres(jourLocal(new Date()), "fr")} | Compta Ancienne`,
  );
  fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(contrePasser.mock.calls).toEqual([]);
});

it("confirmée, elle s'inscrit une fois ; un refus se lit dans la fenêtre", async () => {
  contrePasser.mockRejectedValueOnce(new Error("panne"));
  ouvrir();
  const valider = () => screen.getByRole("button", { name: "cab.confrere.confirmer.valider" });
  fireEvent.click(valider());
  expect(await screen.findByRole("alert")).toBeTruthy();
  fireEvent.click(valider());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(contrePasser.mock.calls).toEqual([["e1"], ["e1"]]);
});
