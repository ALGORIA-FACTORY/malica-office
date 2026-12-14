// @vitest-environment jsdom
/**
 * Mon profil, premier onglet des Réglages de l'espace comptabilité : le nom, la langue et
 * l'apparence se règlent d'un toucher, et la sortie est là.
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
vi.mock("@/components/malica/se-deconnecter", () => ({
  SeDeconnecter: () => <button type="button">app.signout</button>,
}));

import { Route } from "@/routes/_authenticated/cabinet.profil";

afterEach(cleanup);

describe("Mon profil", () => {
  it("règle la langue et l'apparence, montre le nom et la sortie", () => {
    const Component = Route.options.component!;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Component />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("mon-nom")).toBeTruthy();
    expect(screen.getByTestId("mes-alertes")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Français" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "العربية" }));
    expect(api.setLocale).toHaveBeenCalledWith("ar");
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.apparence.ink" }));
    expect(api.choisir).toHaveBeenCalledWith("ink");
    expect(screen.getByRole("button", { name: "app.signout" })).toBeTruthy();
  });
});
