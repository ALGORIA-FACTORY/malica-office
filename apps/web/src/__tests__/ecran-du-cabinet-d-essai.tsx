/**
 * Un écran du cabinet monté comme dans l'application : sa route dans un vrai routeur, le
 * cabinet ouvert, le dictionnaire français. Seul le serveur est simulé, par l'épreuve.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Outlet,
  RouterProvider,
  type AnyRoute,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";

import { CabinetProvider } from "@/components/malica/cabinet-context";
import { I18nProvider } from "@/i18n";
import type { Organization } from "@malica/socle/ports/repositories";

const CABINET = { id: "cabinet", name: "Cabinet d'essai", jurisdiction: "TN" } as Organization;

/** Ouvre `adresse` (chemin et recherche) sur l'écran de `route` ; rend le routeur. */
export function ouvrirLEcran(route: unknown, adresse: string) {
  // jsdom ne défile pas ; le routeur le demande à chaque adresse.
  window.scrollTo = () => undefined;
  const racine = createRootRoute({
    component: () => <CabinetProvider org={CABINET} render={() => <Outlet />} />,
  });
  const chemin = adresse.split("?")[0]!;
  const ecran = (route as AnyRoute).update({
    id: chemin,
    path: chemin,
    getParentRoute: () => racine,
  } as never) as AnyRoute;
  const routeur = createRouter({
    routeTree: racine.addChildren([ecran]),
    history: createMemoryHistory({ initialEntries: [adresse] }),
    defaultNotFoundComponent: () => null,
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <RouterProvider router={routeur as never} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return routeur;
}
