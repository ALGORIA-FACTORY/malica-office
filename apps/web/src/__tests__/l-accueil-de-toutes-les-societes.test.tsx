// @vitest-environment jsdom
/**
 * « Toutes les sociétés » montre l'accueil habituel, consolidé (dirigeant, 6 décembre 2026).
 *
 * Garantit : le même dessin que l'accueil d'une société (le salut, la carte de TVA, les charges,
 * la carte Malica) ; la TVA dite société par société, jamais additionnée ; la carte Malica qui
 * compte sur toutes les sociétés ; « Photographier » et « Me demander » qui ouvrent leur écran
 * sans quitter « Toutes » ; « Vos dossiers » sur les pièces de toutes ; l'ancien écran consolidé
 * (compteurs, « Vos sociétés ») parti ; et l'ancienne adresse `/pme/societes` qui mène à cet
 * accueil.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, valeurs?: Record<string, unknown>) =>
      valeurs ? `${cle} ${JSON.stringify(valeurs)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

const navigate = vi.fn();
const versOu = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options }),
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
  Navigate: ({ to }: { to: string }) => {
    versOu(to);
    return null;
  },
  useNavigate: () => navigate,
}));

const afficherSociete = vi.fn();
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "alpha",
    orgName: "Alpha SARL",
    societeAffichee: null,
    dossiers: [
      { id: "alpha", name: "Alpha SARL", jurisdiction: "TN", currency: "TND" },
      { id: "beta", name: "Beta SUARL", jurisdiction: "TN", currency: "TND" },
    ],
    afficherSociete,
    choisirDossier: vi.fn(),
    forfait: { ligne: null },
    file: { elements: [] },
  }),
}));

/* Deux échéances dépassées, deux jours, deux sociétés : la carte Malica les compte toutes. */
const clesLues: unknown[][] = [];
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    clesLues.push(queryKey);
    return queryKey[0] === "echeances"
      ? {
          isSuccess: true,
          data: [
            {
              id: "e1",
              dueDate: "2020-01-15",
              label: "TVA",
              status: "en_retard",
              tenantId: "alpha",
            },
            {
              id: "e2",
              dueDate: "2020-02-15",
              label: "TVA",
              status: "en_retard",
              tenantId: "beta",
            },
          ],
        }
      : queryKey[0] === "echeances-derivation"
        ? { isFetched: true }
        : { data: undefined };
  },
}));

vi.mock("@/hooks/use-chiffres-par-societe", async (vraie) => ({
  ...(await vraie<typeof import("@/hooks/use-chiffres-par-societe")>()),
  useChiffreDeLaSociete: () => ({ etat: "enCours" }),
  useChiffresParSociete: () =>
    new Map([
      ["alpha", { etat: "calcule", montant: "120.500", devise: "TND", sens: "du" }],
      ["beta", { etat: "nonAssujetti" }],
    ]),
}));

/* Une pièce prise dans chaque société, pas encore lue : rien n'attend une réponse. */
vi.mock("@/hooks/use-pieces-lues", () => ({
  usePiecesLues: () => ({ data: [] }),
  usePiecesLuesDesSocietes: (ids: string[]) =>
    ids.map((id) => ({
      isPending: false,
      data: [{ id: `p-${id}`, status: "capturee", vis: "entite", createdAt: "2026-12-01" }],
    })),
}));
/* Les sept dossiers du référentiel : un seul suffit à monter la rangée. */
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({
    dossiers: [{ code: "achats", libelle: "Achats", teinte: "a", periode: "mois" }],
    types: [],
    parCode: () => undefined,
  }),
}));
const railDesDossiers = vi.fn((_: { pieces: unknown[] }) => null);
vi.mock("@/components/malica/rail-des-dossiers", () => ({
  RailDesDossiers: (p: { pieces: unknown[] }) => railDesDossiers(p),
}));
vi.mock("@/components/malica/InvitationsPourMoi", () => ({ InvitationsPourMoi: () => null }));
vi.mock("@/components/malica/file-locale", () => ({ PastilleAEnvoyer: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({}) }));

const { Route } = await import("@/routes/_authenticated/pme.index");
const Accueil = (Route as unknown as { options: { component: ComponentType } }).options.component;

beforeEach(() => {
  window.localStorage.clear();
  navigate.mockClear();
  afficherSociete.mockClear();
  versOu.mockClear();
});
afterEach(cleanup);

describe("l'accueil sous « Toutes les sociétés »", () => {
  it("est l'accueil habituel : le salut, la TVA, les charges, la carte Malica", () => {
    render(<Accueil />);
    const ecran = document.querySelector('[data-ecran="accueil"]');
    expect(ecran).not.toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^pme\.home\.greet\./);
    expect(screen.getByText(/^pme\.home\.tva\.kicker /)).toBeTruthy();
    expect(screen.getByText("pme.home.card.charges")).toBeTruthy();
    expect(screen.getByText("pme.home.charges.sous")).toBeTruthy();
    expect(document.querySelector(".hero")).not.toBeNull();
  });

  it("dit la TVA société par société, sans total", () => {
    render(<Accueil />);
    const lignes = [...document.querySelectorAll(".par-societe li")];
    expect(lignes.map((l) => l.querySelector(".nm")?.textContent)).toEqual([
      "Alpha SARL",
      "Beta SUARL",
    ]);
    expect(within(lignes[0] as HTMLElement).getByText(/120,500/)).toBeTruthy();
    expect(within(lignes[1] as HTMLElement).getByText("pme.toutes.etat.nonAssujetti")).toBeTruthy();
    expect(lignes[1]!.querySelector("b")).toBeNull();
  });

  it("compte les retards de toutes les sociétés sur la carte Malica", () => {
    render(<Accueil />);
    expect(
      within(document.querySelector(".hero") as HTMLElement).getByRole("heading", { level: 3 })
        .textContent,
    ).toBe('pme.home.voix.enRetard {"count":2}');
  });

  it("lit les échéances de toutes les sociétés", () => {
    clesLues.length = 0;
    render(<Accueil />);
    expect(clesLues).toContainEqual(["echeances", "alpha", "beta", "fr"]);
  });

  it("« Photographier » ouvre la capture sans quitter « Toutes » : elle demande « Pour qui ? »", () => {
    render(<Accueil />);
    fireEvent.click(screen.getByRole("button", { name: /pme\.capture\.photo/ }));
    expect(navigate).toHaveBeenCalledWith({ to: "/pme/capturer" });
    expect(afficherSociete).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: "pme.toutes.pourQuelleSociete" })).toBeNull();
  });

  it("« Me demander » ouvre Malica sur toutes les sociétés, sans choisir d'abord", () => {
    render(<Accueil />);
    fireEvent.click(screen.getByRole("button", { name: "pme.home.demander" }));
    expect(navigate).toHaveBeenCalledWith({ to: "/pme/malica" });
    expect(afficherSociete).not.toHaveBeenCalled();
  });

  it("montre « Vos dossiers », avec les pièces de toutes les sociétés", () => {
    render(<Accueil />);
    expect(screen.getByText("pme.home.dossiers")).toBeTruthy();
    expect(railDesDossiers).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pieces: [
          expect.objectContaining({ id: "p-alpha" }),
          expect.objectContaining({ id: "p-beta" }),
        ],
      }),
    );
  });

  it("n'est plus l'ancien écran consolidé", () => {
    render(<Accueil />);
    for (const ancien of [
      "pme.notifs.onglet.aTraiter",
      "pme.toutes.vosSocietes",
      "pme.toutes.prochainesEcheances",
      "pme.toutes.voirMesSocietes",
    ])
      expect(screen.queryByText(ancien)).toBeNull();
  });
});

describe("l'ancienne adresse « Mes sociétés »", () => {
  it("passe la vue sur « Toutes » et ouvre l'accueil", async () => {
    const { Route: Ancienne } = await import("@/routes/_authenticated/pme.societes");
    const Vers = (Ancienne as unknown as { options: { component: ComponentType } }).options
      .component;
    render(<Vers />);
    expect(afficherSociete).toHaveBeenCalledWith(null);
    expect(versOu).toHaveBeenCalledWith("/pme");
  });
});
