// @vitest-environment jsdom
/**
 * L'historique des lots (maquette L4) : filtrés par état ; « Tout importé » constate l'import
 * d'un geste ; le lot se retélécharge.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const exports = vi.hoisted(() => ({
  lots: vi.fn(),
  logicielsComptables: vi.fn(),
  confirmerImport: vi.fn(),
  retelechargerLot: vi.fn(),
  contactsDuLot: vi.fn(),
  ecrituresALexporter: vi.fn(),
}));
const enregistrer = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ exports }) }));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({ enregistrerUnFichier: enregistrer }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { HistoriqueDesLots } from "../historique-des-lots";

const lot = (id: string, numero: number, statut: string) => ({
  id,
  numero,
  format: "format_d_import",
  formatDImport: "Odoo · CSV",
  du: "2026-12-01",
  au: "2026-12-31",
  ecritures: 2,
  ids: ["e1", "e2"],
  lignes: 4,
  empreinte: "x",
  nomDeFichier: `lot-${numero}.csv`,
  parNom: "Kamel",
  creeLe: "2026-12-14T10:00:00.000Z",
  statut,
  acceptees: null,
  rejetees: null,
  logiciel: "odoo",
  versionDuPlan: 2,
});

beforeEach(() => {
  Object.values(exports).forEach((f) => f.mockReset());
  enregistrer.mockReset();
  exports.lots.mockResolvedValue([lot("a", 44, "exportee"), lot("b", 43, "confirmee")]);
  exports.logicielsComptables.mockResolvedValue([
    { code: "odoo", libelle: "Odoo", contacts: false },
  ]);
  exports.confirmerImport.mockResolvedValue(undefined);
  exports.retelechargerLot.mockResolvedValue({
    id: "a",
    contenu: "x",
    nomDeFichier: "lot-044.csv",
    typeMime: "text/csv",
    taille: 1,
    lignes: 1,
    empreinte: "x",
  });
});
afterEach(cleanup);

function monter() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <HistoriqueDesLots cabinetId="c" clientId="k" />
    </QueryClientProvider>,
  );
}

describe("l'historique des lots", () => {
  it("filtre par état et constate l'import d'un geste", async () => {
    monter();
    await screen.findByText(/"numero":"044"/);
    expect(screen.getByText(/"numero":"043"/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.historique.aConfirmer" }));
    expect(screen.queryByText(/"numero":"043"/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.historique.toutImporte" }));
    await waitFor(() => expect(exports.confirmerImport).toHaveBeenCalledWith("a", [], null));
  });

  it("le lot se retélécharge", async () => {
    monter();
    await screen.findByText(/"numero":"044"/);
    fireEvent.click(
      screen.getAllByRole("button", { name: /cab\.logiciel\.historique\.telecharger/ })[0]!,
    );
    await waitFor(() => expect(exports.retelechargerLot).toHaveBeenCalledWith("c", "a"));
    await waitFor(() => expect(enregistrer).toHaveBeenCalled());
  });
});
