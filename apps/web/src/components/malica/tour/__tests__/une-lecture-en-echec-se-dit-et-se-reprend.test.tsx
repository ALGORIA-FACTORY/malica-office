// @vitest-environment jsdom
/**
 * Tour › une lecture qui échoue se dit, et se reprend : chaque carte montre une erreur et un bouton
 * « Réessayer », puis se remplit quand la base répond. Chaque section de la tour y passe.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
  localeRangee: () => "fr",
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#lien">{children}</a>,
  createFileRoute: () => (options: unknown) => ({ options }),
}));

/** Les portes lues, et combien de fois : toutes en panne. */
const lues = vi.hoisted(() => new Map<string, number>());
const depot = vi.hoisted(
  () =>
    new Proxy(
      {},
      {
        get: (_c, porte: string) => () => {
          lues.set(porte, (lues.get(porte) ?? 0) + 1);
          return Promise.reject(new Error("panne"));
        },
      },
    ),
);
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => new Proxy({}, { get: () => depot }),
}));
vi.mock("@/lib/capture-du-guide", () => ({
  lireUneCapture: () => Promise.reject(new Error("panne")),
  deposerUneCapture: vi.fn(),
}));

import { FicheDeLaPme } from "../fiche-pme";
import { SECTIONS } from "../sections";

const Fiche = () => (
  <FicheDeLaPme
    pme={
      {
        id: "p-1",
        nom: "Alpha",
        licence_id: "l-1",
        statut: "suspendue",
        lectures_consommees: 1,
        lectures_droit: 10,
        documents: 1,
        offert: null,
      } as unknown as Parameters<typeof FicheDeLaPme>[0]["pme"]
    }
    fermer={() => {}}
  />
);

/** Ces cartes ne lisent rien d'elles-mêmes à l'ouverture. */
const SANS_LECTURE = new Set(["LeSupport", "PublierLaFiscalite"]);

afterEach(() => {
  cleanup();
  lues.clear();
});

describe("une lecture en échec, dans la tour", () => {
  const cartes = Object.values(SECTIONS).flatMap((s) => [...s.cartes]);
  for (const Carte of [...cartes, Fiche].filter((c) => !SANS_LECTURE.has(c.name)))
    it(`${Carte.name} : l'échec se dit, et « Réessayer » relit`, async () => {
      render(
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <Carte />
        </QueryClientProvider>,
      );
      expect((await screen.findAllByRole("alert", {}, { timeout: 300 })).length).toBeGreaterThan(0);
      const avant = [...lues.values()].reduce((a, n) => a + n, 0);
      fireEvent.click(screen.getAllByRole("button", { name: "common.reessayer" })[0]!);
      await waitFor(() =>
        expect([...lues.values()].reduce((a, n) => a + n, 0)).toBeGreaterThan(avant),
      );
    });
});
