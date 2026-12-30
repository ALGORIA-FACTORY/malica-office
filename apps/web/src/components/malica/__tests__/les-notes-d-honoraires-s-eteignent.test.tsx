// @vitest-environment jsdom
/**
 * Les notes d'honoraires s'éteignent à la tour (décision du dirigeant,
 * 12 novembre 2026 — recette du 11, point 7.4).
 *
 * Éteintes, l'écran de la comptabilité ne montre rien d'elles : ni la
 * facturation ni la trésorerie de la page Honoraires (« Bientôt »), ni l'onglet « Factures » de
 * la fiche client, ni l'adresse d'une facture. Ce qui ne s'éteint pas reste :
 * l'onglet « Mandat et honoraires » et « Ce que vous réglez à Malica ».
 * Allumées, tout revient. La tour, elle, montre l'interrupteur et ne le
 * bascule jamais sans motif.
 */
import type {
  ClientSummary,
  EtatDesFonctions,
  SyntheseHonoraires,
} from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const monde = vi.hoisted(() => ({
  ouvertes: false,
  panne: false,
  recherche: {} as Record<string, string>,
  fonctions: {} as Record<string, unknown>,
  droits: ["cabinet.abonnements", "honoraires.mandat"],
}));
const appels = vi.hoisted(() => ({
  facture: vi.fn(async () => null),
  synthese: vi.fn((): Promise<unknown> => new Promise(() => undefined)),
  reglerFonction: vi.fn(async () => ({})),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => monde.recherche,
    useParams: () => ({ factureId: "f1" }),
  }),
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: "idle" }),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  Navigate: ({ to }: { to: string }) => <p data-redirige={to} />,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "pack", currency: "TND" } }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({
    data: { role: "expert", droits: monde.droits },
  }),
  aLeDroit: (a: { droits?: string[] } | undefined, d: string) => a?.droits?.includes(d) ?? false,
}));

const CLIENT = {
  tenantId: "pme-1",
  name: "Atelier Samia",
  legalId: "1234567A/A/M/000",
  engagementStatus: "actif",
} as unknown as ClientSummary;

/** Tout dépôt répond « rien » ; seules les lectures utiles ici disent quelque chose. */
const vide = async () => [];
const depot = (methodes: Record<string, unknown>) =>
  new Proxy(methodes, { get: (cible, nom: string) => cible[nom] ?? vide });
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {
        honoraires: depot({
          notesOuvertes: async () => {
            if (monde.panne) throw new Error("réseau coupé");
            return monde.ouvertes;
          },
          facture: appels.facture,
          synthese: appels.synthese,
        }),
        supervision: depot({ listClients: async () => [CLIENT] }),
        identity: depot({ ficheCourante: async () => null }),
        referential: depot({ activePack: async () => null }),
        tour: depot({
          fonctions: async () => monde.fonctions,
          reglerFonction: appels.reglerFonction,
        }),
      } as Record<string, unknown>,
      { get: (cible, nom: string) => cible[nom] ?? depot({}) },
    ),
}));

import { FicheEnOnglets } from "./fiche-en-onglets";
import { LesFonctionsDuProduit } from "@/components/malica/tour/fonctions";
import { Route as RouteHonoraires } from "@/routes/_authenticated/cabinet.honoraires";
import { Route as RouteFacture } from "@/routes/_authenticated/cabinet.facture.$factureId";

const composant = (route: unknown) =>
  (route as { options: { component: () => ReactNode } }).options.component;

function rendre(noeud: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{noeud}</QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(monde, { ouvertes: false, panne: false, recherche: {}, fonctions: {} });
});

describe("la page Honoraires", () => {
  const Page = composant(RouteHonoraires);
  const bouton = (cle: string) =>
    screen.getByRole<HTMLButtonElement>("button", { name: new RegExp(`^${cle}`) });

  it("éteintes : Facturation et Trésorerie se disent « Bientôt », rien n'est lu", async () => {
    monde.recherche = { vue: "facturation" };
    rendre(<Page />);
    await screen.findByText("cab.nav.honoraires");
    expect(bouton("cab.hono.tab.facturation").disabled).toBe(true);
    expect(bouton("cab.hono.tab.tresorerie").disabled).toBe(true);
    expect(screen.getAllByText("cab.hono.bientot")).toHaveLength(2);
    expect(screen.queryByText("cab.hono.nouvelle")).toBeNull();
    expect(appels.synthese).not.toHaveBeenCalled();
  });

  it("allumées : Facturation et Trésorerie s'ouvrent", async () => {
    monde.ouvertes = true;
    monde.recherche = { vue: "tresorerie" };
    rendre(<Page />);
    await waitFor(() => expect(bouton("cab.hono.tab.tresorerie").disabled).toBe(false));
    expect(bouton("cab.hono.tab.facturation").disabled).toBe(false);
    expect(screen.queryByText("cab.hono.bientot")).toBeNull();
  });
});

describe("les chiffres du mois", () => {
  const Page = composant(RouteHonoraires);
  const SYNTHESE: SyntheseHonoraires = {
    mois: "2026-11",
    devise: "TND",
    factureHt: "0.000",
    factureTtc: "0.000",
    nbFactures: 0,
    nbAvoirs: 0,
    encaisse: "0.000",
    nbEncaissements: 0,
    retenu: "0.000",
    aRendre: "0.000",
    nbARendre: 0,
    resteDu: "0.000",
    nbOuvertes: 0,
    enRetard: "0.000",
    nbRetard: 0,
    tauxEncaissement: null,
    nbBrouillons: 0,
  };
  const lire = async (nbFactures: number) => {
    monde.ouvertes = true;
    monde.recherche = { vue: "facturation" };
    appels.synthese.mockResolvedValueOnce({ ...SYNTHESE, nbFactures });
    rendre(<Page />);
    await screen.findByText(new RegExp(`cab.hono.kpi.facture.ctx.*"count":${nbFactures}`));
    return screen.queryByText(/cab\.hono\.taux\.aucun/);
  };

  it("sans facture émise, « Rien n'a été facturé »", async () => {
    expect(await lire(0)).toBeTruthy();
  });

  it("avec une facture émise, fût-elle annulée, jamais « Rien n'a été facturé »", async () => {
    expect(await lire(1)).toBeNull();
  });
});

describe("les avoirs, les retenues et l'argent à rendre du mois", () => {
  const Page = composant(RouteHonoraires);

  it("se lisent à part des factures et de l'argent reçu", async () => {
    monde.ouvertes = true;
    monde.recherche = { vue: "facturation" };
    appels.synthese.mockResolvedValueOnce({
      mois: "2026-11",
      devise: "TND",
      factureHt: "500.000",
      factureTtc: "596.000",
      nbFactures: 2,
      nbAvoirs: 1,
      encaisse: "578.150",
      nbEncaissements: 1,
      retenu: "17.850",
      aRendre: "120.000",
      nbARendre: 1,
      resteDu: "0.000",
      nbOuvertes: 0,
      enRetard: "0.000",
      nbRetard: 0,
      tauxEncaissement: "0.9701",
      nbBrouillons: 0,
    } satisfies SyntheseHonoraires);
    rendre(<Page />);
    expect(
      await screen.findByText(/kpi\.facture\.ctx.*"count":2.*kpi\.avoirs.*"count":1/),
    ).toBeTruthy();
    expect(screen.getByText(/kpi\.encaisse\.ctx.*kpi\.retenu.*17,850/)).toBeTruthy();
    expect(screen.getByText(/aRendre\.mois.*120,000/)).toBeTruthy();
  });
});

describe("l'interrupteur illisible", () => {
  const attendreLaLecture = (page: ReactNode) => {
    monde.panne = true;
    rendre(page);
    return waitFor(() => expect(screen.queryByText("common.loading")).toBeNull());
  };

  it("la page Honoraires ne dit pas « Bientôt » : elle n'en sait rien", async () => {
    monde.recherche = { vue: "facturation" };
    const Page = composant(RouteHonoraires);
    await attendreLaLecture(<Page />);
    await waitFor(() => expect(screen.queryAllByText("cab.hono.bientot")).toHaveLength(0));
  });

  it("l'adresse d'une facture ne ramène pas ailleurs", async () => {
    const Page = composant(RouteFacture);
    await attendreLaLecture(<Page />);
    expect(document.querySelector("[data-redirige]")).toBeNull();
    expect(document.body.textContent).not.toBe("");
  });
});

describe("la fiche d'un client", () => {
  const fiche = (ongletInitial: "societe" | "factures") => (
    <FicheEnOnglets
      client={CLIENT}
      etat={undefined}
      mandat={undefined}
      offres={[]}
      expert
      ongletInitial={ongletInitial}
      annoncer={() => undefined}
      societesDeLaLicence={[]}
    />
  );

  it("éteintes : pas d'onglet « Factures », même demandé par l'adresse ; « Mandat et honoraires » reste", async () => {
    rendre(fiche("factures"));
    const mandat = await screen.findByRole("tab", { name: "cab.cli.onglet.mandat" });
    // Il reste visible, grisé et marqué « Bientôt ».
    expect((mandat as HTMLButtonElement).disabled).toBe(true);
    expect(mandat.getAttribute("title")).toBe("cab.hono.bientot");
    expect(screen.queryByRole("tab", { name: "cab.cli.onglet.factures" })).toBeNull();
    expect(
      screen.getByRole("tab", { name: "cab.cli.onglet.societe" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.queryByRole("link", { name: "cab.hono.nouvelle" })).toBeNull();
  });

  it("allumées : l'onglet « Factures » revient", async () => {
    monde.ouvertes = true;
    rendre(fiche("societe"));
    expect(await screen.findByRole("tab", { name: "cab.cli.onglet.factures" })).toBeTruthy();
  });
});

describe("la facture neuve, depuis la fiche d'un client", () => {
  const auxFactures = async () => {
    monde.ouvertes = true;
    rendre(
      <FicheEnOnglets
        client={CLIENT}
        etat={undefined}
        mandat={undefined}
        offres={[]}
        expert
        ongletInitial="factures"
        annoncer={() => undefined}
        societesDeLaLicence={[]}
      />,
    );
    await screen.findByText("cab.cli.factures.vide");
    return screen.queryByText("cab.hono.nouvelle");
  };

  it("se propose à qui peut facturer, et à lui seul", async () => {
    expect(await auxFactures()).toBeNull();
    cleanup();
    const sans = monde.droits;
    monde.droits = [...sans, "honoraires.facturer"];
    const lien = await auxFactures();
    monde.droits = sans;
    expect(lien).toBeTruthy();
  });
});

describe("l'adresse d'une facture d'honoraires", () => {
  const Page = composant(RouteFacture);

  it("éteintes : ramène à la page Honoraires, sans lire la facture", async () => {
    rendre(<Page />);
    await waitFor(() =>
      expect(document.querySelector("[data-redirige]")?.getAttribute("data-redirige")).toBe(
        "/cabinet/honoraires",
      ),
    );
    expect(appels.facture).not.toHaveBeenCalled();
  });

  it("allumées : lit la facture", async () => {
    monde.ouvertes = true;
    rendre(<Page />);
    await waitFor(() => expect(appels.facture).toHaveBeenCalledWith("f1"));
    expect(document.querySelector("[data-redirige]")).toBeNull();
  });
});

describe("la carte « Fonctions du produit » de la tour", () => {
  const LIVREE: EtatDesFonctions = {
    notes_honoraires: {
      actif: false,
      motif: "Éteinte jusqu'après la production",
      decide_le: "2026-11-12T00:00:00.000Z",
      decide_par_email: null,
      decide_par_nom: null,
    },
  };

  async function carte(etat: EtatDesFonctions) {
    monde.fonctions = etat;
    rendre(<LesFonctionsDuProduit />);
    return waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-fonction="notes_honoraires"]');
      if (!el?.querySelector("[data-etat]")) throw new Error("carte absente");
      return el;
    });
  }

  it("dit l'état livré : éteinte, décidée à la livraison, avec son motif", async () => {
    const c = await carte(LIVREE);
    expect(within(c).getByText("tour.fonctions.notes_honoraires")).toBeTruthy();
    expect(c.querySelector("[data-etat]")!.textContent).toContain("tour.fonctions.etat.eteinte");
    expect(c.querySelector("[data-par]")!.textContent).toBe("tour.facturation.parLaLivraison");
    expect(c.querySelector("[data-motif]")!.textContent).toContain("jusqu'après la production");
  });

  it("n'allume jamais sans motif ; avec un motif, transmet la fonction, l'état et le motif", async () => {
    const c = await carte(LIVREE);
    const allumer = within(c).getByRole<HTMLButtonElement>("button", {
      name: "tour.fonctions.allumer",
    });
    expect(allumer.disabled).toBe(true);
    fireEvent.change(within(c).getByLabelText("common.motif"), { target: { value: "  " } });
    expect(allumer.disabled).toBe(true);
    fireEvent.change(within(c).getByLabelText("common.motif"), {
      target: { value: "Rallumage après la production" },
    });
    fireEvent.click(allumer);
    await waitFor(() =>
      expect(appels.reglerFonction).toHaveBeenCalledWith(
        "notes_honoraires",
        true,
        "Rallumage après la production",
      ),
    );
  });

  it("allumée : propose d'éteindre, et nomme qui a décidé", async () => {
    const c = await carte({
      notes_honoraires: {
        ...LIVREE.notes_honoraires!,
        actif: true,
        decide_par_nom: "Wissem",
      },
    });
    expect(c.querySelector("[data-etat]")!.className).toContain("text-signal-ok");
    expect(c.querySelector("[data-par]")!.textContent).toContain("Wissem");
    expect(within(c).getByRole("button", { name: "tour.fonctions.eteindre" })).toBeTruthy();
  });
});
