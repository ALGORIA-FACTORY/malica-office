// @vitest-environment jsdom
/**
 * « Tout exporter » de la bibliothèque (prototype « parcours organisé », 16 décembre 2026) : un ZIP
 * pour la période, qui porte l'archive de chaque client concerné, chacune inscrite au journal des
 * sorties. Un client sans pièce ce mois-là n'est pas lu.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const documents = vi.hoisted(() => vi.fn());
const archiverUnClient = vi.hoisted(() => vi.fn());
const enregistrerUnFichier = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ supervision: { documents } }),
}));
vi.mock("@/lib/archive-d-un-client", () => ({
  archiverUnClient,
  nomDArchive: (nom: string) => nom,
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({ enregistrerUnFichier }));
vi.mock("@/hooks/use-superposition", () => ({ useSuperposition: () => undefined }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars?.["reference"] ? `${cle}:${String(vars["reference"])}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { ToutExporter } from "../bibliotheque/tout-exporter";

beforeEach(() => {
  documents.mockReset();
  archiverUnClient.mockReset();
  enregistrerUnFichier.mockReset();
});
afterEach(cleanup);

describe("Tout exporter", () => {
  it("un ZIP pour la période, une sortie par client qui a des pièces ce mois-là", async () => {
    documents.mockImplementation(async (_c: string, id: string) => [{ id: `${id}-p1` }]);
    archiverUnClient.mockImplementation(async (_c: string, id: string) => ({
      archive: new Blob([`zip ${id}`]),
      reference: id === "a" ? "S-0001" : "S-0002",
    }));
    enregistrerUnFichier.mockResolvedValue({ chemin: null });
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ToutExporter
          cabinetId="cab"
          lectures={[]}
          mois={["2026-11", "2026-12"]}
          clients={[
            { id: "a", nom: "A", parMois: new Map([["2026-12", 2]]) },
            { id: "b", nom: "B", parMois: new Map([["2026-12", 1]]) },
            { id: "c", nom: "C", parMois: new Map([["2026-11", 4]]) },
          ]}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /cab.biblio.toutExporter/ }));
    fireEvent.click(screen.getByRole("button", { name: /cab.biblio.tout.zip/ }));
    await waitFor(() => expect(enregistrerUnFichier).toHaveBeenCalledTimes(1));
    expect(documents.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ["a", "2026-12"],
      ["b", "2026-12"],
    ]);
    expect(archiverUnClient.mock.calls.map((c) => c[2])).toEqual([["a-p1"], ["b-p1"]]);
    expect(enregistrerUnFichier.mock.calls[0]![1]).toBe("Bibliotheque_2026-12.zip");
    expect(await screen.findByText(/S-0001.*S-0002/)).toBeTruthy();
  });
});
