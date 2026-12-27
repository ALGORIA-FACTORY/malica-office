// @vitest-environment jsdom
/**
 * La carte « IA de secours » de la tour (maquette approuvée le 27 décembre 2026) : les trois IA dans
 * leur ordre, ce qu'elles ont pris, et UN geste qui les règle ensemble. La base décide ; l'écran ne
 * retient que ce qui n'est pas un nombre.
 */
import type { EtatDesSecours, ReglageDUneIaDeSecours } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));

const ETAT: EtatDesSecours = {
  ordre: [
    {
      lecteur: "google",
      modele: "ocr",
      en_marche: true,
      pages_par_mois: 1000,
      pages: 123,
      epuise: false,
      pages_gratuites: 1000,
      prix_mille_usd: 1.5,
    },
    {
      lecteur: "modele",
      fournisseur: "anthropic",
      modele: "claude-haiku-5-5",
      role: "chat",
      en_marche: true,
      plafond: 500,
      depense: 0.07,
      epuise: false,
    },
    {
      lecteur: "modele",
      fournisseur: "deepseek",
      modele: "deepseek-chat",
      role: "chat",
      en_marche: true,
      plafond: 20,
      depense: 20,
      epuise: true,
    },
  ],
  modeles: [
    { fournisseur: "anthropic", modele: "claude-haiku-5-5", role: "chat" },
    { fournisseur: "deepseek", modele: "deepseek-chat", role: "chat" },
    { fournisseur: "vertex-eu", modele: "gemini-3.5-flash-lite", role: "chat" },
  ],
};
const reglerSecours = vi.fn(
  async (_ordre: readonly ReglageDUneIaDeSecours[], _motif: string) => ETAT,
);
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ tour: { secours: async () => ETAT, reglerSecours } }),
}));

import { LesIaDeSecours } from "../tour/ia-de-secours";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function carte() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LesIaDeSecours />
    </QueryClientProvider>,
  );
  await waitFor(() => screen.getAllByRole("heading", { level: 3 }));
}
const noms = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const ligne = (i: number) => within(screen.getAllByRole("listitem")[i]!);
const enregistrer = () => screen.getByText<HTMLButtonElement>("tour.enregistrer");
const motiver = () =>
  fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: " Essai " } });

describe("la carte des IA de secours", () => {
  it("montre les trois dans leur ordre, ce qu'elles ont pris, et celle qui a fini son budget", async () => {
    await carte();
    expect(noms()).toEqual(["Google", "Claude", "DeepSeek"]);
    expect(screen.getAllByRole("meter").map((m) => m.getAttribute("aria-valuenow"))).toEqual([
      "12",
      "0",
      "100",
    ]);
    expect(screen.getAllByText("tour.secours.epuise")).toHaveLength(1);
    expect(ligne(2).getByText("tour.secours.epuise")).toBeTruthy();
  });

  it("change l'ordre, le modèle, le budget et l'arrêt, et règle les trois en un geste", async () => {
    await carte();
    fireEvent.click(screen.getByLabelText('tour.secours.descendre {"nom":"Google"}'));
    expect(noms()).toEqual(["Claude", "Google", "DeepSeek"]);
    fireEvent.change(ligne(0).getByLabelText("tour.secours.budget"), { target: { value: "12,5" } });
    fireEvent.change(ligne(1).getByLabelText("tour.secours.pagesParMois"), {
      target: { value: "1 200" },
    });
    expect(ligne(1).getByText(/tour\.secours\.payant.*0,30/)).toBeTruthy();
    fireEvent.change(ligne(2).getByLabelText("tour.secours.modele"), {
      target: { value: "gemini-3.5-flash-lite|chat" },
    });
    expect(noms()).toEqual(["Claude", "Google", "Gemini"]);
    fireEvent.click(ligne(2).getByRole("radio", { name: "tour.secours.arrete" }));
    expect(enregistrer().disabled).toBe(true);
    motiver();
    fireEvent.click(enregistrer());
    await waitFor(() => screen.getByText("tour.fait"));
    expect(reglerSecours).toHaveBeenCalledWith(
      [
        {
          lecteur: "modele",
          modele: "claude-haiku-5-5",
          role: "chat",
          en_marche: true,
          plafond: "12.5",
        },
        { lecteur: "google", en_marche: true, pages_par_mois: 1200 },
        {
          lecteur: "modele",
          modele: "gemini-3.5-flash-lite",
          role: "chat",
          en_marche: false,
          plafond: "20",
        },
      ],
      "Essai",
    );
    expect(noms()).toEqual(["Google", "Claude", "DeepSeek"]);
  });

  it("la première ne monte pas, la dernière ne descend pas, un budget illisible ne part pas", async () => {
    await carte();
    for (const nom of [
      'tour.secours.monter {"nom":"Google"}',
      'tour.secours.descendre {"nom":"DeepSeek"}',
    ])
      expect(screen.getByLabelText<HTMLButtonElement>(nom).disabled).toBe(true);
    motiver();
    expect(enregistrer().disabled).toBe(false);
    fireEvent.change(ligne(1).getByLabelText("tour.secours.budget"), { target: { value: "dix" } });
    expect(enregistrer().disabled).toBe(true);
  });
});
