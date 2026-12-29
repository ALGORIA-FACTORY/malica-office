// @vitest-environment jsdom
/**
 * Exporter vers le logiciel (maquette L3) : quoi, la période, le format, puis l'aperçu et ses
 * contrôles ; le lot ne sort que si tout est vert, et « C'est prêt » donne le ZIP.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const exports = vi.hoisted(() => ({
  planDuLogiciel: vi.fn(),
  logicielsComptables: vi.fn(),
  formatsDImport: vi.fn(),
  exercices: vi.fn(),
  constats: vi.fn(),
  ecrituresALexporter: vi.fn(),
  apercuDuLot: vi.fn(),
  genererLot: vi.fn(),
  contactsDuLot: vi.fn(),
}));
const acces = vi.hoisted(() => ({ monAcces: vi.fn() }));
const enregistrer = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ exports, acces }) }));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({ enregistrerUnFichier: enregistrer }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => <a href="/">{children as string}</a>,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { ExporterVersLeLogiciel } from "../exporter-vers-le-logiciel";

const fichier = (nom: string) => ({
  id: nom,
  contenu: "a,b\n",
  nomDeFichier: nom,
  typeMime: "text/csv",
  taille: 4,
  lignes: 1,
  empreinte: "x",
});
const apercuVert = {
  numero: 44,
  logiciel: "odoo",
  ecritures: 1,
  lignes: 2,
  apercu: [
    {
      journal: "BILL",
      date: "2026-12-31",
      reference: "044-0001",
      partenaire: "",
      compte: "601000",
      libelle: "Achats",
      debit: "100.000",
      credit: "",
    },
  ],
  nonRevues: 0,
  contacts: { entete: ["name", "vat", "is_company"], apercu: [["X", "1", "1"]], total: 1 },
  controles: {
    equilibre: true,
    debit: "100.000",
    credit: "100.000",
    codesManquants: 0,
    planAbsent: false,
    autreLogiciel: false,
    uniques: true,
  },
};

const onPlanEtCodes = vi.fn();
const onHistorique = vi.fn();

beforeEach(() => {
  Object.values(exports).forEach((f) => f.mockReset());
  enregistrer.mockReset();
  acces.monAcces.mockResolvedValue({ droits: [] });
  exports.planDuLogiciel.mockResolvedValue({
    mode: "par_client",
    logicielDuPlan: null,
    logiciel: "odoo",
    portee: "k",
    choix: [],
    referentiel: null,
    codes: [],
  });
  exports.logicielsComptables.mockResolvedValue([
    { code: "odoo", libelle: "Odoo", contacts: true },
  ]);
  exports.formatsDImport.mockResolvedValue([
    {
      id: "f1",
      libelle: "Odoo · CSV",
      logiciel: "odoo",
      separateur: ",",
      decimale: ".",
      formatDate: "AAAA-MM-JJ",
      entete: true,
      ecritureUneFois: true,
      colonnes: [],
    },
  ]);
  exports.exercices.mockResolvedValue([]);
  exports.constats.mockResolvedValue({
    nonTransmises: 0,
    aVenir: 0,
    derniereDate: null,
    clotureSaisie: true,
  });
  exports.ecrituresALexporter.mockResolvedValue([
    {
      id: "e1",
      journal: "ACH",
      numero: "ACH-2026-000001",
      date: "2026-12-31",
      libelle: "Achats",
      pieceRef: null,
      montant: "100.000",
      devise: "TND",
      lot: null,
      acceptee: null,
      motif: null,
    },
  ]);
  exports.apercuDuLot.mockResolvedValue(apercuVert);
  exports.genererLot.mockResolvedValue({ ...fichier("lot-044.csv"), numero: 44, lot: "L1" });
  exports.contactsDuLot.mockResolvedValue(fichier("contacts-044.csv"));
});
afterEach(cleanup);

function monter() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ExporterVersLeLogiciel
        cabinetId="c"
        clientId="k"
        onPlanEtCodes={onPlanEtCodes}
        onHistorique={onHistorique}
      />
    </QueryClientProvider>,
  );
}

describe("exporter vers le logiciel", () => {
  it("aperçu vert, puis le lot, ses contacts, et le ZIP", async () => {
    monter();
    const voir = await screen.findByRole("button", { name: /cab\.logiciel\.voirLApercu/ });
    await waitFor(() => expect((voir as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(voir);
    await screen.findByText("601000");
    const sortir = screen.getByRole("button", { name: /cab\.logiciel\.exporterLeLot/ });
    await waitFor(() => expect((sortir as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(sortir);
    await waitFor(() =>
      expect(exports.genererLot).toHaveBeenCalledWith(
        "c",
        "k",
        expect.any(String),
        expect.any(String),
        "format_d_import",
        ["e1"],
        "f1",
        false,
      ),
    );
    expect(exports.contactsDuLot).toHaveBeenCalledWith("c", "L1");
    await screen.findByText("cab.logiciel.sortie.pret");
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.sortie.zip" }));
    await waitFor(() => expect(enregistrer).toHaveBeenCalledWith(expect.any(Blob), "lot-044.zip"));
  });

  it("le logiciel se lit au dernier jour de la période choisie", async () => {
    const auj = new Date();
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const finDuMois = (decalage: number) =>
      iso(new Date(auj.getFullYear(), auj.getMonth() + decalage + 1, 0));
    const precedent = new Intl.DateTimeFormat("fr", { month: "long", year: "numeric" }).format(
      new Date(auj.getFullYear(), auj.getMonth() - 1, 1),
    );
    monter();
    await waitFor(() =>
      expect(exports.planDuLogiciel).toHaveBeenCalledWith("c", "k", finDuMois(0)),
    );
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(precedent, "i") }));
    await waitFor(() =>
      expect(exports.planDuLogiciel).toHaveBeenCalledWith("c", "k", finDuMois(-1)),
    );
  });

  it("Excel : le lot sort en classeur, et ses octets se remettent tels quels", async () => {
    const octets = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff]);
    exports.genererLot.mockResolvedValue({
      ...fichier("lot-044.xlsx"),
      contenu: btoa(String.fromCharCode(...octets)),
      base64: true,
      typeMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      numero: 44,
      lot: "L1",
    });
    exports.logicielsComptables.mockResolvedValue([
      { code: "odoo", libelle: "Odoo", contacts: false },
    ]);
    monter();
    const excel = await screen.findByRole("button", { name: "cab.logiciel.format.excel" });
    expect(excel.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(excel);
    expect(excel.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByText("XLSX").length).toBeGreaterThan(0);
    const voir = screen.getByRole("button", { name: /cab\.logiciel\.voirLApercu/ });
    await waitFor(() => expect((voir as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(voir);
    const sortir = await screen.findByRole("button", { name: /cab\.logiciel\.exporterLeLot/ });
    await waitFor(() => expect((sortir as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(sortir);
    await waitFor(() =>
      expect(exports.genererLot).toHaveBeenCalledWith(
        "c",
        "k",
        expect.any(String),
        expect.any(String),
        "format_d_import",
        ["e1"],
        "f1",
        true,
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "cab.logiciel.sortie.telecharger" }));
    await waitFor(() => expect(enregistrer).toHaveBeenCalled());
    const [blob, nom] = enregistrer.mock.calls[0] as [Blob, string];
    expect(nom).toBe("lot-044.xlsx");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(octets);
  });

  it("un code sans équivalent bloque le lot ; « Régler » mène aux codes", async () => {
    exports.apercuDuLot.mockResolvedValue({
      ...apercuVert,
      controles: { ...apercuVert.controles, codesManquants: 1 },
    });
    monter();
    const voir = await screen.findByRole("button", { name: /cab\.logiciel\.voirLApercu/ });
    await waitFor(() => expect((voir as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(voir);
    const sortir = await screen.findByRole("button", { name: /cab\.logiciel\.exporterLeLot/ });
    expect((sortir as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.regler" }));
    expect(onPlanEtCodes).toHaveBeenCalled();
    expect(exports.genererLot).not.toHaveBeenCalled();
  });
});
