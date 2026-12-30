// @vitest-environment jsdom
/**
 * La page introuvable parle la langue choisie, et le serveur n'en suppose aucune : il ne dit que
 * « 404 ». `/index` n'est pas un écran : il mène à l'accueil dès la réponse du serveur.
 */
import { act, cleanup, render } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  isRedirect,
  RouterProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { Route } from "@/routes/__root";

async function page() {
  const introuvable = Route.options.notFoundComponent as never;
  const routeur = createRouter({
    routeTree: createRootRoute({ component: () => createElement(introuvable) }),
    history: createMemoryHistory({ initialEntries: ["/perdue"] }),
  });
  await routeur.load();
  return createElement(RouterProvider, { router: routeur } as never);
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("la page introuvable", () => {
  it.each([
    ["fr", "Cette page n'existe pas."],
    ["en", "This page does not exist."],
    ["ar", "هذه الصفحة غير موجودة."],
  ])("se dit en « %s »", async (langue, phrase) => {
    window.localStorage.setItem("malica.locale", langue);
    const contenu = await page();
    let ecran!: HTMLElement;
    await act(async () => {
      ecran = render(contenu).container;
    });
    expect(ecran.textContent).toContain(phrase);
  });

  it("au serveur, aucune langue supposée", async () => {
    window.localStorage.setItem("malica.locale", "ar");
    const html = renderToString(await page());
    expect(html).toContain("404");
    expect(html).not.toContain(INTROUVABLE_EN_FRANCAIS);
  });

  it("/index mène à l'accueil", () => {
    const partir = Route.options.beforeLoad as (o: { location: { pathname: string } }) => void;
    let jete: unknown;
    try {
      partir({ location: { pathname: "/index" } });
    } catch (e) {
      jete = e;
    }
    expect(isRedirect(jete) && jete.options.to).toBe("/");
    expect(() => partir({ location: { pathname: "/pme" } })).not.toThrow();
  });
});

const INTROUVABLE_EN_FRANCAIS = "existe pas";
