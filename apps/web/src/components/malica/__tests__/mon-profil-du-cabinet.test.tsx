// @vitest-environment jsdom
/**
 * Mon profil, premier onglet des Réglages de l'espace comptabilité : une liste dont chaque geste
 * ouvre son réglage dans une fenêtre — le nom, les alertes, la langue, l'apparence.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ setLocale: vi.fn(), choisir: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k, locale: "fr", setLocale: api.setLocale }),
  LOCALES: ["fr", "en", "ar"],
  LOCALE_NAMES: { fr: "Français", en: "English", ar: "العربية" },
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "compta", name: "Compta Test" } }),
}));
vi.mock("@/components/malica/apparence", () => ({
  useApparence: () => ({ apparence: "systeme", choisir: api.choisir }),
}));
vi.mock("@/components/malica/mon-nom", () => ({
  MonNom: () => <div data-testid="mon-nom" />,
}));
vi.mock("@/components/malica/mes-alertes", () => ({
  MesAlertes: () => <div data-testid="mes-alertes" />,
}));
vi.mock("@/components/malica/entete-des-reglages", () => ({
  EnteteDesReglages: () => <h1>cab.nav.settings</h1>,
}));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({ data: { role: "expert", plateforme: false, droits: [] } }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: {
      monProfil: async () => ({ prenom: "Leïla", nom: "Ben Salah", display_name: null }),
      mesAlertes: async () => ({ cadence: "matin", fuseau: "Africa/Tunis" }),
    },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.profil";

afterEach(cleanup);

describe("Mon profil", () => {
  it("ouvre chaque réglage dans une fenêtre : nom, alertes, langue, apparence", async () => {
    const Component = Route.options.component!;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Component />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Leïla Ben Salah")).toBeTruthy();
    expect(await screen.findByText("cab.alertes.cadence.matin")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "cab.profil.modifier" }));
    expect(screen.getByTestId("mon-nom")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "common.fermer" }));

    fireEvent.click(screen.getByRole("button", { name: "cab.profil.choisir" }));
    expect(screen.getByTestId("mes-alertes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "common.fermer" }));

    const [langue, apparence] = screen.getAllByRole("button", { name: "cab.profil.changer" });
    fireEvent.click(langue!);
    expect(screen.getByRole("button", { name: "Français" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "العربية" }));
    expect(api.setLocale).toHaveBeenCalledWith("ar");
    fireEvent.click(screen.getByRole("button", { name: "common.fermer" }));

    fireEvent.click(apparence!);
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.apparence.ink" }));
    expect(api.choisir).toHaveBeenCalledWith("ink");
  });
});
