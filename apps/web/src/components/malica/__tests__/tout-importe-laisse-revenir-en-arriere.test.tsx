// @vitest-environment jsdom
/**
 * « Tout importé » constate l'import de tout un lot, une fois pour toutes : un toucher par erreur
 * laisse à la personne de quoi revenir, avant que le constat parte ou après.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const exports = vi.hoisted(() => ({ lots: vi.fn(), confirmerImport: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ exports }) }));

import { I18nProvider } from "@/i18n";

import { HistoriqueDesLots } from "../historique-des-lots";

afterEach(cleanup);

it("un premier toucher sur « Tout importé » se rattrape", async () => {
  exports.confirmerImport.mockResolvedValue(undefined);
  exports.lots.mockResolvedValue([
    {
      id: "a",
      numero: 44,
      format: "format_d_import",
      formatDImport: "Odoo · CSV",
      du: "2026-12-01",
      au: "2026-12-31",
      ecritures: 1,
      ids: ["e1"],
      lignes: 2,
      empreinte: "x",
      nomDeFichier: "lot-44.csv",
      parNom: "Kamel",
      creeLe: "2026-12-14T10:00:00.000Z",
      statut: "exportee",
      acceptees: null,
      rejetees: null,
      logiciel: "odoo",
      versionDuPlan: 2,
      contacts: false,
    },
  ]);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <HistoriqueDesLots cabinetId="c" clientId="k" />
      </I18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Tout importé" }));
  // Une confirmation avant l'envoi, ou une annulation après : l'une ou l'autre s'offre.
  await waitFor(() => expect(screen.getByRole("button", { name: /^Annuler/ })).toBeTruthy());
});
