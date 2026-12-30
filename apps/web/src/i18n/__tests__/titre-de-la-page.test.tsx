// @vitest-environment jsdom
/**
 * Le titre de l'onglet suit la page et la langue. Le routeur, le fournisseur de
 * traductions et les dictionnaires sont les vrais.
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  HeadContent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createElement, Fragment } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { LOCALES, MESSAGES } from "@malica/socle/messages";

import { I18nProvider, useI18n, type Locale } from "@/i18n";
import { chargerLesEspaces, libelleHorsArbre } from "@/i18n/dictionnaires";
import { titreDeLaPage, useTitreDeLaPage } from "../titre-de-la-page";

let choisir: (l: Locale) => void;

function Titre() {
  choisir = useI18n().setLocale;
  useTitreDeLaPage();
  return null;
}

async function ouvrir(chemin: string) {
  const racine = createRootRoute({
    head: ({ matches }) => ({ meta: [{ title: titreDeLaPage(matches, libelleHorsArbre) }] }),
    component: () =>
      createElement(
        Fragment,
        null,
        createPortal(createElement(HeadContent), document.head),
        createElement(I18nProvider, null, createElement(Titre), createElement(Outlet)),
      ),
  });
  const dossier = createRoute({
    getParentRoute: () => racine,
    path: "/dossier",
    staticData: { titre: "pme.nav.home" },
  });
  const routeur = createRouter({
    history: createMemoryHistory({ initialEntries: [chemin] }),
    routeTree: racine.addChildren([
      dossier.addChildren([
        createRoute({
          getParentRoute: () => dossier,
          path: "/tva",
          staticData: { titre: "pme.tva.titre" },
        }),
        createRoute({ getParentRoute: () => dossier, path: "/sans-titre" }),
      ]),
      createRoute({ getParentRoute: () => racine, path: "/nu" }),
    ]),
  });
  await act(async () => {
    render(createElement(RouterProvider, { router: routeur } as never));
  });
  return (to: string) => act(async () => routeur.navigate({ to } as never));
}

beforeAll(async () => {
  await Promise.all(LOCALES.map((l) => chargerLesEspaces(l)));
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("le titre de l'onglet", () => {
  it("suit la langue choisie, puis chaque page ouverte ensuite", async () => {
    const aller = await ouvrir("/dossier");
    expect(document.title).toBe("Société — Malica Office");
    act(() => choisir("ar"));
    await waitFor(() => expect(document.title).toBe("الشركة — Malica Office"));
    await aller("/dossier/tva");
    expect(document.title).toBe("الأداء على القيمة المضافة — Malica Office");
    await aller("/dossier");
    expect(document.title).toBe("الشركة — Malica Office");
    act(() => choisir("en"));
    await waitFor(() => expect(document.title).toBe("Company — Malica Office"));
    expect(document.head.querySelectorAll("title")).toHaveLength(1);
  });

  it("garde celui de l'espace sur une page sans titre propre, et la marque seule hors de tout espace", async () => {
    const aller = await ouvrir("/dossier/sans-titre");
    expect(document.title).toBe("Société — Malica Office");
    await aller("/nu");
    expect(document.title).toBe("Malica Office");
  });
});

describe("les vraies pages", () => {
  const SANS_TITRE_PROPRE = [
    // Des enveloppes : elles portent les autres pages.
    "../../routes/__root.tsx",
    "../../routes/_authenticated/route.tsx",
    // Des redirections rendues (`<Navigate>`) : rien ne s'y lit.
    "../../routes/_authenticated/cabinet.mise-en-route.tsx",
    "../../routes/_authenticated/pme.societes.tsx",
  ];

  it("ont toutes un titre, dans les trois langues", async () => {
    const pages = import.meta.glob<{
      Route: { options: { component?: unknown; staticData?: { titre?: string } } };
    }>("../../routes/**/*.tsx");
    const sans: string[] = [];
    let vues = 0;
    for (const [fichier, charger] of Object.entries(pages)) {
      if (SANS_TITRE_PROPRE.includes(fichier)) continue;
      const { options } = (await charger()).Route;
      // Sans composant, l'adresse ne fait que rediriger.
      if (!options.component) continue;
      vues += 1;
      const cle = options.staticData?.titre;
      for (const l of LOCALES)
        if (!cle || !(MESSAGES[l] as Record<string, string>)[cle]?.trim())
          sans.push(`${fichier} (${l})`);
    }
    expect(vues).toBeGreaterThan(50);
    expect(sans).toEqual([]);
  }, 120_000);

  it("ne mettent jamais une valeur dans leur titre : ni client, ni société", async () => {
    const sources = import.meta.glob<string>("../../routes/**/*.tsx", {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const cles = Object.values(sources).flatMap((s) =>
      [...s.matchAll(/staticData: \{ titre: "([^"]+)" \}/g)].map((m) => m[1]!),
    );
    const aTrous = cles.filter((c) =>
      LOCALES.some((l) => (MESSAGES[l] as Record<string, string>)[c]?.includes("{")),
    );
    expect(aTrous).toEqual([]);
  });
});
