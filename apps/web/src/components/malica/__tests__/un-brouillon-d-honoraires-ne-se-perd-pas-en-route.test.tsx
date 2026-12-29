// @vitest-environment jsdom
/**
 * Un brouillon d'honoraires modifié ne se quitte pas en silence.
 *
 * L'écran vit ici dans un vrai routeur (en mémoire) : c'est lui qui part ou qui
 * retient. Non enregistrées, les lignes saisies n'existent qu'à l'écran ; la
 * flèche de retour et le menu demandent donc avant de les abandonner. Un
 * brouillon intact, lui, se quitte librement.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import type { AnyRoute } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "pack", currency: "TND" } }),
  useMalicaPanel: vi.fn(),
}));

const BROUILLON = {
  id: "f1",
  tenantId: "cabinet",
  clientTenantId: "pme-1",
  clientName: "Atelier Samia",
  mandatId: null,
  numero: null,
  periodeDu: "2026-11-01",
  periodeAu: "2026-11-30",
  statut: "brouillon",
  tauxTvaCode: "TVA_ESSAI",
  tauxTva: "0.1900",
  totalHt: "600.000",
  totalTva: "114.000",
  droitsFixes: "0.000",
  droitsLibelle: null,
  totalTtc: "714.000",
  encaisse: "0.000",
  devise: "TND",
  emiseLe: null,
  echeanceLe: null,
  payeeLe: null,
  annuleeLe: null,
  avoirDe: null,
  createdAt: "2026-12-03T00:00:00.000Z",
  cabinet: { name: "Cabinet d'essai", legalId: null },
  client: { name: "Atelier Samia", legalId: null },
  mandat: null,
  lignes: [
    {
      id: "l1",
      ordre: 1,
      libelle: "Forfait d'essai",
      quantite: "1.000",
      prixUnitaire: "600.000",
      montantHt: "600.000",
    },
  ],
  encaissements: [],
  mentions: [],
};

const vide = async () => [];
const depot = (m: Record<string, unknown>) => new Proxy(m, { get: (c, n: string) => c[n] ?? vide });
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {
        honoraires: depot({ notesOuvertes: async () => true, facture: async () => BROUILLON }),
        referential: depot({ activePack: async () => null }),
      } as Record<string, unknown>,
      { get: (c, n: string) => c[n] ?? depot({}) },
    ),
}));

import { Route as RouteFacture } from "@/routes/_authenticated/cabinet.facture.$factureId";

/** L'arbre de l'application, réduit au chemin de la note et à la page où mène la flèche. */
async function ouvrir() {
  const racine = createRootRoute({ component: Outlet });
  const connecte = createRoute({ id: "_authenticated", getParentRoute: () => racine });
  const cabinet = createRoute({ path: "/cabinet", getParentRoute: () => connecte });
  const honoraires = createRoute({
    path: "/honoraires",
    getParentRoute: () => cabinet,
    component: () => <p>page des honoraires</p>,
  });
  const facture = (RouteFacture as unknown as AnyRoute).update({
    id: "/facture/$factureId",
    path: "/facture/$factureId",
    getParentRoute: () => cabinet,
  } as never);
  const router = createRouter({
    routeTree: racine.addChildren([
      connecte.addChildren([cabinet.addChildren([honoraires, facture as never])]),
    ]),
    history: createMemoryHistory({ initialEntries: ["/cabinet/facture/f1"] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  const intitule = await screen.findByLabelText("cab.hono.col.prestation");
  return {
    intitule,
    ou: () => router.state.location.pathname,
    parLaFleche: () =>
      act(async () => {
        fireEvent.click(screen.getByLabelText("cab.hono.facture.retour"));
      }),
    parLeMenu: () =>
      act(async () => {
        // Retenue, la navigation peut rester en attente de la réponse : on ne l'attend pas.
        void router.navigate({ to: "/cabinet/honoraires" } as never);
      }),
  };
}

beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn());
  // Une boîte du navigateur vaudrait question : la personne y répond « non ».
  vi.stubGlobal(
    "confirm",
    vi.fn(() => false),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("quitter un brouillon d'honoraires", () => {
  it("intact, il se quitte librement", async () => {
    const page = await ouvrir();
    await page.parLaFleche();
    expect(await screen.findByText("page des honoraires")).toBeTruthy();
    expect(page.ou()).toBe("/cabinet/honoraires");
  });

  it.each(["parLaFleche", "parLeMenu"] as const)(
    "modifié, il ne se quitte pas sans demander (%s)",
    async (sortie) => {
      const page = await ouvrir();
      fireEvent.change(page.intitule, { target: { value: "Mission de conseil" } });
      expect(screen.getByText("cab.hono.facture.nonEnregistre")).toBeTruthy();
      await page[sortie]();
      expect(screen.queryByText("page des honoraires")).toBeNull();
      expect(page.ou()).toBe("/cabinet/facture/f1");
      expect(screen.getByDisplayValue("Mission de conseil")).toBeTruthy();
    },
  );
});
