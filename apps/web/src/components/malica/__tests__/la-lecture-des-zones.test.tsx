// @vitest-environment jsdom
/**
 * La carte « Lecture des zones par l'IA » de la tour (décision du 10 décembre 2026 : « quel que
 * soit le modèle, géré par la tour, plug and play »). L'écran montre ce que la base rend — chaque
 * maillon, chaque fournisseur branché (le NOM de sa clé, jamais une clé), les dernières pannes —
 * et transmet les réglages tels quels. Il ne décide rien : la base refuse.
 */
import type { EtatDesZones } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));

const VERTEX =
  "https://aiplatform.eu.rep.googleapis.com/v1/projects/malica-lecture/locations/eu/publishers/google/models/{modele}:generateContent";

const ETAT: EtatDesZones = {
  maillons: [
    {
      rang: 1,
      fournisseur: "anthropic",
      modele: "claude-haiku-5-5",
      periode: "mois",
      plafond: 500,
      depense: 12.5,
      epuise: false,
      motif: "Ce qui tournait",
      decide_le: "2026-12-10T00:00:00.000Z",
      protocole: "anthropic",
      url: "https://api.anthropic.com/v1/messages",
      acces: "cle",
    },
    {
      rang: 2,
      fournisseur: "deepseek",
      modele: "deepseek-flash",
      periode: "mois",
      plafond: 20,
      depense: 20,
      epuise: true,
      motif: "Ce qui tournait",
      decide_le: "2026-12-10T00:00:00.000Z",
      protocole: "openai",
      url: "https://api.deepseek.com/chat/completions",
      acces: "cle",
    },
  ],
  fournisseurs: [
    {
      fournisseur: "anthropic",
      protocole: "anthropic",
      url: "https://api.anthropic.com/v1/messages",
      acces: "cle",
      cle_env: "ANTHROPIC_API_KEY",
      delai_ms: 90000,
      motif: "x",
      decide_le: "2026-12-10T00:00:00.000Z",
    },
    {
      fournisseur: "vertex-eu",
      protocole: "gemini",
      url: VERTEX,
      acces: "gcp",
      cle_env: null,
      delai_ms: 90000,
      motif: "x",
      decide_le: "2026-12-10T00:00:00.000Z",
    },
  ],
  modeles: [
    { fournisseur: "anthropic", modele: "claude-haiku-5-5", prix_entree: 0.1, prix_sortie: 0.5 },
    { fournisseur: "deepseek", modele: "deepseek-flash", prix_entree: 0.3, prix_sortie: 1.2 },
    {
      fournisseur: "vertex-eu",
      modele: "gemini-3.5-flash-lite",
      prix_entree: 0.33,
      prix_sortie: 2.75,
    },
  ],
  pannes: [{ le: "2026-12-10T09:00:00.000Z", modele: "deepseek-flash", erreur: "DeepSeek 503" }],
};

const reglerZones = vi.fn(async () => ({}));
const reglerFournisseurIa = vi.fn(async () => ({}));
const enAttente = () => new Promise(() => undefined);

vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    tour: new Proxy(
      { zones: async () => ETAT, reglerZones, reglerFournisseurIa } as Record<string, unknown>,
      { get: (cible, nom: string) => cible[nom] ?? enAttente },
    ),
  }),
}));

import { LaLectureDesZones } from "../tour/lecture-des-zones";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function carte() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LaLectureDesZones />
    </QueryClientProvider>,
  );
  return waitFor(() => {
    const el = document.querySelector<HTMLElement>("[data-lecture-des-zones]");
    if (!el?.querySelector("[data-maillon='2']")) throw new Error("carte incomplète");
    return el;
  });
}

describe("la carte de la lecture des zones", () => {
  it("dit chaque maillon, chaque fournisseur (le nom de sa clé, jamais une clé) et les pannes", async () => {
    const c = await carte();
    expect(c.querySelector("[data-maillon='1']")!.textContent).toContain("claude-haiku-5-5");
    expect(c.querySelector("[data-maillon='2']")!.textContent).toContain("tour.designation.epuise");
    const anthropic = c.querySelector("[data-fournisseur='anthropic']")!.textContent!;
    expect(anthropic).toContain("ANTHROPIC_API_KEY");
    const vertex = c.querySelector("[data-fournisseur='vertex-eu']")!.textContent!;
    expect(vertex).toContain("tour.zones.acces.gcp");
    expect(vertex).toContain(VERTEX);
    expect(c.textContent).toContain("DeepSeek 503");
  });

  it("met Gemini en repli : le fournisseur et le modèle choisis partent tels quels", async () => {
    const c = await carte();
    const repli = within(c.querySelector<HTMLElement>("[data-maillon='2']")!);
    fireEvent.change(repli.getByLabelText("tour.zones.modele"), {
      target: { value: "vertex-eu|gemini-3.5-flash-lite" },
    });
    fireEvent.change(repli.getByLabelText("tour.designation.plafond"), { target: { value: "5" } });
    const bouton = repli.getByText("tour.enregistrer") as HTMLButtonElement;
    expect(bouton.disabled).toBe(true);
    fireEvent.change(repli.getByLabelText("common.motif"), { target: { value: "Gemini mesuré" } });
    fireEvent.click(bouton);
    await waitFor(() => expect(reglerZones).toHaveBeenCalled());
    expect(reglerZones).toHaveBeenCalledWith(
      2,
      "vertex-eu",
      "gemini-3.5-flash-lite",
      "mois",
      "5",
      "Gemini mesuré",
    );
  });

  it("branche un fournisseur : un code connu se préremplit ; la clé se nomme, en millisecondes le délai", async () => {
    const c = await carte();
    const b = within(c.querySelector<HTMLElement>("[data-brancher-un-fournisseur]")!);
    fireEvent.change(b.getByLabelText("tour.zones.code"), { target: { value: "anthropic" } });
    await waitFor(() =>
      expect((b.getByLabelText("tour.zones.cleEnv") as HTMLInputElement).value).toBe(
        "ANTHROPIC_API_KEY",
      ),
    );
    fireEvent.change(b.getByLabelText("tour.zones.code"), { target: { value: "mistral" } });
    fireEvent.change(b.getByLabelText("tour.zones.protocole"), { target: { value: "openai" } });
    fireEvent.change(b.getByLabelText("tour.zones.url"), {
      target: { value: "https://api.mistral.ai/v1/chat/completions" },
    });
    fireEvent.change(b.getByLabelText("tour.zones.cleEnv"), {
      target: { value: "IA_MISTRAL_API_KEY" },
    });
    fireEvent.change(b.getByLabelText("tour.zones.delai"), { target: { value: "60" } });
    fireEvent.change(b.getByLabelText("common.motif"), { target: { value: "Essai Mistral" } });
    fireEvent.click(b.getByText("tour.enregistrer"));
    await waitFor(() => expect(reglerFournisseurIa).toHaveBeenCalled());
    expect(reglerFournisseurIa).toHaveBeenCalledWith(
      "mistral",
      "openai",
      "https://api.mistral.ai/v1/chat/completions",
      "cle",
      "IA_MISTRAL_API_KEY",
      60000,
      "Essai Mistral",
    );
  });

  it("l'accès Google ne demande aucune clé", async () => {
    const c = await carte();
    const b = within(c.querySelector<HTMLElement>("[data-brancher-un-fournisseur]")!);
    fireEvent.change(b.getByLabelText("tour.zones.acces"), { target: { value: "gcp" } });
    expect(b.queryByLabelText("tour.zones.cleEnv")).toBeNull();
  });
});
