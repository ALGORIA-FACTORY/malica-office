// @vitest-environment jsdom
/**
 * Le compteur « À traiter » du menu de la tour se rend (lot S1b, tâche de couverture b).
 *
 * Le compteur lit `plateforme.a_traiter_resume` : un nombre positif s'affiche avec son libellé
 * accessible ; zéro, une lecture refusée ou pas encore lue n'affichent RIEN (jamais un zéro inventé).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tour = vi.hoisted(() => ({ aTraiterResume: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, p?: Record<string, unknown>) => (p ? `${cle} ${JSON.stringify(p)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { PastilleATraiter } from "../pastille-a-traiter";

function monter() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PastilleATraiter />
    </QueryClientProvider>,
  );
}

describe("la pastille « À traiter » du menu", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);

  it("affiche le nombre de lignes, avec son libellé accessible", async () => {
    tour.aTraiterResume.mockResolvedValue({ n: 7, plus_ancien: null, par_famille: {} });
    const { container } = monter();
    await waitFor(() => expect(container.querySelector("[data-compteur-a-traiter]")).toBeTruthy());
    const p = container.querySelector("[data-compteur-a-traiter]")!;
    expect(p.textContent).toBe("7");
    expect(p.getAttribute("aria-label")).toBe('tour.atraiter.compteur {"count":7}');
  });

  it("à zéro : rien", async () => {
    tour.aTraiterResume.mockResolvedValue({ n: 0, plus_ancien: null, par_famille: {} });
    const { container } = monter();
    await waitFor(() => expect(tour.aTraiterResume).toHaveBeenCalled());
    expect(container.querySelector("[data-compteur-a-traiter]")).toBeNull();
  });

  it("lecture refusée : rien, jamais un zéro inventé", async () => {
    tour.aTraiterResume.mockRejectedValue(new Error("refus.reserve.plateforme"));
    const { container } = monter();
    await waitFor(() => expect(tour.aTraiterResume).toHaveBeenCalled());
    expect(container.querySelector("[data-compteur-a-traiter]")).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
  });
});
