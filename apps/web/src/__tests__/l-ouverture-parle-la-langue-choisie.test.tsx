// @vitest-environment jsdom
/** À l'adresse `/index`, la phrase d'ouverture se dit dans la langue choisie. */
import { act, cleanup, render } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { Route } from "@/routes/__root";

async function ouvrirIndex(langue: string) {
  window.localStorage.setItem("malica.locale", langue);
  const introuvable = Route.options.notFoundComponent as never;
  const routeur = createRouter({
    routeTree: createRootRoute({ component: () => createElement(introuvable) }),
    history: createMemoryHistory({ initialEntries: ["/index"] }),
  });
  // La redirection est retenue : on lit l'écran de l'instant qui la précède.
  routeur.navigate = async () => undefined;
  let ecran!: HTMLElement;
  await act(async () => {
    ecran = render(createElement(RouterProvider, { router: routeur } as never)).container;
  });
  return ecran.textContent;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("l'ouverture par /index", () => {
  it.each([
    ["fr", "Ouverture de Malica Office…"],
    ["en", "Opening Malica Office…"],
    ["ar", "جارٍ فتح Malica Office…"],
  ])("se dit en « %s »", async (langue, phrase) => {
    expect(await ouvrirIndex(langue)).toBe(phrase);
  });
});
