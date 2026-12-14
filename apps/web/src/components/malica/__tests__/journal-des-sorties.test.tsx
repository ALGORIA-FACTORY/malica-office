// @vitest-environment jsdom
/**
 * Le journal des sorties d'un dossier (13 décembre 2026) : chaque sortie dit sa référence, sa
 * nature, ses pièces et ses duplicatas, qui et quand ; un dossier sans sortie le dit.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const sorties = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ supervision: { sorties } }),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars?.["count"] !== undefined ? `${cle}:${String(vars["count"])}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { JournalDesSorties } from "../journal-des-sorties";

afterEach(cleanup);

function monter() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <JournalDesSorties cabinetId="c" clientId="k" onFermer={() => {}} />
    </QueryClientProvider>,
  );
}

describe("le journal des sorties", () => {
  it("dit chaque sortie : référence, nature, pièces, duplicatas, qui", async () => {
    sorties.mockResolvedValue([
      {
        id: "2",
        reference: "S-0002",
        nature: "impression",
        pieces: 3,
        duplicatas: 1,
        pages: 5,
        octets: 1000,
        parNom: "Nour",
        le: "2026-12-13T10:02:00.000Z",
      },
      {
        id: "1",
        reference: "S-0001",
        nature: "telechargement",
        pieces: 1,
        duplicatas: 0,
        pages: null,
        octets: 2000,
        parNom: "Sami",
        le: "2026-12-12T08:40:00.000Z",
      },
    ]);
    monter();
    await screen.findByText("S-0002");
    expect(sorties).toHaveBeenCalledWith("c", "k");
    const lignes = screen.getAllByRole("listitem").map((l) => l.textContent ?? "");
    expect(lignes[0]).toContain("cab.biblio.sortie.impression");
    expect(lignes[0]).toContain("cab.biblio.sortie.pieces:3");
    expect(lignes[0]).toContain("cab.biblio.sortie.duplicatas:1");
    expect(lignes[0]).toContain("Nour");
    expect(lignes[1]).toContain("S-0001");
    expect(lignes[1]).toContain("cab.biblio.sortie.telechargement");
    expect(lignes[1]).not.toContain("cab.biblio.sortie.duplicatas");
  });

  it("dit qu'un dossier n'a pas encore de sortie", async () => {
    sorties.mockResolvedValue([]);
    monter();
    await screen.findByText("cab.biblio.sortie.vide");
  });
});
