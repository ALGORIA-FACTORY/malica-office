// @vitest-environment jsdom
/**
 * Les réglages de la comptabilité, en lignes : chacune dit sa valeur lue en base et s'ouvre,
 * pour l'expert, dans une fenêtre de côté.
 *
 * Garantit qu'une fenêtre n'écrit que sa part et reconduit le reste (dont le seuil du conseil),
 * qu'annuler ne persiste rien, qu'elle ne se ferme qu'après un enregistrement réussi — quand la
 * coche du bouton a fini — et garde la saisie sur un échec, que rien de changé n'offre rien à
 * enregistrer, et que chaque borne franchie se dit.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ lire: vi.fn(), ecrire: vi.fn(), preference: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: () => null,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (k: string, v?: Record<string, unknown>) => (v ? `${k} ${JSON.stringify(v)}` : k),
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({
    org: {
      id: "cabinet",
      name: "Compta",
      legalId: null,
      adresse: null,
      jurisdiction: "pack",
      currency: "devise",
    },
  }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/components/malica/panneau-malica", () => ({
  panneauOuvertParDefaut: () => false,
  definirPanneauParDefaut: api.preference,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    parametrage: {
      reglagesCabinet: api.lire,
      definirReglagesCabinet: api.ecrire,
      plan: async () => [],
      fuseauDuCabinet: async () => ({ regle: false, fuseau: null, defaut: "Africa/Tunis" }),
    },
    acces: { monAcces: async () => ({ role: "expert" }) },
    referential: { activePack: async () => ({ version: "test" }) },
    collab: { members: async () => [], invitations: async () => [] },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.reglages";

const reglage = {
  seuilConfianceLot: 0.9,
  seuilConfianceRevue: 0.7,
  doubleValidationAuDela: null,
  propositionsProactives: true,
  capaciteDossiers: 8,
  ton: "sobre",
  seuilCertitudeConseil: 0.8,
  regle: true,
};
const ENTREE = {
  tenantId: "cabinet",
  seuilConfianceLot: 0.9,
  seuilConfianceRevue: 0.7,
  doubleValidationAuDela: null,
  propositionsProactives: true,
  capaciteDossiers: 8,
  ton: "sobre",
  seuilCertitudeConseil: 0.8,
};

function monter() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Component = Route.options.component!;
  render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  );
}
/**
 * jsdom ne joue pas les animations : la fin de la coche se signale à la main. Sans
 * `AnimationEvent` dans jsdom, React écoute la forme préfixée : les deux partent.
 */
function finDeLaCoche(bouton: HTMLElement) {
  for (const nom of ["animationend", "webkitAnimationEnd"]) {
    const fin = new Event(nom, { bubbles: true });
    Object.defineProperty(fin, "animationName", { value: "bouton-enregistrer-tient" });
    bouton.querySelector(".coche")!.dispatchEvent(fin);
  }
}
async function ouvrir(titre: string) {
  fireEvent.click(await screen.findByRole("button", { name: `cab.settings.regler · ${titre}` }));
  return within(screen.getByRole("dialog"));
}
const champ = (fenetre: ReturnType<typeof within>, label: string) =>
  fenetre.getByLabelText(label, { selector: "input" }) as HTMLInputElement;
const enregistrerDe = (fenetre: ReturnType<typeof within>) =>
  fenetre.getByRole("button", { name: "cab.settings.enregistrer" }) as HTMLButtonElement;

beforeEach(() => {
  vi.resetAllMocks();
  api.lire.mockResolvedValue(reglage);
  api.ecrire.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("les réglages se lisent en lignes", () => {
  it("chaque ligne dit sa valeur lue en base", async () => {
    monter();
    expect(await screen.findByText("90 % · 70 %")).toBeTruthy();
    expect(screen.getByText("cab.settings.doubleValidation.jamais")).toBeTruthy();
    expect(screen.getByText('cab.settings.capacite.valeur {"count":8}')).toBeTruthy();
    expect(screen.getByText("cab.settings.ton.sobre")).toBeTruthy();
  });
});

describe("une fenêtre n'écrit que sa part", () => {
  it("annuler ne persiste rien", async () => {
    monter();
    const f = await ouvrir("cab.settings.g.supervision");
    fireEvent.change(champ(f, "cab.settings.seuilLot"), { target: { value: "95" } });
    fireEvent.click(f.getByRole("button", { name: "common.cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.ecrire).not.toHaveBeenCalled();
  });

  it("garde la saisie sur un échec, puis se ferme après la coche d'un succès", async () => {
    api.ecrire.mockRejectedValueOnce(new Error("connexion interrompue"));
    monter();
    const f = await ouvrir("cab.settings.g.supervision");
    const lot = champ(f, "cab.settings.seuilLot");
    fireEvent.change(lot, { target: { value: "95" } });
    fireEvent.click(enregistrerDe(f));
    await f.findByRole("alert");
    expect(lot.value).toBe("95");
    const bouton = enregistrerDe(f);
    fireEvent.click(bouton);
    await waitFor(() => expect(bouton.dataset["etat"]).toBe("fait"));
    expect(api.ecrire).toHaveBeenLastCalledWith({ ...ENTREE, seuilConfianceLot: 0.95 });
    finDeLaCoche(bouton);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("rien de changé, rien à enregistrer", async () => {
    monter();
    const f = await ouvrir("cab.settings.g.supervision");
    expect(enregistrerDe(f).disabled).toBe(true);
    fireEvent.change(champ(f, "cab.settings.seuilLot"), { target: { value: "95" } });
    expect(enregistrerDe(f).disabled).toBe(false);
    fireEvent.change(champ(f, "cab.settings.seuilLot"), { target: { value: "90" } });
    expect(enregistrerDe(f).disabled).toBe(true);
  });

  it("le second regard passe de « Jamais » à un montant", async () => {
    monter();
    const f = await ouvrir("cab.settings.doubleValidation.titre");
    fireEvent.click(f.getByRole("radio", { name: "cab.settings.doubleValidation.auDela" }));
    fireEvent.change(champ(f, "cab.settings.doubleValidation"), { target: { value: "5000" } });
    fireEvent.click(enregistrerDe(f));
    await waitFor(() =>
      expect(api.ecrire).toHaveBeenCalledWith({ ...ENTREE, doubleValidationAuDela: "5000" }),
    );
  });

  it("Malica : le panneau se range sur l'appareil une fois la base d'accord", async () => {
    monter();
    const f = await ouvrir("cab.settings.g.malica");
    fireEvent.click(f.getByRole("switch", { name: "cab.settings.panneau" }));
    fireEvent.click(enregistrerDe(f));
    await waitFor(() => expect(api.preference).toHaveBeenCalledWith("cabinet", true));
    expect(api.ecrire).toHaveBeenCalledWith(ENTREE);
  });
});

describe("une valeur hors bornes dit sa borne (recette du 11 novembre 2026, 5.2)", () => {
  it("une borne de revue au-dessus de la borne de lot est refusée", async () => {
    monter();
    const f = await ouvrir("cab.settings.g.supervision");
    fireEvent.change(champ(f, "cab.settings.seuilRevue"), { target: { value: "99" } });
    expect(enregistrerDe(f).disabled).toBe(true);
    expect(f.getByRole("alert").textContent).toContain("relation.seuilsInvalides");
    expect(api.ecrire).not.toHaveBeenCalled();
  });

  it("500 % pour un seuil : le bouton est gris ET la borne se dit", async () => {
    monter();
    const f = await ouvrir("cab.settings.g.supervision");
    fireEvent.change(champ(f, "cab.settings.seuilLot"), { target: { value: "500" } });
    expect(enregistrerDe(f).disabled).toBe(true);
    expect(f.getByRole("alert").textContent).toContain("cab.settings.borne.pourcentage");
  });

  it("une capacité de zéro dit qu'il faut au moins 1", async () => {
    monter();
    const f = await ouvrir("cab.settings.capacite");
    fireEvent.change(champ(f, "cab.settings.capacite"), { target: { value: "0" } });
    expect(f.getByRole("alert").textContent).toContain("cab.settings.borne.capacite");
  });
});
