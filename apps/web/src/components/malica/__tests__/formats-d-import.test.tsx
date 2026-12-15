// @vitest-environment jsdom
/**
 * Le format d'import du logiciel : l'équipe décrit ses colonnes d'écritures et, si son logiciel
 * importe des tiers, les colonnes de ses contacts (rien de supposé pour Sage). Les champs d'un
 * contact sont ceux que la base marque comme tels.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const exports = vi.hoisted(() => ({
  formatsDImport: vi.fn(),
  champsDImport: vi.fn(),
  enregistrerFormatDImport: vi.fn(),
  archiverFormatDImport: vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ exports }) }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { FormatsDImport } from "../formats-d-import";

beforeEach(() => {
  Object.values(exports).forEach((f) => f.mockReset());
  exports.formatsDImport.mockResolvedValue([]);
  exports.champsDImport.mockResolvedValue([
    { code: "compte", niveau: "ligne", contacts: true, libelle: "Compte" },
    { code: "debit", niveau: "ligne", contacts: false, libelle: "Débit" },
    { code: "tiers_num", niveau: "ligne", contacts: true, libelle: "Numéro du tiers" },
  ]);
  exports.enregistrerFormatDImport.mockResolvedValue("f1");
});
afterEach(cleanup);

function choisir(etiquette: string, valeur: string) {
  fireEvent.change(screen.getByRole("combobox", { name: etiquette }), {
    target: { value: valeur },
  });
}

describe("le format d'import", () => {
  it("décrit les colonnes des contacts, avec les seuls champs du tiers", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <FormatsDImport cabinetId="c" onFermer={() => undefined} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "cab.formats.nouveau" }));
    fireEvent.change(screen.getByRole("textbox", { name: "cab.formats.libelle" }), {
      target: { value: "Sage 100" },
    });
    choisir("cab.formats.logiciel", "sage");
    choisir("cab.formats.separateur", ";");
    choisir("cab.formats.decimale", ",");
    choisir("cab.formats.formatDate", "JJMMAAAA");

    const ecritures = screen.getByRole("group", { name: "cab.formats.colonnes" });
    fireEvent.click(within(ecritures).getByRole("button", { name: "cab.formats.colonne.ajouter" }));
    fireEvent.click(within(ecritures).getByRole("button", { name: "cab.formats.colonne.ajouter" }));
    const [compte, debit] = within(ecritures).getAllByRole("combobox");
    await waitFor(() => expect(within(compte!).getAllByRole("option")).toHaveLength(4));
    fireEvent.change(compte!, { target: { value: "compte" } });
    fireEvent.change(debit!, { target: { value: "debit" } });

    const contacts = screen.getByRole("group", { name: "cab.formats.contacts" });
    fireEvent.click(within(contacts).getByRole("button", { name: "cab.formats.contacts.ajouter" }));
    const champ = within(contacts).getByRole("combobox");
    expect(
      within(champ)
        .getAllByRole("option")
        .map((o) => (o as HTMLOptionElement).value),
    ).toEqual(["", "compte", "tiers_num"]);
    fireEvent.change(champ, { target: { value: "tiers_num" } });

    fireEvent.click(screen.getByRole("button", { name: "cab.formats.enregistrer" }));
    await waitFor(() => expect(exports.enregistrerFormatDImport).toHaveBeenCalled());
    const [, format] = exports.enregistrerFormatDImport.mock.calls[0]!;
    expect(format.colonnesDesContacts).toEqual([{ entete: "", champ: "tiers_num" }]);
    expect(format.colonnes).toHaveLength(2);
  });
});
