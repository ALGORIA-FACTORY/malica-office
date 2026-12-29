// @vitest-environment jsdom
/**
 * L'écran d'une note d'honoraires émise (recette du 3 décembre 2026).
 *
 * E-01 — « Enregistrer l'encaissement » part une seule fois.
 *
 * Le bouton n'était grisé qu'au rendu qui suit `isPending` : un double clic
 * partait avant, et posait deux encaissements. La base refuse désormais le
 * second (verrou de la note) ; l'écran, lui, ne l'envoie plus : le bouton se
 * grise dès le premier clic, et un second envoi du formulaire ne part pas.
 * Après un refus, le geste redevient possible.
 *
 * E-02 — la note numérotée se télécharge en PDF, au nom de son numéro ; un
 * brouillon n'a pas de bouton. Le dessin lui-même est éprouvé par
 * `capabilities/__tests__/la-note-d-honoraires-en-pdf.test.ts`.
 */
import type { FactureHonorairesDossier } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const appels = vi.hoisted(() => ({
  encaisser: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
  pdf: vi.fn((_: unknown) => undefined),
  enregistrer: vi.fn(async (_: Blob, nom: string) => ({ chemin: nom })),
  avoir: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
  emettre: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
  supprimerBrouillon: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
  facture: vi.fn(async (_: unknown) => null as unknown),
}));
const monde = vi.hoisted(() => ({ statut: "emise", reglee: false }));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/capabilities/facture-pdf", () => ({
  rendreFactureEnPdf: async (f: { fichier: string }) => {
    appels.pdf(f);
    return { blob: new Blob(["%PDF"]), name: f.fichier };
  },
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({
  enregistrerUnFichier: appels.enregistrer,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ factureId: "f1" }),
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  Navigate: ({ to }: { to: string }) => <p data-redirige={to} />,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "pack", currency: "TND" } }),
  useMalicaPanel: vi.fn(),
}));

const FACTURE: FactureHonorairesDossier = {
  id: "f1",
  tenantId: "cabinet",
  clientTenantId: "pme-1",
  clientName: "Atelier Samia",
  mandatId: null,
  numero: "H-2026-0003",
  periodeDu: "2026-11-01",
  periodeAu: "2026-11-30",
  statut: "emise",
  tauxTvaCode: "TVA_NORMAL",
  tauxTva: "0.19",
  totalHt: "713.000",
  totalTva: "135.470",
  droitsFixes: "1.000",
  droitsLibelle: "Droit de timbre",
  totalTtc: "849.470",
  encaisse: "0.000",
  devise: "TND",
  emiseLe: "2026-12-03",
  echeanceLe: "2099-01-02",
  payeeLe: null,
  annuleeLe: null,
  avoirDe: null,
  createdAt: "2026-12-03T00:00:00.000Z",
  cabinet: { name: "Cabinet d'essai", legalId: "1234567A/A/M/000" },
  client: { name: "Atelier Samia", legalId: "7654321B/A/M/000" },
  mandat: null,
  lignes: [],
  encaissements: [],
  mentions: [],
};

const LIGNE = {
  id: "l1",
  ordre: 1,
  libelle: "Forfait d'essai",
  quantite: "1.000",
  prixUnitaire: "713.000",
  montantHt: "713.000",
};

const vide = async () => [];
const depot = (methodes: Record<string, unknown>) =>
  new Proxy(methodes, { get: (cible, nom: string) => cible[nom] ?? vide });
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {
        honoraires: depot({
          notesOuvertes: async () => true,
          facture: appels.facture,
          encaisser: appels.encaisser,
          avoir: appels.avoir,
          emettre: appels.emettre,
          supprimerBrouillon: appels.supprimerBrouillon,
        }),
        referential: depot({ activePack: async () => null }),
      } as Record<string, unknown>,
      { get: (cible, nom: string) => cible[nom] ?? depot({}) },
    ),
}));

import { Route } from "@/routes/_authenticated/cabinet.facture.$factureId";

/** La note telle que la base la rend, selon l'état du monde. */
function noteDuMonde(): FactureHonorairesDossier {
  if (monde.statut === "brouillon")
    return { ...FACTURE, statut: "brouillon", numero: null, emiseLe: null, lignes: [LIGNE] };
  if (monde.statut === "avoir")
    return {
      ...FACTURE,
      numero: "H-2026-0008",
      emiseLe: "2026-12-20",
      avoirDe: "f0",
      totalTtc: "-849.470",
    };
  if (monde.statut === "annulee") return { ...ANNULEE, id: "f1", ...(monde.reglee ? REGLEE : {}) };
  return { ...FACTURE, ...(monde.reglee ? REGLEE : {}) };
}

/** Deux règlements reçus : leur somme (300,000) ne se lit sur aucune de leurs lignes. */
const REGLEE = {
  encaisse: "300.000",
  encaissements: ["100.000", "200.000"].map((montant, i) => ({
    id: `e${i}`,
    montant,
    encaisseLe: "2026-12-10",
    moyen: "virement",
    reference: null,
  })),
};

/** La note que l'avoir annule, telle que la même porte la rend. */
const ANNULEE: FactureHonorairesDossier = {
  ...FACTURE,
  id: "f0",
  statut: "annulee",
  annuleeLe: "2026-12-20",
};

const Page = (Route as unknown as { options: { component: () => ReactNode } }).options.component;

function rendre() {
  appels.facture.mockImplementation(async (id) => (id === "f0" ? ANNULEE : noteDuMonde()));
  afficher();
}

function afficher() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
}

async function ouvrirLeFormulaire() {
  rendre();
  fireEvent.click(await screen.findByText("cab.hono.facture.encaisser"));
  return screen.getByText("cab.hono.encaisser.valider").closest("button")!;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(monde, { statut: "emise", reglee: false });
});

describe("le formulaire d'encaissement", () => {
  it("un double clic n'envoie qu'un encaissement, et le bouton se grise dès le premier", async () => {
    const bouton = await ouvrirLeFormulaire();
    const formulaire = bouton.closest("form")!;
    // Deux envois dans la même tâche, avant tout rendu : ce que fait un double clic.
    act(() => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(bouton.hasAttribute("disabled")).toBe(true);
    await act(async () => undefined);
    expect(appels.encaisser).toHaveBeenCalledTimes(1);
  });

  it("après un refus, le geste redevient possible", async () => {
    appels.encaisser.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error("refus.honoraires.trop_percu"), {})),
    );
    const bouton = await ouvrirLeFormulaire();
    const formulaire = bouton.closest("form")!;
    await act(async () => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(bouton.hasAttribute("disabled")).toBe(false);
    await act(async () => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(appels.encaisser).toHaveBeenCalledTimes(2);
  });
});

describe("le PDF de la note", () => {
  it("émise : « Télécharger en PDF » enregistre le fichier au nom du numéro", async () => {
    rendre();
    fireEvent.click(await screen.findByText("cab.hono.facture.pdf"));
    await waitFor(() => expect(appels.enregistrer).toHaveBeenCalledTimes(1));
    expect(appels.enregistrer.mock.calls[0]![1]).toBe("H-2026-0003.pdf");
  });

  it("brouillon : pas de bouton", async () => {
    monde.statut = "brouillon";
    rendre();
    await screen.findByText("cab.hono.facture.emettre");
    expect(screen.queryByText("cab.hono.facture.pdf")).toBeNull();
  });
});

describe("après la recette du 4 décembre", () => {
  it("N-02 : un double clic sur « Émettre l'avoir » n'envoie qu'un avoir, et le bouton se grise", async () => {
    rendre();
    fireEvent.click(await screen.findByText("cab.hono.facture.avoir"));
    const bouton = screen.getByText("cab.hono.facture.avoir.confirmer").closest("button")!;
    act(() => {
      bouton.click();
      bouton.click();
    });
    expect(bouton.hasAttribute("disabled")).toBe(true);
    await act(async () => undefined);
    expect(appels.avoir).toHaveBeenCalledTimes(1);
  });

  it("N-01 : après un refus d'encaissement, la note est relue", async () => {
    appels.encaisser.mockImplementationOnce(() =>
      Promise.reject(new Error("refus.honoraires.encaissable")),
    );
    const bouton = await ouvrirLeFormulaire();
    const lectures = appels.facture.mock.calls.length;
    await act(async () => {
      bouton
        .closest("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(appels.facture.mock.calls.length).toBeGreaterThan(lectures));
  });

  it("au-delà du reste dû, l'écran le dit lui-même et rien ne part", async () => {
    const bouton = await ouvrirLeFormulaire();
    const champ = bouton.closest("form")!.querySelector<HTMLInputElement>('input[type="number"]')!;
    fireEvent.change(champ, { target: { value: "900" } });
    await act(async () => {
      bouton
        .closest("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(appels.encaisser).not.toHaveBeenCalled();
    expect(screen.getByText(/refus\.honoraires\.trop_percu/)).toBeTruthy();
    expect(bouton.closest("form")!.noValidate).toBe(true);
  });

  it("N-05 : un avoir s'intitule « Avoir », sans échéance", async () => {
    monde.statut = "avoir";
    rendre();
    expect(await screen.findByText(/cab\.hono\.facture\.titre\.avoir/)).toBeTruthy();
    expect(screen.queryByText(/cab\.hono\.facture\.echeance/)).toBeNull();
  });
});

describe("un geste définitif sur un brouillon se confirme", () => {
  it.each([
    ["cab.hono.facture.emettre", "emettre"],
    ["cab.hono.facture.supprimer", "supprimerBrouillon"],
  ] as const)("%s : le premier clic demande, il ne fait pas", async (libelle, porte) => {
    monde.statut = "brouillon";
    // Une boîte du navigateur vaudrait confirmation : la personne y répond « non ».
    const boite = vi.fn(() => false);
    vi.stubGlobal("confirm", boite);
    try {
      rendre();
      const bouton = (await screen.findByText(libelle)).closest("button")!;
      expect(bouton.disabled).toBe(false);
      const avant = screen.getAllByRole("button").length;
      await act(async () => void fireEvent.click(bouton));
      expect(appels[porte]).not.toHaveBeenCalled();
      // Et la question est posée : une boîte, ou de nouveaux boutons à l'écran.
      expect(boite.mock.calls.length + screen.getAllByRole("button").length).toBeGreaterThan(avant);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("un avoir nomme la note qu'il annule", () => {
  it("le PDF porte son numéro et sa date", async () => {
    monde.statut = "avoir";
    rendre();
    fireEvent.click(await screen.findByText("cab.hono.facture.pdf"));
    await waitFor(() => expect(appels.pdf).toHaveBeenCalledTimes(1));
    const imprime = JSON.stringify(appels.pdf.mock.calls[0]![0]);
    expect(imprime).toContain("H-2026-0008");
    expect(imprime).toContain(ANNULEE.numero);
    expect(imprime).toContain("03/12/2026");
  });

  it("l'écran porte son numéro", async () => {
    monde.statut = "avoir";
    rendre();
    await screen.findByText("H-2026-0008");
    await waitFor(() => expect(document.body.textContent).toContain(ANNULEE.numero));
  });
});

describe("annuler une note déjà réglée", () => {
  const sommesDites = () => (document.body.textContent ?? "").split("300,000").length - 1;

  it("avant l'avoir, l'avertissement dit la somme déjà encaissée", async () => {
    monde.reglee = true;
    rendre();
    const bouton = await screen.findByText("cab.hono.facture.avoir");
    const avant = sommesDites();
    fireEvent.click(bouton);
    await screen.findByText("cab.hono.facture.avoir.confirmer");
    expect(sommesDites()).toBeGreaterThan(avant);
  });

  it("après l'avoir, la note annulée dit encore la somme reçue du client", async () => {
    Object.assign(monde, { statut: "annulee", reglee: true });
    rendre();
    await screen.findByText("cab.hono.statut.annulee");
    expect(sommesDites()).toBeGreaterThan(0);
  });
});

describe("la note qui ne se lit pas", () => {
  it("absente : l'écran le dit", async () => {
    appels.facture.mockImplementation(async () => null);
    afficher();
    expect(await screen.findByText("cab.hono.facture.introuvable")).toBeTruthy();
  });

  it("en panne : l'écran dit la panne, jamais que la note n'existe pas", async () => {
    appels.facture.mockImplementation(async () => Promise.reject(new Error("réseau coupé")));
    afficher();
    await waitFor(() => expect(appels.facture).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("common.loading")).toBeNull());
    expect(screen.queryByText("cab.hono.facture.introuvable")).toBeNull();
    expect(document.body.textContent).not.toBe("");
  });
});
