// @vitest-environment jsdom
/**
 * Un dossier hors du périmètre se refuse en clair, sans requêtes inutiles
 * (re-test du 4 décembre 2026, N-06).
 *
 * L'assistante qui ouvrait l'adresse d'un dossier qui ne lui est pas confié lisait
 * « Aucune société cliente active. », ce qui est faux (elle en a une). Et l'écran
 * interrogeait quand même le dossier (file, échéances, journal, questions sur les
 * charges), que la base lui refusait. Désormais il dit le refus exact et ne demande
 * rien du dossier tant qu'il n'est pas dans sa liste.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const appels = vi.hoisted(() => ({
  queue: vi.fn(async () => []),
  echeances: vi.fn(async () => []),
  journal: vi.fn(async () => []),
  questions: vi.fn(async () => []),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ clientId: "sotumag" }),
    useSearch: () => ({}),
  }),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "TN", currency: "TND" } }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/components/malica/dossier-courant", () => ({ ecrireDossierCourant: vi.fn() }));

const vide = async () => [];
const depot = (methodes: Record<string, unknown>) =>
  new Proxy(methodes, { get: (cible, nom: string) => cible[nom] ?? vide });
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {
        supervision: depot({
          // La seule cliente confiée à l'assistante.
          listClients: async () => [
            { tenantId: "zitouna", name: "Atelier Zitouna", currency: "TND", jurisdiction: "TN" },
          ],
          queue: appels.queue,
          journalDuMandat: appels.journal,
        }),
        collab: depot({ echeances: appels.echeances }),
        charges: depot({ questions: appels.questions }),
        parametrage: depot({ fuseauDuCabinet: async () => null }),
      } as Record<string, unknown>,
      { get: (cible, nom: string) => cible[nom] ?? depot({}) },
    ),
}));

import { Route } from "@/routes/_authenticated/cabinet.dossier.$clientId";

const Page = (Route as unknown as { options: { component: () => ReactNode } }).options.component;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("un dossier hors du périmètre", () => {
  it("se refuse en clair, et l'écran ne demande rien du dossier", async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Page />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("cab.dos.horsPerimetre")).toBeTruthy();
    expect(screen.queryByText("cab.clients.empty")).toBeNull();
    for (const appel of Object.values(appels)) expect(appel).not.toHaveBeenCalled();
  });
});
