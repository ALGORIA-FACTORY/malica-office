// @vitest-environment jsdom
/**
 * Les lots d'écritures (13 décembre 2026) : les déjà exportées sont cachées sauf demande, une
 * rejetée revient à renvoyer, le lot suivant ne part qu'avec les écritures cochées, et l'import
 * partiel exige les rejetées et leur motif. Le lot peut suivre un format d'import du cabinet,
 * et l'éditeur des formats n'enregistre qu'un format complet, colonnes dans l'ordre voulu.
 * Quand le client a un logiciel (14 décembre 2026), son format est proposé d'abord, les codes
 * à choisir sont annoncés, et un lot traduit sort ses contacts.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const exports = vi.hoisted(() => ({
  ecrituresALexporter: vi.fn(),
  lots: vi.fn(),
  genererLot: vi.fn(),
  retelechargerLot: vi.fn(),
  confirmerImport: vi.fn(),
  formatsDImport: vi.fn(),
  champsDImport: vi.fn(),
  enregistrerFormatDImport: vi.fn(),
  archiverFormatDImport: vi.fn(),
  planDuLogiciel: vi.fn(),
  logicielsComptables: vi.fn(),
  contactsDuLot: vi.fn(),
}));
const acces = vi.hoisted(() => ({ monAcces: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ exports, acces }) }));
const enregistrerUnFichier = vi.hoisted(() => vi.fn());
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({ enregistrerUnFichier }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { LotsDEcritures } from "../lots-d-ecritures";

const ecriture = (id: string, lot: number | null, acceptee: boolean | null) => ({
  id,
  journal: "ACH",
  numero: Number(id.slice(1)),
  date: "2026-11-02",
  libelle: `Facture ${id}`,
  pieceRef: null,
  montant: "100.000",
  devise: "TND",
  lot,
  acceptee,
  motif: acceptee === false ? "compte absent" : null,
});
const lot = {
  id: "lot-1",
  numero: 1,
  format: "fec" as const,
  du: "2026-01-01",
  au: "2026-12-31",
  ecritures: 2,
  ids: ["e2", "e3"],
  lignes: 4,
  empreinte: "a".repeat(64),
  nomDeFichier: "f.txt",
  parNom: "Nour",
  creeLe: "2026-12-13T10:00:00.000Z",
  statut: "exportee" as const,
  acceptees: null,
  rejetees: null,
  formatDImport: null,
  logiciel: null,
  versionDuPlan: null,
};
const sage = {
  id: "f1",
  libelle: "Sage du cabinet",
  logiciel: "sage" as const,
  separateur: "tab" as const,
  decimale: "," as const,
  formatDate: "JJ/MM/AAAA" as const,
  entete: true,
  ecritureUneFois: true,
  colonnes: [
    { entete: "Compte", champ: "compte" },
    { entete: "Débit", champ: "debit" },
  ],
};

const sansLogiciel = {
  mode: null,
  logicielDuPlan: null,
  logiciel: null,
  portee: null,
  choix: [],
  referentiel: null,
  codes: [],
};

beforeEach(() => {
  Object.values(exports).forEach((f) => f.mockReset());
  enregistrerUnFichier.mockReset();
  exports.ecrituresALexporter.mockResolvedValue([
    ecriture("e1", null, null),
    ecriture("e2", 1, null),
    ecriture("e3", 1, false),
  ]);
  exports.lots.mockResolvedValue([lot]);
  exports.formatsDImport.mockResolvedValue([]);
  exports.champsDImport.mockResolvedValue([
    { code: "journal", niveau: "ecriture", libelle: "Code journal" },
    { code: "compte", niveau: "ligne", libelle: "Compte" },
    { code: "debit", niveau: "ligne", libelle: "Débit" },
  ]);
  acces.monAcces.mockResolvedValue({ droits: ["cabinet.parametrer"] });
  exports.planDuLogiciel.mockResolvedValue(sansLogiciel);
  exports.logicielsComptables.mockResolvedValue([
    { code: "odoo", libelle: "Odoo", contacts: true },
    { code: "sage", libelle: "Sage", contacts: false },
  ]);
});
afterEach(cleanup);

const versLesCodes = vi.fn();

function monter() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <LotsDEcritures
        cabinetId="c"
        clientId="k"
        du="2026-01-01"
        au="2026-12-31"
        format="fec"
        onPlanEtCodes={versLesCodes}
      />
    </QueryClientProvider>,
  );
}

describe("les lots d'écritures", () => {
  it("cache les déjà exportées, garde les rejetées, et génère le lot suivant avec les cochées", async () => {
    exports.genererLot.mockResolvedValue({
      id: "x",
      contenu: "a|b",
      nomDeFichier: "ecritures-lot-002.txt",
      typeMime: "text/plain",
      taille: 3,
      lignes: 1,
      empreinte: "b".repeat(64),
      numero: 2,
    });
    monter();
    await screen.findByText("Facture e1");
    expect(screen.queryByText("Facture e2")).toBeNull();
    expect(screen.getByText("Facture e3")).toBeTruthy();
    expect(screen.getByText(/cab\.lots\.rejetee/).textContent).toContain("compte absent");

    fireEvent.click(screen.getByLabelText(/cab\.lots\.inclureDeja/));
    expect(screen.getByText("Facture e2")).toBeTruthy();

    const bouton = screen.getByRole("button", { name: /cab\.lots\.generer/ });
    expect(bouton.textContent).toContain('"numero":"002"');
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/ACH-1/));
    fireEvent.click(bouton);
    await waitFor(() =>
      expect(exports.genererLot).toHaveBeenCalledWith("c", "k", "2026-01-01", "2026-12-31", "fec", [
        "e1",
      ]),
    );
    await screen.findByText(/cab\.lots\.genere {/);
    expect(enregistrerUnFichier).toHaveBeenCalled();
  });

  it("confirme un import partiel avec les rejetées et leur motif", async () => {
    exports.confirmerImport.mockResolvedValue({ deja: false });
    monter();
    fireEvent.click(await screen.findByRole("button", { name: "cab.lots.confirmer" }));
    const fenetre = await screen.findByRole("dialog");
    fireEvent.click(within(fenetre).getByLabelText("cab.lots.confirmer.partiel"));
    const valider = within(fenetre).getByRole("button", { name: "cab.lots.confirmer.valider" });
    expect((valider as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(fenetre).getByLabelText(/ACH-3/));
    expect((valider as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(fenetre).getByRole("textbox"), {
      target: { value: "compte 401 absent" },
    });
    fireEvent.click(valider);
    await waitFor(() =>
      expect(exports.confirmerImport).toHaveBeenCalledWith("lot-1", ["e3"], "compte 401 absent"),
    );
    await screen.findByText(/cab\.lots\.confirme\.partiel/);
  });

  it("sort le lot dans un format d'import du cabinet, et le dit dans la liste", async () => {
    exports.formatsDImport.mockResolvedValue([sage]);
    exports.lots.mockResolvedValue([{ ...lot, formatDImport: "Sage du cabinet" }]);
    exports.genererLot.mockResolvedValue({
      id: "x",
      contenu: "a",
      nomDeFichier: "ecritures-sage-lot-002.txt",
      typeMime: "text/plain",
      taille: 1,
      lignes: 1,
      empreinte: "b".repeat(64),
      numero: 2,
    });
    monter();
    await screen.findByText("Facture e1");
    expect(screen.getByText(/cab\.lots\.format {"libelle":"Sage du cabinet"}/)).toBeTruthy();
    const fichier = screen.getByLabelText("cab.lots.fichier") as HTMLSelectElement;
    await waitFor(() => expect(fichier.options).toHaveLength(2));
    expect(fichier.options[0]!.textContent).toBe("cab.export.format.fec");
    fireEvent.change(fichier, { target: { value: "f1" } });
    fireEvent.click(screen.getByLabelText(/ACH-1/));
    fireEvent.click(screen.getByRole("button", { name: /cab\.lots\.generer/ }));
    await waitFor(() =>
      expect(exports.genererLot).toHaveBeenCalledWith(
        "c",
        "k",
        "2026-01-01",
        "2026-12-31",
        "format_d_import",
        ["e1"],
        "f1",
      ),
    );
  });

  it("propose le format du logiciel du client, annonce les codes à choisir, et sort les contacts", async () => {
    exports.formatsDImport.mockResolvedValue([
      sage,
      { ...sage, id: "f2", libelle: "Odoo", logiciel: "odoo" },
    ]);
    exports.planDuLogiciel.mockResolvedValue({
      ...sansLogiciel,
      mode: "par_client",
      logiciel: "odoo",
      portee: "k",
      codes: [
        {
          nature: "compte",
          code: "401",
          libelle: "",
          traduit: null,
          libelleTraduit: null,
          origine: null,
          candidats: [],
        },
        {
          nature: "compte",
          code: "601",
          libelle: "",
          traduit: "601000",
          libelleTraduit: "",
          origine: "unique",
          candidats: [],
        },
      ],
    });
    exports.lots.mockResolvedValue([{ ...lot, logiciel: "odoo", versionDuPlan: 2 }]);
    exports.contactsDuLot.mockResolvedValue({
      id: "lot-1",
      contenu: "name,vat,is_company\r\n",
      nomDeFichier: "contacts-odoo-lot-001.csv",
      typeMime: "text/csv",
      taille: 20,
      lignes: 0,
      empreinte: "c".repeat(64),
    });
    monter();
    await screen.findByText("Facture e1");
    const fichier = screen.getByLabelText("cab.lots.fichier") as HTMLSelectElement;
    await waitFor(() => expect(fichier.value).toBe("f2"));
    fireEvent.click(await screen.findByRole("button", { name: "cab.lots.codesAChoisir.aller" }));
    expect(versLesCodes).toHaveBeenCalled();
    expect(screen.getByText(/cab\.lots\.plan {"logiciel":"Odoo","version":2}/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "cab.lots.contacts" }));
    await waitFor(() => expect(exports.contactsDuLot).toHaveBeenCalledWith("c", "lot-1"));
    await waitFor(() => expect(enregistrerUnFichier).toHaveBeenCalled());
  });

  it("n'offre la gestion des formats qu'à qui paramètre l'espace", async () => {
    acces.monAcces.mockResolvedValue({ droits: [] });
    monter();
    await screen.findByText("Facture e1");
    expect(screen.queryByRole("button", { name: "cab.lots.formats" })).toBeNull();
  });

  it("n'enregistre qu'un format complet, colonnes dans l'ordre choisi", async () => {
    exports.enregistrerFormatDImport.mockResolvedValue("f2");
    monter();
    fireEvent.click(await screen.findByRole("button", { name: "cab.lots.formats" }));
    const fenetre = await screen.findByRole("dialog");
    await within(fenetre).findByText("cab.formats.vide");
    fireEvent.click(within(fenetre).getByRole("button", { name: "cab.formats.nouveau" }));
    const enregistrer = within(fenetre).getByRole("button", { name: "cab.formats.enregistrer" });
    expect((enregistrer as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(within(fenetre).getByLabelText("cab.formats.libelle"), {
      target: { value: " Odoo " },
    });
    fireEvent.change(within(fenetre).getByLabelText("cab.formats.logiciel"), {
      target: { value: "odoo" },
    });
    fireEvent.change(within(fenetre).getByLabelText("cab.formats.separateur"), {
      target: { value: "," },
    });
    fireEvent.change(within(fenetre).getByLabelText("cab.formats.decimale"), {
      target: { value: "." },
    });
    const dates = within(fenetre).getByLabelText("cab.formats.formatDate") as HTMLSelectElement;
    expect([...dates.options].map((o) => o.textContent)).toContain("31/12/2026");
    fireEvent.change(dates, { target: { value: "AAAA-MM-JJ" } });
    expect((enregistrer as HTMLButtonElement).disabled).toBe(true);

    const ajouter = within(fenetre).getByRole("button", { name: "cab.formats.colonne.ajouter" });
    fireEvent.click(ajouter);
    fireEvent.click(ajouter);
    await within(fenetre).findAllByText("Débit");
    fireEvent.change(within(fenetre).getByLabelText('cab.formats.colonne.champ {"n":1}'), {
      target: { value: "debit" },
    });
    fireEvent.change(within(fenetre).getByLabelText('cab.formats.colonne.champ {"n":2}'), {
      target: { value: "compte" },
    });
    fireEvent.click(within(fenetre).getByLabelText('cab.formats.colonne.monter {"n":2}'));
    expect((enregistrer as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(within(fenetre).getByLabelText("cab.formats.entete"));
    expect((enregistrer as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(fenetre).getByLabelText("cab.formats.entete"));

    fireEvent.click(enregistrer);
    await waitFor(() =>
      expect(exports.enregistrerFormatDImport).toHaveBeenCalledWith("c", {
        id: null,
        libelle: " Odoo ",
        logiciel: "odoo",
        separateur: ",",
        decimale: ".",
        formatDate: "AAAA-MM-JJ",
        entete: false,
        ecritureUneFois: false,
        colonnes: [
          { entete: "", champ: "compte" },
          { entete: "", champ: "debit" },
        ],
      }),
    );
    await within(fenetre).findByText(/cab\.formats\.enregistre/);
  });
});
