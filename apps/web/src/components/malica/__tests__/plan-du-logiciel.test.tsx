// @vitest-environment jsdom
/**
 * Le plan du logiciel (14 décembre 2026) : le Responsable répond « Un plan pour tous vos
 * clients ? » par des boutons ; une étape finie montre sa coche, son résultat et « Modifier » ;
 * un dossier choisit son logiciel daté et dépose son plan ; un code sans équivalent se choisit
 * parmi les candidats de la base ; « C'est prêt » ferme le parcours.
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
  acces.monAcces.mockResolvedValue({ droits: ["cabinet.parametrer"] });
});
afterEach(cleanup);

function monter(clientId: string | null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PlanEtCodes cabinetId="c" clientId={clientId} />
    </QueryClientProvider>,
  );
}

describe("le plan du logiciel", () => {
  it("le Responsable répond par des boutons : un plan pour tous, puis le logiciel", async () => {
    exports.planDuLogiciel.mockResolvedValue(vide);
    monter(null);
    fireEvent.click(await screen.findByRole("button", { name: "cab.logiciel.mode.oui" }));
    fireEvent.click(await screen.findByRole("button", { name: "Odoo" }));
    await waitFor(() =>
      expect(exports.choisirLeLogiciel).toHaveBeenCalledWith("c", null, "odoo", expect.any(String)),
    );
  });

  it("« Non, un plan par client » ferme le parcours de Réglages", async () => {
    exports.planDuLogiciel.mockResolvedValue({ ...vide, mode: "par_client" });
    monter(null);
    await screen.findByText("cab.logiciel.pret.parClient");
    expect(screen.getByRole("button", { name: "cab.logiciel.modifier" })).toBeTruthy();
  });

  it("un dossier choisit son logiciel daté, puis dépose son plan", async () => {
    exports.planDuLogiciel.mockResolvedValue({ ...vide, mode: "par_client" });
    monter("k");
    fireEvent.change(await screen.findByLabelText("cab.logiciel.effet"), {
      target: { value: "2027-01-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sage" }));
    await waitFor(() =>
      expect(exports.choisirLeLogiciel).toHaveBeenCalledWith("c", "k", "sage", "2027-01-01"),
    );
  });

  it("un code sans équivalent se choisit parmi les candidats ; tout traduit : c'est prêt", async () => {
    const plan = {
      ...vide,
      mode: "par_client" as const,
      logiciel: "odoo",
      portee: "k",
      choix: [
        {
          logiciel: "odoo",
          effetLe: "2026-01-01",
          parNom: "Kamel",
          creeLe: "2026-12-14T09:00:00.000Z",
        },
      ],
      referentiel,
      codes: [code401],
    };
    exports.planDuLogiciel.mockResolvedValue(plan);
    monter("k");
    await screen.findByText(/cab\.logiciel\.aChoisir/);
    const choix = screen.getByLabelText(/cab\.logiciel\.codes\.choisir/) as HTMLSelectElement;
    expect([...choix.options].map((o) => o.value)).toEqual(["", "401100", "401200"]);
    fireEvent.change(choix, { target: { value: "401100" } });
    await waitFor(() =>
      expect(exports.choisirUnCode).toHaveBeenCalledWith("r2", "compte", "401", "401100"),
    );

    exports.planDuLogiciel.mockResolvedValue({
      ...plan,
      codes: [{ ...code401, traduit: "401100", libelleTraduit: "Fournisseurs", origine: "choisi" }],
    });
    cleanup();
    monter("k");
    await screen.findByText(/cab\.logiciel\.pret {"logiciel":"Odoo"}/);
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
