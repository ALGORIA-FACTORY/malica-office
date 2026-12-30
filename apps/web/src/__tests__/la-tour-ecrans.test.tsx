// @vitest-environment jsdom
/**
 * Les écrans de la tour (2 novembre 2026) : la garde, la liste des cabinets,
 * la liste des PME et sa fiche « Gérer », et l'entrée « La tour » de Mon
 * espace — montrée aux seuls opérateurs.
 *
 * Données d'essai fictives. Le routeur est remplacé par un double minimal :
 * l'adresse (`search`, `params`) se règle par épreuve, et `navigate` est espionné.
 */
import { MESSAGES } from "@malica/socle/messages";
import type {
  CabinetDeLaTour,
  PmeDeLaTour,
  SocieteArchiveeDeLaTour,
} from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const adresse = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  params: {} as Record<string, string>,
  path: "/tour/cabinets",
  navigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => adresse.search,
    useParams: () => adresse.params,
    useNavigate: () => adresse.navigate,
  }),
  Link: ({
    children,
    to,
    className,
    ...reste
  }: {
    children: ReactNode;
    to: string;
    className?: string;
    params?: Record<string, string>;
  }) => (
    <a
      href={to}
      className={className}
      data-lien={to}
      {...{ "aria-current": reste["aria-current" as never] }}
    >
      {children}
    </a>
  ),
  Outlet: () => <div data-outlet />,
  redirect: (o: unknown) => o,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: adresse.path } }),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/components/malica/LanguageSwitcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("@/components/malica/mon-espace-parti", () => ({ MonEspaceParti: () => null }));

const cabinet = (
  id: string,
  nom: string,
  etat: CabinetDeLaTour["etat"] = null,
): CabinetDeLaTour => ({
  id,
  nom,
  matricule: null,
  juridiction: "TN",
  devise: "TND",
  etat,
  reste_du: etat === "en_retard" ? "240.000" : "0",
  devise_du: etat === "en_retard" ? "TND" : null,
  echeance_le: null,
});

const pme = (id: string, nom: string, reste: Partial<PmeDeLaTour> = {}): PmeDeLaTour => ({
  id,
  nom,
  matricule: `MF-${id}`,
  devise: "TND",
  cabinet_id: null,
  cabinet_nom: null,
  paye_par_cabinet: false,
  origine_abonnement: "direct",
  licence_id: `lic-${id}`,
  offre_code: "solo",
  offre_libelle: "Solo",
  statut: "active",
  lectures_consommees: 10,
  lectures_droit: 100,
  documents: 12,
  transmis_mois: 3,
  dernier_depot_le: "2026-11-01 09:00:00+00",
  etat: "payee",
  reste_du: "0",
  devise_du: null,
  echeance_le: null,
  couvert_au: null,
  offert: null,
  ...reste,
});

const donnees = vi.hoisted(() => ({
  plateforme: true,
  enPanne: false,
  clients: { cabinets: [] as CabinetDeLaTour[], pme: [] as PmeDeLaTour[] },
  archivees: [] as SocieteArchiveeDeLaTour[],
}));
const sort = vi.hoisted(
  () => (licence: string) =>
    licence === "lic-p2"
      ? { licence, ok: false, refus: "refus.avantage.deja_couvert" }
      : {
          licence,
          ok: true,
          effet: {
            du: "2026-12-26",
            au: "2027-01-25",
            nature: "package",
            offre: "Solo",
            offerte: "Premium",
            lectures: 280,
            couvert_au: "2027-01-05",
            couvert_par: "paye",
            a_payer_le: "2027-01-26",
            comptabilite: "Cabinet Atlas",
            retiree: { ttc: "11.710", devise: "TND" },
          },
        },
);
const gestes = vi.hoisted(() => ({
  suspendre: vi.fn(async () => ({})),
  reprendre: vi.fn(async () => ({})),
  offertArreter: vi.fn(async () => ({})),
  // La base : chaque licence reçoit son effet, sauf « lic-p2 », refusée par une clé.
  avantagesApercu: vi.fn(async (licences: string[]) => licences.map(sort)),
  avantagesAccorder: vi.fn(async (licences: string[]) => licences.map(sort)),
  grilleEnVigueur: vi.fn(async () => ({
    offres: [
      {
        code: "solo",
        rang: 2,
        libelle: "Solo",
        lectures_par_organisation: 70,
        sieges_inclus: 0,
        organisations_incluses: 1,
      },
      {
        code: "premium",
        rang: 4,
        libelle: "Premium",
        lectures_par_organisation: 140,
        sieges_inclus: 4,
        organisations_incluses: 2,
      },
    ],
    recharges: [],
  })),
  archiverOrganisation: vi.fn(async () => ({})),
  reactiverOrganisation: vi.fn(
    async (
      id: string,
    ): Promise<{ organisation_id: string; reactivee_le: string | null; deja_active: boolean }> => ({
      organisation_id: id,
      reactivee_le: "2026-12-02T10:00:00.000Z",
      deja_active: false,
    }),
  ),
  reglerLesPannes: vi.fn(async () => ({ le: "2026-11-23T12:00:00.000Z" })),
  cloreLeSignalement: vi.fn(async () => ({ le: "2026-11-23T12:00:00.000Z" })),
}));
const PANNES = vi.hoisted(() => [
  {
    source: "dossier",
    id: "p-2",
    tenant_id: "pme-1",
    societe: "Atelier Samia",
    ou: "routes/pme.piece",
    message: "lecture impossible",
    version: "0.2.119",
    plateforme: "Android 15",
    at: "2026-11-23T11:00:00.000Z",
  },
  {
    source: "dossier",
    id: "p-1",
    tenant_id: "pme-1",
    societe: "Atelier Samia",
    ou: "routes/pme.charges",
    message: "classement refusé",
    version: "0.2.119",
    plateforme: null,
    at: "2026-11-23T10:00:00.000Z",
  },
  {
    source: "personne",
    id: "s-1",
    tenant_id: null,
    societe: null,
    ou: "/pme/reglages",
    message: "le bouton ne répond pas",
    version: "web/0.2.119",
    plateforme: null,
    at: "2026-11-23T09:00:00.000Z",
  },
]);
const lirePannes = vi.hoisted(() => vi.fn());

vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    tour: {
      // La base répond oui ou non ; seule une panne lève.
      suisJePlateforme: async () => {
        if (donnees.enPanne) throw new Error("panne");
        return donnees.plateforme;
      },
      clients: async () => {
        if (donnees.enPanne) throw new Error("panne");
        return donnees.clients;
      },
      societesArchivees: async () => donnees.archivees,
      interventions: async () => [],
      pannes: lirePannes,
      ...gestes,
    },
    identity: { listMyOrganizations: async () => [{ id: "org-1", kind: "pme", name: "PME" }] },
    acces: {
      monAcces: async () => ({ role: "dirigeant", plateforme: donnees.plateforme, droits: [] }),
    },
  }),
}));

import { Route as Coquille } from "../routes/_authenticated/tour";
import { Route as Cabinets } from "../routes/_authenticated/tour.cabinets.index";
import { Route as Pme } from "../routes/_authenticated/tour.pme";
import { Route as MonEspace } from "../routes/_authenticated/mon-espace";
import { LeJournalDesPannes } from "@/components/malica/tour/journal-des-pannes";

const ecran = (r: unknown) => (r as { options: { component: ComponentType } }).options.component;

function monter(Ecran: ComponentType) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  donnees.plateforme = true;
  donnees.enPanne = false;
  donnees.clients = { cabinets: [], pme: [] };
  donnees.archivees = [];
  adresse.search = {};
  adresse.params = {};
  lirePannes.mockResolvedValue(PANNES);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("la garde de la tour", () => {
  it("un opérateur voit le menu de la tour", async () => {
    monter(ecran(Coquille));
    const menu = (await screen.findAllByRole("navigation"))[0]!;
    expect(within(menu).getByText("tour.menu.cabinets")).toBeTruthy();
    expect(within(menu).getByText("tour.menu.compte")).toBeTruthy();
  });

  it("un autre compte lit que la tour est réservée, et rien d'autre", async () => {
    donnees.plateforme = false;
    monter(ecran(Coquille));
    expect(await screen.findByText("tour.reserve")).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(document.querySelector("[data-outlet]")).toBeNull();
  });
});

describe("la tour quand le serveur ne répond pas", () => {
  beforeEach(() => {
    donnees.enPanne = true;
  });

  it("un opérateur lit l'échec, jamais que la tour est réservée, et réessaie", async () => {
    monter(ecran(Coquille));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("tour.reserve")).toBeNull();
    donnees.enPanne = false;
    fireEvent.click(screen.getByRole("button", { name: "common.reessayer" }));
    expect((await screen.findAllByRole("navigation")).length).toBeGreaterThan(0);
  });

  for (const [nom, Liste, vide] of [
    ["Cabinets", Cabinets, "tour.cabinets.vide.titre"],
    ["PME", Pme, "tour.pme.vide.titre"],
  ] as const)
    it(`${nom} : ni compteur à zéro, ni liste vide sous l'erreur`, async () => {
      monter(ecran(Liste));
      expect(await screen.findByRole("alert")).toBeTruthy();
      expect(screen.queryByText(vide)).toBeNull();
      expect(document.querySelector("[data-chiffre]")).toBeNull();
      expect(screen.queryByText("0")).toBeNull();
    });
});

describe("Mon espace n'ouvre plus la tour (5 novembre 2026)", () => {
  it("même un opérateur n'y trouve aucune entrée : la tour s'ouvre par son adresse", async () => {
    monter(ecran(MonEspace));
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector("[data-lien-tour]")).toBeNull();
    expect(screen.queryByText("tour.titre")).toBeNull();
  });
});

describe("Tour › Cabinets", () => {
  it("dit ce qui apparaîtra quand il n'y a aucun cabinet", async () => {
    monter(ecran(Cabinets));
    expect(await screen.findByText("tour.cabinets.vide.titre")).toBeTruthy();
  });

  it("liste chaque cabinet avec les offres de ses PME, ses comptes et son état", async () => {
    donnees.clients = {
      cabinets: [cabinet("c1", "Cabinet Atlas", "en_retard"), cabinet("c2", "Cabinet Béja")],
      pme: [
        pme("p1", "Alpha", {
          cabinet_id: "c1",
          cabinet_nom: "Cabinet Atlas",
          offre_libelle: "Team",
          offre_code: "team",
        }),
        pme("p2", "Bravo", {
          cabinet_id: "c1",
          cabinet_nom: "Cabinet Atlas",
          offre_libelle: "Team",
          offre_code: "team",
        }),
        pme("p3", "Charlie", {
          cabinet_id: "c1",
          cabinet_nom: "Cabinet Atlas",
          statut: "suspendue",
        }),
        pme("p4", "Delta"),
      ],
    };
    monter(ecran(Cabinets));
    const ligne = (await screen.findByText("Cabinet Atlas")).closest(
      "[data-cabinet]",
    ) as HTMLElement;
    expect(ligne.textContent).toContain("Team ×2 · Solo ×1");
    expect(ligne.querySelector('[data-etat="impaye"]')).toBeTruthy();
    const pmeKpi = document.querySelector('[data-chiffre="pme"]')!;
    expect(pmeKpi.textContent).toContain("3");
    const impayes = document.querySelector('[data-chiffre="impayes"]')!;
    expect(impayes.textContent).toContain("1");
    // La recherche ignore la casse et les accents.
    fireEvent.change(screen.getByLabelText("tour.chercher.cabinet"), { target: { value: "beja" } });
    expect(screen.queryByText("Cabinet Atlas")).toBeNull();
    expect(screen.getByText("Cabinet Béja")).toBeTruthy();
  });
});

describe("Tour › PME et leurs abonnements", () => {
  beforeEach(() => {
    donnees.clients = {
      cabinets: [cabinet("c1", "Cabinet Atlas")],
      pme: [
        pme("p1", "Alpha", { cabinet_id: "c1", cabinet_nom: "Cabinet Atlas" }),
        pme("p2", "Bravo", { etat: "en_retard", reste_du: "120.000", echeance_le: "2026-10-28" }),
        pme("p3", "Charlie", { lectures_consommees: 100 }),
        pme("p4", "Delta", { statut: "suspendue" }),
      ],
    };
  });

  it("dit ce qui apparaîtra quand aucune PME n'est inscrite", async () => {
    donnees.clients = { cabinets: [], pme: [] };
    monter(ecran(Pme));
    expect(await screen.findByText("tour.pme.vide.titre")).toBeTruthy();
  });

  it("compte chaque filtre, avec ou sans cabinet", async () => {
    monter(ecran(Pme));
    await screen.findByText("Alpha");
    const compte = (cle: string) =>
      document.querySelector(`[data-chiffre="${cle}"] .num`)!.textContent;
    // Des boutons ne vivent pas dans une liste de définitions.
    expect(document.querySelector("dl > button")).toBeNull();
    expect(compte("tous")).toBe("4");
    expect(compte("sans_cabinet")).toBe("3");
    expect(compte("impayes")).toBe("1");
    expect(compte("au_quota")).toBe("1");
    expect(compte("suspendus")).toBe("1");
  });

  it("le filtre de l'adresse s'applique, et un filtre sans résultat le dit", async () => {
    adresse.search = { filtre: "impayes" };
    monter(ecran(Pme));
    expect(await screen.findByText("Bravo")).toBeTruthy();
    expect(screen.queryByText("Alpha")).toBeNull();
    fireEvent.change(screen.getByLabelText("tour.chercher.pme"), { target: { value: "zzz" } });
    expect(screen.getByText("tour.filtre.rien.titre")).toBeTruthy();
  });

  it("une ligne ouvre « Gérer » par l'adresse", async () => {
    monter(ecran(Pme));
    fireEvent.click(await screen.findByText("Bravo"));
    expect(adresse.navigate).toHaveBeenCalledTimes(1);
    const { search } = adresse.navigate.mock.calls[0]![0] as {
      search: (s: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(search({})).toEqual({ pme: "p2" });
  });

  /*
   * AFF-34 (recette du 27 novembre 2026) : la tour disait « CABINET MAP · Basic » pour une société inscrite
   * seule, quand la fiche du cabinet disait « son abonnement est le sien ». La fiche de la tour dit l'origine
   * de l'abonnement, lue à la même source que celle du cabinet, en toutes lettres, à côté de la comptabilité.
   */
  it("la fiche dit d'où vient l'abonnement, comme la fiche du cabinet", async () => {
    donnees.clients.pme = [
      pme("n1", "Norvaline", {
        cabinet_id: "c1",
        cabinet_nom: "CABINET MAP",
        origine_abonnement: "inscrite_seule",
      }),
    ];
    adresse.search = { pme: "n1" };
    monter(ecran(Pme));
    const fiche = within(await screen.findByRole("dialog"));
    expect(fiche.getByText("CABINET MAP")).toBeTruthy();
    const ligne = fiche.getByText("tour.fiche.origine").closest("div")!;
    expect(within(ligne).getByText("tour.fiche.origine.inscrite_seule")).toBeTruthy();
  });

  it("« Gérer » ne propose que les gestes que la base porte, et exige un motif", async () => {
    adresse.search = { pme: "p2" };
    monter(ecran(Pme));
    const fiche = within(await screen.findByRole("dialog"));
    const radios = (nom: string) =>
      within(fiche.getByRole("radiogroup", { name: nom }))
        .getAllByRole("radio")
        .map((r) => r.textContent);
    expect(radios("tour.don.quoi")).toEqual(
      ["package", "offrir", "essai", "delai", "lectures"].map(
        (g) => `tour.don.${g}tour.don.${g}.aide`,
      ),
    );
    expect(radios("tour.gerer")).toEqual(["tour.geste.suspendre", "tour.geste.archiver"]);
    // Aucun faux bouton : ces gestes n'ont pas de porte.
    for (const absent of [/remise/i, /essai/i, /rattacher/i])
      expect(fiche.queryByRole("button", { name: absent })).toBeNull();
    fireEvent.click(fiche.getByRole("radio", { name: "tour.geste.suspendre" }));

    const confirmer = fiche.getByRole("button", { name: "tour.geste.suspendre.confirmer" });
    expect((confirmer as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(fiche.getAllByLabelText("common.motif").at(-1)!, {
      target: { value: "Impayé de deux mois" },
    });
    fireEvent.click(confirmer);
    await waitFor(() =>
      expect(gestes.suspendre).toHaveBeenCalledWith("lic-p2", "Impayé de deux mois"),
    );
  });

  it("une licence suspendue se reprend ; des lectures s'accordent pour un mois", async () => {
    adresse.search = { pme: "p4" };
    monter(ecran(Pme));
    const fiche = within(await screen.findByRole("dialog"));
    expect(fiche.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "tour.don.lecturestour.don.lectures.aide",
      "tour.geste.reprendre",
      "tour.geste.archiver",
    ]);
    fireEvent.change(fiche.getByLabelText("tour.geste.nombre"), { target: { value: "50" } });
    fireEvent.change(fiche.getByLabelText("tour.geste.mois"), { target: { value: "2026-11" } });
    fireEvent.change(fiche.getByLabelText("common.motif"), { target: { value: "Rattrapage" } });
    const confirmer = await fiche.findByRole("button", { name: /tour.avantage.confirmer .*:1/ });
    await waitFor(() => expect((confirmer as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirmer);
    await waitFor(() =>
      expect(gestes.avantagesAccorder).toHaveBeenCalledWith(
        ["lic-p4"],
        { geste: "lectures", nombre: 50, mois: "2026-11" },
        "Rattrapage",
        expect.any(String),
      ),
    );
  });

  it("donner un package : du… au…, les jours se lisent avant le geste, le motif est exigé", async () => {
    // Un don ne commence pas dans le passé : l'horloge reste avant la date saisie plus bas.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T12:00:00Z") });
    adresse.search = { pme: "p1" };
    monter(ecran(Pme));
    const fiche = within(await screen.findByRole("dialog"));
    // L'offre la plus complète d'abord, avec ce qu'elle comprend.
    const premium = await fiche.findByRole("radio", { name: /^Premium/ });
    expect(premium.getAttribute("aria-checked")).toBe("true");
    expect(premium.textContent).toContain('tour.don.lectures.nombre {"n":"280"}');
    await fiche.findByText(/frise.offert .*Premium/);
    expect([...document.querySelectorAll("[data-moment]")].map((m) => m.textContent)).toEqual([
      expect.stringMatching(/frise.offert .*Premium/),
      expect.stringMatching(/frise.inchange.paye .*Solo/),
      expect.stringMatching(/frise.puis .*Solo/),
    ]);
    expect(fiche.getByText(/tour.avantage.effet.retiree/)).toBeTruthy();
    expect(fiche.getByText(/tour.avantage.effet.comptabilite .*Cabinet Atlas/)).toBeTruthy();
    expect(fiche.getByText("tour.avantage.terme")).toBeTruthy();
    fireEvent.change(fiche.getByLabelText("tour.avantage.du"), { target: { value: "2027-01-31" } });
    // Un raccourci ne fait que remplir « Au ».
    fireEvent.click(fiche.getByRole("button", { name: 'tour.avantage.duree.mois {"count":1}' }));
    expect((fiche.getByLabelText("tour.avantage.au") as HTMLInputElement).value).toBe("2027-02-27");
    const confirmer = fiche.getByRole("button", { name: /tour.avantage.confirmer/ });
    expect((confirmer as HTMLButtonElement).disabled).toBe(true);
    expect(gestes.avantagesAccorder).not.toHaveBeenCalled();
    fireEvent.change(fiche.getByLabelText("common.motif"), { target: { value: "Geste" } });
    await waitFor(() => expect((confirmer as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirmer);
    fireEvent.click(confirmer);
    expect(await fiche.findByText("tour.avantage.accorde")).toBeTruthy();
    expect(gestes.avantagesAccorder).toHaveBeenCalledTimes(1);
    expect(gestes.avantagesAccorder).toHaveBeenCalledWith(
      ["lic-p1"],
      { geste: "package", offre: "premium", du: "2027-01-31", jusqu_au: "2027-02-27" },
      "Geste",
      expect.any(String),
    );
  });

  it("chaque ligne a son bouton « Donner », sauf sans abonnement", async () => {
    donnees.clients.pme = [pme("p1", "Alpha"), pme("p3", "Charlie", { licence_id: null })];
    monter(ecran(Pme));
    await screen.findByText("Alpha");
    expect(screen.queryByRole("button", { name: 'tour.don.a {"nom":"Charlie"}' })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: 'tour.don.a {"nom":"Alpha"}' }));
    const panneau = within(await screen.findByRole("dialog", { name: "Alpha" }));
    fireEvent.click(panneau.getByRole("radio", { name: /tour.don.offrir/ }));
    fireEvent.click(panneau.getByRole("button", { name: 'tour.avantage.duree.mois {"count":2}' }));
    await waitFor(() =>
      expect(gestes.avantagesApercu).toHaveBeenLastCalledWith(
        ["lic-p1"],
        { geste: "offrir", duree: { mois: 2 }, offre: null, du: expect.any(String) },
        expect.any(String),
      ),
    );
    fireEvent.click(panneau.getByRole("radio", { name: /tour.don.essai/ }));
    fireEvent.click(panneau.getByRole("radio", { name: /^Solo/ }));
    fireEvent.click(panneau.getByRole("button", { name: 'tour.avantage.duree.jours {"count":7}' }));
    await waitFor(() =>
      expect(gestes.avantagesApercu).toHaveBeenLastCalledWith(
        ["lic-p1"],
        { geste: "essai", offre: "solo", du: expect.any(String), jours: 7 },
        expect.any(String),
      ),
    );
  });

  it("coupé en route : tout se relit, et le nouvel essai porte le même envoi", async () => {
    adresse.search = { pme: "p1" };
    gestes.avantagesAccorder.mockRejectedValueOnce(new Error("réseau"));
    monter(ecran(Pme));
    const fiche = within(await screen.findByRole("dialog"));
    await fiche.findByText(/frise.offert/);
    const lus = gestes.avantagesApercu.mock.calls.length;
    fireEvent.change(fiche.getByLabelText("common.motif"), { target: { value: "Geste" } });
    const confirmer = fiche.getByRole("button", { name: /tour.avantage.confirmer/ });
    fireEvent.click(confirmer);
    expect(await fiche.findByRole("alert")).toBeTruthy();
    await waitFor(() => expect(gestes.avantagesApercu.mock.calls.length).toBe(lus + 1));
    await waitFor(() => expect((confirmer as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirmer);
    expect(await fiche.findByText("tour.avantage.accorde")).toBeTruthy();
    const envois = gestes.avantagesAccorder.mock.calls.map((c) => (c as unknown[])[3]);
    expect(envois).toHaveLength(2);
    expect(envois[0]).toBe(envois[1]);
  });

  it("une durée offerte se lit dans la fiche et s'arrête, sauf pendant un essai", async () => {
    const offert = {
      arretable: true,
      servie: "Premium",
      periodes: [
        { du: "2026-12-20", au: "2027-01-25", offre: "Team", en_cours: true },
        { du: "2026-12-26", au: "2027-01-25", offre: "Premium", en_cours: true },
      ],
    };
    donnees.clients.pme = [pme("p1", "Alpha", { offert })];
    adresse.search = { pme: "p1" };
    monter(ecran(Pme));
    const fiche = within(await screen.findByRole("dialog"));
    // La liste dit l'offre servie, et celle du client.
    expect(document.querySelector('[data-pme="p1"]')!.textContent).toContain("Premium (Solo)");
    expect(fiche.getByText(/tour.offert.dates .*Premium/)).toBeTruthy();
    fireEvent.click(fiche.getByRole("button", { name: "tour.don.arreter" }));
    expect(fiche.getByText("tour.geste.arreter.explication")).toBeTruthy();
    fireEvent.change(fiche.getAllByLabelText("common.motif")[0]!, {
      target: { value: "Erreur" },
    });
    fireEvent.click(fiche.getByRole("button", { name: "tour.geste.arreter" }));
    await waitFor(() => expect(gestes.offertArreter).toHaveBeenCalledWith("lic-p1", "Erreur"));

    cleanup();
    donnees.clients.pme = [pme("p1", "Alpha", { offert: { ...offert, arretable: false } })];
    monter(ecran(Pme));
    const essai = within(await screen.findByRole("dialog"));
    expect(essai.queryByRole("button", { name: "tour.don.arreter" })).toBeNull();
  });

  it("en lot : la sélection suit le filtre d'offre, un abonnement partagé ne part qu'une fois, un refus se lit", async () => {
    donnees.clients.pme = [
      pme("p1", "Alpha"),
      pme("p2", "Bravo"),
      pme("p3", "Alpha Sud", { licence_id: "lic-p1" }),
      pme("p5", "Echo", { offre_code: "team", offre_libelle: "Team" }),
    ];
    adresse.search = { offre: "solo" };
    monter(ecran(Pme));
    await screen.findByText("Alpha");
    expect(document.querySelector('[data-pme="p5"]')).toBeNull();
    expect(document.querySelector("[data-barre-de-choix]")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "tour.avantage.tout" }));
    const barre = within(screen.getByRole("region", { name: "tour.don.selection" }));
    expect(barre.getByText('tour.don.choisies {"count":3}')).toBeTruthy();
    fireEvent.click(barre.getByRole("button", { name: "tour.don.donner" }));

    const panneau = within(await screen.findByRole("dialog"));
    await panneau.findByText(/frise.offert/);
    expect(gestes.avantagesApercu).toHaveBeenCalledWith(
      ["lic-p1", "lic-p2"],
      {
        geste: "package",
        offre: "premium",
        du: expect.any(String),
        jusqu_au: expect.any(String),
      },
      expect.any(String),
    );
    expect(panneau.getByText('tour.avantage.meme {"nom":"Alpha"}')).toBeTruthy();
    fireEvent.change(panneau.getByLabelText("common.motif"), { target: { value: "Fin d'année" } });
    fireEvent.click(panneau.getByRole("button", { name: 'tour.avantage.confirmer {"count":1}' }));
    expect(await panneau.findByText("tour.avantage.accorde")).toBeTruthy();
    // Fermé après l'accord, la sélection se vide.
    fireEvent.click(panneau.getAllByRole("button", { name: "tour.fermer" })[0]!);
    expect(document.querySelector("[data-barre-de-choix]")).toBeNull();
  });
});

// SOC-05 : une société archivée libère sa place ; l'écran le dit avant le geste et après.
describe("Tour › Archiver une société", () => {
  beforeEach(() => {
    donnees.clients = { cabinets: [], pme: [pme("p2", "Atelier Samia")] };
  });

  it("dit que la place est libérée et que le prix suit à la prochaine période, avant d'archiver", async () => {
    adresse.search = { pme: "p2" };
    monter(ecran(Pme));
    const fiche = within(await screen.findByRole("dialog"));
    fireEvent.click(fiche.getByRole("radio", { name: "tour.geste.archiver" }));
    // Le message est là AVANT le geste : le motif seul ne dit pas ce que l'archivage change.
    expect(fiche.getByText("tour.geste.archiver.explication")).toBeTruthy();
    const confirmer = fiche.getByRole("button", { name: "tour.geste.archiver.confirmer" });
    expect((confirmer as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(fiche.getAllByLabelText("common.motif").at(-1)!, {
      target: { value: "Doublon" },
    });
    fireEvent.click(confirmer);
    // La porte prend la SOCIÉTÉ (son id), pas sa licence.
    await waitFor(() => expect(gestes.archiverOrganisation).toHaveBeenCalledWith("p2", "Doublon"));
    // Après : le même message, en retour, et le geste ne se rejoue pas.
    const retour = await fiche.findByText("tour.geste.archiver.fait");
    expect(retour.getAttribute("role")).toBe("status");
    expect(fiche.queryByRole("button", { name: "tour.geste.archiver.confirmer" })).toBeNull();
    expect(fiche.queryByLabelText("common.motif")).toBeNull();
  });
});

// SOC-05 (suite) : une société archivée sort de la liste ; la tour la retrouve et la réactive.
describe("Tour › Réactiver une société archivée", () => {
  const archivee = (id: string, nom: string): SocieteArchiveeDeLaTour => ({
    id,
    nom,
    matricule: `MF-${id}`,
    juridiction: "TN",
    archivee_le: "2026-11-20T09:30:00.000Z",
    motif: "Doublon",
  });

  beforeEach(() => {
    donnees.clients = { cabinets: [], pme: [pme("p1", "Atelier Samia")] };
    donnees.archivees = [archivee("a1", "Menuiserie Karim"), archivee("a2", "Boulangerie Nour")];
  });

  it("liste les sociétés archivées avec leur motif, là où la liste des PME ne les montre plus", async () => {
    monter(ecran(Pme));
    const section = within(await screen.findByRole("region", { name: "tour.archivees.titre" }));
    expect(await section.findByText("Menuiserie Karim")).toBeTruthy();
    expect(section.getByText("Boulangerie Nour")).toBeTruthy();
    expect(section.getAllByText("Doublon").length).toBe(2);
    // La liste des PME vivantes ne les porte pas : l'archivage les en a sorties.
    expect(screen.queryByText("Menuiserie Karim", { selector: "td, a, button" })).toBeNull();
  });

  it("dit ce que la réactivation change AVANT le geste, puis réactive par l'id de la société", async () => {
    monter(ecran(Pme));
    const section = within(await screen.findByRole("region", { name: "tour.archivees.titre" }));
    const ligne = within((await section.findByText("Menuiserie Karim")).closest("li")!);
    fireEvent.click(ligne.getByRole("button", { name: "tour.geste.reactiver" }));
    // Le message est là AVANT le geste : quand elle recompte, ce qui peut se facturer, ce qui ne revient pas.
    expect(ligne.getByText("tour.geste.reactiver.explication")).toBeTruthy();
    const confirmer = ligne.getByRole("button", { name: "tour.geste.reactiver.confirmer" });
    expect((confirmer as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(ligne.getByLabelText("common.motif"), { target: { value: "  Erreur  " } });
    // La base rend la liste sans elle dès que le geste est fait.
    donnees.archivees = [archivee("a2", "Boulangerie Nour")];
    fireEvent.click(confirmer);
    await waitFor(() => expect(gestes.reactiverOrganisation).toHaveBeenCalledWith("a1", "Erreur"));
    // Après : le retour reste lisible, la liste est relue, la société n'y est plus.
    const retour = await section.findByText("tour.geste.reactiver.fait");
    expect(retour.getAttribute("role")).toBe("status");
    await waitFor(() => expect(section.queryByText("Menuiserie Karim")).toBeNull());
    expect(section.getByText("Boulangerie Nour")).toBeTruthy();
  });

  it("dit qu'il n'y a rien à faire quand la société n'était déjà plus archivée", async () => {
    gestes.reactiverOrganisation.mockResolvedValueOnce({
      organisation_id: "a1",
      reactivee_le: null,
      deja_active: true,
    });
    monter(ecran(Pme));
    const section = within(await screen.findByRole("region", { name: "tour.archivees.titre" }));
    const ligne = within((await section.findByText("Menuiserie Karim")).closest("li")!);
    fireEvent.click(ligne.getByRole("button", { name: "tour.geste.reactiver" }));
    fireEvent.change(ligne.getByLabelText("common.motif"), { target: { value: "Encore" } });
    fireEvent.click(ligne.getByRole("button", { name: "tour.geste.reactiver.confirmer" }));
    expect(await section.findByText("tour.geste.reactiver.deja")).toBeTruthy();
  });

  it("dit le refus de la base, nommément, sans rien promettre", async () => {
    gestes.reactiverOrganisation.mockRejectedValueOnce(
      Object.assign(new Error("refus.societe.matricule_existant"), { code: "23505" }),
    );
    monter(ecran(Pme));
    const section = within(await screen.findByRole("region", { name: "tour.archivees.titre" }));
    const ligne = within((await section.findByText("Menuiserie Karim")).closest("li")!);
    fireEvent.click(ligne.getByRole("button", { name: "tour.geste.reactiver" }));
    fireEvent.change(ligne.getByLabelText("common.motif"), { target: { value: "Retour" } });
    fireEvent.click(ligne.getByRole("button", { name: "tour.geste.reactiver.confirmer" }));
    const alerte = await section.findByRole("alert");
    expect(alerte.textContent).toBeTruthy();
    expect(section.queryByText("tour.geste.reactiver.fait")).toBeNull();
    // La société reste listée : rien n'a été réactivé.
    expect(section.getByText("Menuiserie Karim")).toBeTruthy();
  });

  it("dit qu'aucune société n'est archivée quand la liste est vide", async () => {
    donnees.archivees = [];
    monter(ecran(Pme));
    const section = within(await screen.findByRole("region", { name: "tour.archivees.titre" }));
    expect(await section.findByText("tour.archivees.vide")).toBeTruthy();
  });
});

describe("Tour › Réactiver : les messages disent ce que la facturation fait, en trois langues", () => {
  const LANGUES = ["fr", "en", "ar"] as const;
  const cle = (l: (typeof LANGUES)[number], k: string) =>
    (MESSAGES[l] as Record<string, string>)[k] ?? "";
  const CLES = [
    "tour.geste.reactiver",
    "tour.geste.reactiver.confirmer",
    "tour.geste.reactiver.explication",
    "tour.geste.reactiver.fait",
    "tour.geste.reactiver.deja",
    "tour.archivees.titre",
    "tour.archivees.vide",
    "tour.archivees.le",
    "refus.reactivation.motif_requis",
  ];

  it("existent dans les trois langues, sans mot de mandat", () => {
    for (const l of LANGUES)
      for (const k of CLES) {
        expect(cle(l, k).length, `${l} ${k}`).toBeGreaterThan(3);
        expect(cle(l, k), `${l} ${k}`).not.toMatch(/mandat|mandate|تكليف|وكالة|تفويض/i);
      }
    for (const l of LANGUES) expect(cle(l, "tour.archivees.le")).toContain("{date}");
  });

  it("disent que la société recompte maintenant et entre dans le prix à la prochaine période, sans promettre plus", () => {
    const PROCHAINE = {
      fr: "prochaine période de facturation",
      en: "next billing period",
      ar: "فترة الفوترة القادمة",
    } as const;
    for (const l of LANGUES) {
      for (const k of ["tour.geste.reactiver.explication", "tour.geste.reactiver.fait"])
        expect(cle(l, k), `${l} ${k}`).toContain(PROCHAINE[l]);
      // Une facture de société en plus peut être demandée : le message ne dit jamais « gratuit » ni « remboursé ».
      expect(cle(l, "tour.geste.reactiver.explication")).not.toMatch(
        /gratuit|free of charge|refund|rembours|مجان|استرداد/i,
      );
    }
  });
});

// Le dirigeant, 23 novembre 2026 : le journal des pannes se lit dans la tour, pour tous.
describe("Tour › Journal des pannes", () => {
  it("montre les pannes de tous, d'un dossier ou non, et règle un dossier après confirmation", async () => {
    monter(LeJournalDesPannes);
    expect(await screen.findByText("lecture impossible")).toBeTruthy();
    expect(screen.getByText("classement refusé")).toBeTruthy();
    expect(screen.getByText("le bouton ne répond pas")).toBeTruthy();
    expect(screen.getByText(/tour\.pannes\.horsDossier/)).toBeTruthy();
    // Un seul « tout est réglé » par dossier, et aucun hors dossier.
    const regler = screen.getAllByRole("button", { name: /tour\.pannes\.regler/ });
    expect(regler).toHaveLength(1);
    fireEvent.click(regler[0]!);
    expect(screen.getByText(/tour\.pannes\.effet\.dossier .*Atelier Samia/)).toBeTruthy();
    expect(gestes.reglerLesPannes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    expect(screen.queryByText(/tour\.pannes\.effet/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /tour\.pannes\.regler/ }));
    fireEvent.click(screen.getByRole("button", { name: "tour.licences.confirmer" }));
    await waitFor(() => expect(gestes.reglerLesPannes).toHaveBeenCalledWith("pme-1"));
    expect((await screen.findByRole("status")).textContent).toBe("tour.fait");
  });

  it("clôt un signalement hors dossier, et dit l'échec sous sa ligne", async () => {
    gestes.cloreLeSignalement.mockRejectedValueOnce(new Error("panne"));
    monter(LeJournalDesPannes);
    await screen.findByText("le bouton ne répond pas");
    const ligne = document.querySelector('[data-panne="s-1"]') as HTMLElement;
    const clore = () => {
      fireEvent.click(within(ligne).getByRole("button", { name: "tour.pannes.clore" }));
      fireEvent.click(within(ligne).getByRole("button", { name: "tour.licences.confirmer" }));
    };
    clore();
    expect((await within(ligne).findByRole("alert")).className).toContain("text-etat-stop");
    fireEvent.click(within(ligne).getByRole("button", { name: "tour.licences.confirmer" }));
    await waitFor(() => expect(gestes.cloreLeSignalement).toHaveBeenLastCalledWith("s-1"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(gestes.reglerLesPannes).not.toHaveBeenCalled();
  });

  it("lit la suite d'une longue liste à partir de la dernière panne montrée", async () => {
    const page = Array.from({ length: 50 }, (_, i) => ({ ...PANNES[2]!, id: `s-${i}` }));
    lirePannes.mockResolvedValueOnce(page).mockResolvedValue([{ ...PANNES[2]!, id: "s-50" }]);
    monter(LeJournalDesPannes);
    fireEvent.click(await screen.findByRole("button", { name: "tour.pannes.plusAncien" }));
    await waitFor(() => expect(document.querySelector('[data-panne="s-50"]')).toBeTruthy());
    expect(lirePannes).toHaveBeenLastCalledWith({ le: PANNES[2]!.at, id: "s-49" }, 50);
    expect(screen.queryByRole("button", { name: "tour.pannes.plusAncien" })).toBeNull();
  });
});
