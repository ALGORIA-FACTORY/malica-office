// @vitest-environment jsdom
/**
 * Le plan du logiciel (maquette L1 et L2) : le Responsable répond « Un plan pour tous vos
 * clients ? » par des boutons ; une étape finie montre sa coche, son résultat et « Modifier » ;
 * un dossier choisit son logiciel, puis depuis quand, puis dépose ses deux fichiers ensemble ;
 * un code sans équivalent se choisit d'un bouton ; « C'est prêt » mène à l'export.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const exports = vi.hoisted(() => ({
  planDuLogiciel: vi.fn(),
  logicielsComptables: vi.fn(),
  choisirLeLogiciel: vi.fn(),
  importerLePlan: vi.fn(),
  choisirUnCode: vi.fn(),
  codesDuLogiciel: vi.fn(),
  exercices: vi.fn(),
  naturesDeJournal: vi.fn(),
}));
const acces = vi.hoisted(() => ({ monAcces: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ exports, acces }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => <a href="/cabinet/plan">{children as string}</a>,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { PlanEtCodes } from "../plan-du-logiciel";

const vide = {
  mode: null,
  logicielDuPlan: null,
  logiciel: null,
  portee: null,
  choix: [],
  referentiel: null,
  codes: [],
};
const referentiel = {
  id: "r2",
  version: 2,
  logiciel: "odoo",
  comptes: 3,
  journaux: 5,
  nomDeFichier: "journaux.xlsx",
  parNom: "Kamel",
  creeLe: "2026-12-14T10:00:00.000Z",
};
const code401 = {
  nature: "compte" as const,
  code: "401",
  libelle: "Fournisseurs",
  natureDeJournal: null,
  traduit: null,
  libelleTraduit: null,
  origine: null,
  candidats: [
    { code: "401100", libelle: "Fournisseurs" },
    { code: "401200", libelle: "Fournisseurs étrangers" },
  ],
};

beforeEach(() => {
  Object.values(exports).forEach((f) => f.mockReset());
  exports.logicielsComptables.mockResolvedValue([
    { code: "odoo", libelle: "Odoo", contacts: true },
    { code: "sage", libelle: "Sage", contacts: false },
  ]);
  exports.choisirLeLogiciel.mockResolvedValue(undefined);
  exports.choisirUnCode.mockResolvedValue(undefined);
  exports.exercices.mockResolvedValue([
    { exercice: 2026, du: "2026-01-01", au: "2026-12-31", clos: false },
  ]);
  exports.importerLePlan.mockResolvedValue(referentiel);
  exports.codesDuLogiciel.mockResolvedValue([]);
  exports.naturesDeJournal.mockResolvedValue([]);
  acces.monAcces.mockResolvedValue({ droits: ["cabinet.parametrer"] });
});
afterEach(cleanup);

const onExporter = vi.fn();

function monter(clientId: string | null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PlanEtCodes
        cabinetId="c"
        clientId={clientId}
        nomDuClient="ATLAS"
        onExporter={clientId ? onExporter : undefined}
      />
    </QueryClientProvider>,
  );
}

const choixOdoo = {
  logiciel: "odoo",
  effetLe: "2026-01-01",
  parNom: "Kamel",
  creeLe: "2026-12-14T09:00:00.000Z",
};
const planOdoo = {
  ...vide,
  mode: "par_client" as const,
  logiciel: "odoo",
  portee: "k",
  choix: [choixOdoo],
  referentiel,
  codes: [code401],
};

describe("le plan du logiciel", () => {
  it("Réglages : « Oui, un seul », puis le logiciel, par des boutons", async () => {
    exports.planDuLogiciel.mockResolvedValue(vide);
    monter(null);
    fireEvent.click(await screen.findByRole("button", { name: "cab.logiciel.mode.oui" }));
    fireEvent.click(await screen.findByRole("button", { name: "Odoo" }));
    await waitFor(() =>
      expect(exports.choisirLeLogiciel).toHaveBeenCalledWith("c", null, "odoo", expect.any(String)),
    );
  });

  it("« Non, un par client » : c'est prêt, et le lien mène aux dossiers", async () => {
    exports.planDuLogiciel.mockResolvedValue({ ...vide, mode: "par_client" });
    monter(null);
    await screen.findByText("cab.logiciel.pret.parClient");
    expect(screen.getByText("cab.logiciel.pret.dossiers")).toBeTruthy();
    expect(screen.getByRole("button", { name: "cab.logiciel.modifier" })).toBeTruthy();
  });

  it("un dossier : le logiciel, puis depuis le, une étape après l'autre", async () => {
    exports.planDuLogiciel.mockResolvedValue({ ...vide, mode: "par_client" });
    monter("k");
    fireEvent.click(await screen.findByRole("button", { name: "Sage" }));
    // L'étape suivante s'ouvre : le début de l'exercice, aujourd'hui ou une autre date.
    expect(await screen.findByRole("button", { name: "01/01/2026" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.depuis.autre" }));
    fireEvent.change(screen.getByLabelText("cab.logiciel.effet"), {
      target: { value: "2027-01-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.depuis.valider" }));
    await waitFor(() =>
      expect(exports.choisirLeLogiciel).toHaveBeenCalledWith("c", "k", "sage", "2027-01-01"),
    );
  });

  it("les deux fichiers se déposent ensemble ; chacun dit sa nature", async () => {
    exports.planDuLogiciel.mockResolvedValue({ ...planOdoo, referentiel: null, codes: [] });
    const { container } = monter("k");
    await screen.findByText("cab.logiciel.depot.deux");
    const entree = container.querySelector('input[type="file"]') as HTMLInputElement;
    const fichier = (nom: string) => new File(["code,name\n1,a\n"], nom, { type: "text/csv" });
    fireEvent.change(entree, { target: { files: [fichier("comptes.csv"), fichier("j.csv")] } });
    await waitFor(() => expect(exports.importerLePlan).toHaveBeenCalledTimes(2));
    expect(exports.importerLePlan.mock.calls.map((c) => [c[2], c[3]])).toEqual([
      [null, "comptes.csv"],
      [null, "j.csv"],
    ]);
  });

  it("un code sans équivalent se choisit d'un bouton ; tout traduit : c'est prêt", async () => {
    exports.planDuLogiciel.mockResolvedValue(planOdoo);
    monter("k");
    await screen.findByText("cab.logiciel.codes.autoTraduits");
    fireEvent.click(screen.getByRole("button", { name: /401100/ }));
    await waitFor(() =>
      expect(exports.choisirUnCode).toHaveBeenCalledWith("r2", "compte", "401", "401100"),
    );

    exports.planDuLogiciel.mockResolvedValue({
      ...planOdoo,
      codes: [{ ...code401, traduit: "401100", libelleTraduit: "Fournisseurs", origine: "choisi" }],
    });
    cleanup();
    monter("k");
    await screen.findByText(/cab\.logiciel\.pret\.client .*"client":"ATLAS"/);
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.pret.exporter" }));
    expect(onExporter).toHaveBeenCalled();
  });

  it("quand le plan est unique, le dossier renvoie aux Réglages", async () => {
    exports.planDuLogiciel.mockResolvedValue({
      ...vide,
      mode: "un",
      logicielDuPlan: "odoo",
      logiciel: "odoo",
    });
    monter("k");
    await screen.findByText(/cab\.logiciel\.planUnique {"logiciel":"Odoo"}/);
    expect(screen.queryByRole("button", { name: "Odoo" })).toBeNull();
  });
});
