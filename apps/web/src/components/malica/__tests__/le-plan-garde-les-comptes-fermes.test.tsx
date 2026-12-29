// @vitest-environment jsdom
/**
 * Le plan comptable garde les comptes fermés (13 décembre 2026) : marqués « Fermé », filtrables,
 * rouvrables d'un geste ; jamais proposés pour un rôle. La fenêtre « Ajouter un sous-compte »
 * propose le prochain numéro libre et annonce en direct ce que la base vérifiera.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const parametrage = vi.hoisted(() => ({
  rouvrirCompte: vi.fn(),
  fermerCompte: vi.fn(),
  ouvrirCompte: vi.fn(),
}));
const COMPTES = vi.hoisted(() => [
  {
    code: "6061",
    libelle: "Fournitures non stockables",
    parent: "606",
    classe: "6",
    sensUsuel: "debit",
    origine: "officiel",
    officiel: true,
    collectif: false,
    source: null,
    ferme: false,
  },
  {
    code: "60619",
    libelle: "Petit matériel du cabinet",
    parent: "6061",
    classe: "6",
    sensUsuel: "debit",
    origine: "cabinet",
    officiel: false,
    collectif: false,
    source: null,
    ferme: true,
  },
]);
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: ({ mutationFn }: { mutationFn: (v: unknown) => unknown }) => ({
    isPending: false,
    mutate: (v: unknown) => mutationFn(v),
  }),
  useQuery: ({ queryKey }: { queryKey: string[] }) => {
    if (queryKey[0] === "param-plan") return { isPending: false, data: COMPTES };
    if (queryKey[0] === "param-roles")
      return {
        isPending: false,
        data: [
          {
            code: "achats",
            libelle: "Achats",
            famille: "charges",
            classesAdmises: [6],
            note: null,
            compte: null,
            compteLibelle: null,
            origine: "aucun",
            motif: null,
            decideLe: null,
            defautDuPack: null,
            justificationDuPack: null,
          },
        ],
      };
    return { isPending: false, data: undefined };
  },
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "c", jurisdiction: "TN" } }),
  useMalicaPanel: () => undefined,
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ parametrage }) }));

import { I18nProvider } from "@/i18n";
import { Route } from "@/routes/_authenticated/cabinet.plan";

const page = () =>
  render(createElement(I18nProvider, null, createElement(Route.options.component!)));

describe("le plan garde les comptes fermés", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("marqué, filtrable, rouvrable", () => {
    page();
    const ligne = screen.getByText("60619").closest("tr")!;
    expect(ligne.getAttribute("data-ferme")).toBe("true");
    expect(within(ligne).getByText("Fermé")).toBeTruthy();
    // Le filtre « Fermés » n'apparaît qu'avec un compte fermé, et ne montre qu'eux.
    fireEvent.click(screen.getByRole("button", { name: /^Fermés/ }));
    expect(screen.queryByText("6061")).toBeNull();
    fireEvent.click(within(ligne).getByRole("button", { name: "Rouvrir" }));
    expect(parametrage.rouvrirCompte).toHaveBeenCalledWith("c", "60619");
    expect(parametrage.fermerCompte).not.toHaveBeenCalled();
  });

  it("un compte fermé n'est jamais proposé pour un rôle", () => {
    // La vue « Comptes par rôle », sous le parcours du logiciel (maquette L1).
    page();
    fireEvent.click(screen.getByRole("button", { name: "Comptes par rôle" }));
    fireEvent.click(screen.getByRole("button", { name: "Changer" }));
    // La liste dit la colonne et le rôle : « Compte · Achats » (lecteur d'écran).
    const choix = screen.getByRole("combobox", { name: "Compte · Achats" });
    const codes = within(choix)
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(codes).toContain("6061");
    expect(codes).not.toContain("60619");
  });

  it("la fenêtre de sous-compte propose un numéro et le contrôle en direct", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Subdiviser 6061" }));
    const fenetre = screen.getByRole("dialog", { name: "Ajouter un sous-compte · 6061" });
    const numero = within(fenetre).getByRole("textbox", { name: "Code" }) as HTMLInputElement;
    expect(numero.value).toBe("60611");
    expect(within(fenetre).getByRole("status").textContent).toBe("Numéro libre sous 6061.");

    fireEvent.change(numero, { target: { value: "70" } });
    expect(within(fenetre).getByRole("status").textContent).toContain("prolonge 6061");
    fireEvent.change(numero, { target: { value: "60A" } });
    expect(within(fenetre).getByRole("status").textContent).toContain("que des chiffres");
    expect(
      (within(fenetre).getByRole("button", { name: "Ouvrir" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    // Un numéro fermé : la fenêtre propose de le rouvrir plutôt que de le doubler.
    fireEvent.change(numero, { target: { value: "60619" } });
    fireEvent.click(within(fenetre).getByRole("button", { name: "Rouvrir" }));
    expect(parametrage.rouvrirCompte).toHaveBeenCalledWith("c", "60619");
    expect(parametrage.ouvrirCompte).not.toHaveBeenCalled();
  });

  it("un numéro libre et un libellé ouvrent le compte", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Subdiviser 6061" }));
    const fenetre = screen.getByRole("dialog");
    fireEvent.change(within(fenetre).getByRole("textbox", { name: "Libellé" }), {
      target: { value: "Eau" },
    });
    fireEvent.click(within(fenetre).getByRole("button", { name: "Ouvrir" }));
    expect(parametrage.ouvrirCompte).toHaveBeenCalledWith({
      tenantId: "c",
      code: "60611",
      libelle: "Eau",
      parent: "6061",
    });
  });
});
