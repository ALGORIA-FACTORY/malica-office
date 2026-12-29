// @vitest-environment jsdom
/**
 * Logiciel › Exporter, tel que la comptabilité le lit : un exercice clos s'exporte encore, une
 * lecture qui échoue se dit et se relance, et un lot créé se remet même quand le fichier de ses
 * contacts échoue. Les écrans sont les vrais, en français ; seul le serveur est simulé.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const exports = vi.hoisted(() => ({
  planDuLogiciel: vi.fn(),
  logicielsComptables: vi.fn(),
  logicielsDesDossiers: vi.fn(),
  formatsDImport: vi.fn(),
  exercices: vi.fn(),
  constats: vi.fn(),
  ecrituresALexporter: vi.fn(),
  apercuDuLot: vi.fn(),
  genererLot: vi.fn(),
  contactsDuLot: vi.fn(),
  lots: vi.fn(),
}));
const acces = vi.hoisted(() => ({ monAcces: vi.fn() }));
const supervision = vi.hoisted(() => ({ listClients: vi.fn() }));
const referential = vi.hoisted(() => ({ activePack: vi.fn() }));
const enregistrer = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ exports, acces, supervision, referential }),
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({ enregistrerUnFichier: enregistrer }));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "c", jurisdiction: "TN" } }),
  useMalicaPanel: () => undefined,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => ({}),
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

import { I18nProvider } from "@/i18n";
import { Route } from "@/routes/_authenticated/cabinet.export";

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
const PANNE = new Error("panne d'essai");

beforeEach(() => {
  // L'horloge seule est figée, au 10 février : les minuteries de l'écran restent vraies.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 1, 10, 12) });
  for (const f of [...Object.values(exports), enregistrer]) f.mockReset();
  acces.monAcces.mockResolvedValue({ droits: [] });
  supervision.listClients.mockResolvedValue([
    { tenantId: "k", name: "Société d'essai", engagementStatus: "actif" },
  ]);
  referential.activePack.mockResolvedValue({ version: "2026" });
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
  exports.logicielsDesDossiers.mockResolvedValue([]);
  exports.lots.mockResolvedValue([]);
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
  // Ce que le serveur rend : l'exercice en cours, puis celui qui vient de se clore.
  exports.exercices.mockResolvedValue([
    {
      exercice: 2027,
      du: "2027-01-01",
      au: "2027-12-31",
      clos: false,
      clotureConnue: true,
      ecritures: 0,
    },
    {
      exercice: 2026,
      du: "2026-01-01",
      au: "2026-12-31",
      clos: true,
      clotureConnue: true,
      ecritures: 12,
    },
  ]);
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
      numero: "ACH-2027-000001",
      date: "2027-02-02",
      libelle: "Achats",
      pieceRef: null,
      montant: "100.000",
      devise: "TND",
      lot: null,
      acceptee: null,
      motif: null,
    },
  ]);
  exports.apercuDuLot.mockResolvedValue({
    numero: 44,
    logiciel: "odoo",
    ecritures: 1,
    lignes: 2,
    apercu: [],
    nonRevues: 0,
    contacts: { entete: ["name"], apercu: [["X"]], total: 1 },
    controles: {
      equilibre: true,
      debit: "100.000",
      credit: "100.000",
      codesManquants: 0,
      planAbsent: false,
      autreLogiciel: false,
      uniques: true,
    },
  });
  exports.genererLot.mockResolvedValue({ ...fichier("lot-044.csv"), numero: 44, lot: "L1" });
  exports.contactsDuLot.mockResolvedValue(fichier("contacts-044.csv"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const rendre = (ecran: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>{ecran}</I18nProvider>
    </QueryClientProvider>,
  );
const exporter = () =>
  rendre(
    <ExporterVersLeLogiciel
      cabinetId="c"
      clientId="k"
      onPlanEtCodes={() => undefined}
      onHistorique={() => undefined}
    />,
  );
const page = () => {
  const Page = Route.options.component!;
  return rendre(<Page />);
};

describe("les périodes proposées", () => {
  it("l'exercice en cours s'exporte sur ses dates", async () => {
    exporter();
    fireEvent.click(await screen.findByRole("button", { name: "Année 2027" }));
    await waitFor(() =>
      expect(exports.ecrituresALexporter).toHaveBeenCalledWith(
        "c",
        "k",
        "2027-01-01",
        "2027-12-31",
      ),
    );
  });

  it("un exercice clos que le serveur rend s'exporte aussi", async () => {
    exporter();
    await screen.findByRole("button", { name: "Année 2027" });
    fireEvent.click(screen.getByRole("button", { name: "Année 2026" }));
    await waitFor(() =>
      expect(exports.ecrituresALexporter).toHaveBeenCalledWith(
        "c",
        "k",
        "2026-01-01",
        "2026-12-31",
      ),
    );
  });

  it("de janvier à mars, c'est le « 1er trimestre »", async () => {
    exporter();
    const trimestre = await screen.findByRole("button", { name: /trimestre/ });
    expect(trimestre.textContent).toBe("1er trimestre");
  });

  it("d'avril à juin, c'est le « 2e trimestre »", async () => {
    vi.setSystemTime(new Date(2027, 4, 10, 12));
    exporter();
    const trimestre = await screen.findByRole("button", { name: /trimestre/ });
    expect(trimestre.textContent).toBe("2e trimestre");
  });
});

describe("une période bornée à la main", () => {
  const borner = async (du: string, au: string) => {
    exporter();
    fireEvent.click(await screen.findByRole("button", { name: "Autres dates" }));
    fireEvent.change(screen.getByLabelText("Du"), { target: { value: du } });
    fireEvent.change(screen.getByLabelText("Au"), { target: { value: au } });
  };

  it("les deux dates choisies s'exportent telles quelles", async () => {
    await borner("2025-07-01", "2026-06-30");
    await waitFor(() =>
      expect(exports.ecrituresALexporter).toHaveBeenCalledWith(
        "c",
        "k",
        "2025-07-01",
        "2026-06-30",
      ),
    );
  });

  it("à l'envers, l'écran le dit et ne demande rien au serveur", async () => {
    await borner("2027-03-01", "2026-06-30");
    expect((await screen.findByRole("alert")).textContent).toContain("La période est à l’envers");
    expect(exports.ecrituresALexporter).not.toHaveBeenCalledWith(
      "c",
      "k",
      "2027-03-01",
      "2026-06-30",
    );
    const voir = screen.getByRole("button", { name: "Voir l’aperçu" });
    expect((voir as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("ce que la période ne dit pas d'elle-même", () => {
  it("rien à signaler : aucune remarque", async () => {
    exporter();
    await waitFor(() => expect(exports.constats).toHaveBeenCalled());
    expect(screen.queryByText(/transmise|date à venir|année civile/)).toBeNull();
  });

  it("les écritures non transmises, les dates à venir et la clôture manquante se lisent", async () => {
    exports.constats.mockResolvedValue({
      nonTransmises: 2,
      aVenir: 1,
      derniereDate: "2030-01-05",
      clotureSaisie: false,
    });
    exporter();
    expect(await screen.findByText(/^2 écritures de cette période/)).toBeTruthy();
    expect(screen.getByText(/1 écriture porte une date à venir \(05\/01\/2030\)/)).toBeTruthy();
    expect(screen.getByText(/les numéros suivent l’année civile/)).toBeTruthy();
  });

  it("l'aperçu dit combien d'écritures restent à revoir", async () => {
    exports.apercuDuLot.mockResolvedValue({ ...(await exports.apercuDuLot()), nonRevues: 3 });
    exporter();
    const voir = await screen.findByRole("button", { name: "Voir l’aperçu" });
    await waitFor(() => expect((voir as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(voir);
    expect(await screen.findByText(/^3 écritures n’ont pas encore été revues/)).toBeTruthy();
  });
});

describe("une lecture qui échoue se dit", () => {
  const reessayer = () => screen.getByRole("button", { name: "Réessayer" });

  it("les écritures : l'échec s'affiche, et « Réessayer » les relit", async () => {
    exports.ecrituresALexporter.mockRejectedValueOnce(PANNE);
    exporter();
    await waitFor(() => expect(exports.ecrituresALexporter).toHaveBeenCalled());
    await screen.findByRole("alert");
    fireEvent.click(reessayer());
    const voir = screen.getByRole("button", { name: "Voir l’aperçu" });
    await waitFor(() => expect((voir as HTMLButtonElement).disabled).toBe(false));
  });

  it("le plan du logiciel : l'échec s'affiche au lieu d'un autre format", async () => {
    exports.planDuLogiciel.mockRejectedValueOnce(PANNE);
    exporter();
    await waitFor(() => expect(exports.planDuLogiciel).toHaveBeenCalled());
    await screen.findByRole("alert");
    fireEvent.click(reessayer());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("sans plan lu, aucun format n'est proposé et l'aperçu reste fermé", async () => {
    exports.planDuLogiciel.mockRejectedValue(PANNE);
    exporter();
    await screen.findByRole("alert");
    await waitFor(() => expect(exports.ecrituresALexporter).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "CSV" })).toBeNull();
    const voir = screen.getByRole("button", { name: "Voir l’aperçu" });
    expect((voir as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(["formatsDImport", "exercices", "logicielsComptables", "constats"] as const)(
    "%s : l'échec s'affiche, et « Réessayer » le relit",
    async (lecture) => {
      exports[lecture].mockRejectedValueOnce(PANNE);
      exporter();
      await screen.findByRole("alert");
      fireEvent.click(reessayer());
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect(exports[lecture]).toHaveBeenCalledTimes(2);
    },
  );

  it("les clients : l'écran ne dit pas qu'il n'y en a aucun", async () => {
    supervision.listClients.mockRejectedValueOnce(PANNE);
    page();
    await screen.findByRole("alert");
    expect(screen.queryByText("Aucun client suivi pour l’instant.")).toBeNull();
    fireEvent.click(reessayer());
    expect(await screen.findByRole("button", { name: "Société d'essai" })).toBeTruthy();
  });

  it("sans client, et sans panne, l'écran dit qu'il n'y en a aucun", async () => {
    supervision.listClients.mockResolvedValue([]);
    page();
    expect(await screen.findByText("Aucun client suivi pour l’instant.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("le lot est créé, le fichier de ses contacts échoue", () => {
  const sortirLeLot = async () => {
    exports.contactsDuLot.mockRejectedValue(PANNE);
    exporter();
    const voir = await screen.findByRole("button", { name: "Voir l’aperçu" });
    await waitFor(() => expect((voir as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(voir);
    const sortir = await screen.findByRole("button", { name: /^Exporter le lot/i });
    await waitFor(() => expect((sortir as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(sortir);
    await waitFor(() => expect(exports.contactsDuLot).toHaveBeenCalledWith("c", "L1"));
    await screen.findByRole("alert");
  };

  it("le fichier des écritures se télécharge", async () => {
    await sortirLeLot();
    fireEvent.click(screen.getByRole("button", { name: /^Télécharger/ }));
    await waitFor(() => expect(enregistrer).toHaveBeenCalledWith(expect.any(Blob), "lot-044.csv"));
  });

  it("« Réessayer » ne redemande que les contacts, puis remet les deux fichiers", async () => {
    await sortirLeLot();
    exports.contactsDuLot.mockResolvedValue(fichier("contacts-044.csv"));
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    fireEvent.click(await screen.findByRole("button", { name: "Télécharger le ZIP" }));
    await waitFor(() => expect(enregistrer).toHaveBeenCalledWith(expect.any(Blob), "lot-044.zip"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(exports.genererLot).toHaveBeenCalledTimes(1);
  });

  it("recommencer ne crée pas un second lot des mêmes écritures", async () => {
    await sortirLeLot();
    const encore = screen.queryByRole("button", { name: /^Exporter le lot/i });
    if (encore) fireEvent.click(encore);
    await waitFor(() => expect(exports.contactsDuLot).toHaveBeenCalledTimes(encore ? 2 : 1));
    expect(exports.genererLot).toHaveBeenCalledTimes(1);
  });
});
