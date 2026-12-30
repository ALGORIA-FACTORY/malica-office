// @vitest-environment jsdom
/** La bibliothèque du cabinet : client › mois › pièces par dossier du référentiel, papier compris. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentComptable } from "@malica/socle/ports/repositories";

/** L'adresse du niveau ouvert : chaque épreuve la pose. */
let niveau: Record<string, string> = {};

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => niveau,
    useNavigate: () => vi.fn(),
  }),
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    to,
    search,
    className,
  }: {
    children: ReactNode;
    to: string;
    search?: object;
    className?: string;
  }) => (
    <a
      className={className}
      href={search ? `${to}?${new URLSearchParams(search as Record<string, string>)}` : to}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    // Un compte se lit après sa clé ; les autres valeurs restent tues.
    t: (cle: string, v?: { count?: number }) =>
      cle === "pme.home.dossier.pieces" || cle === "cab.biblio.pieces" ? `${cle} ${v?.count}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", name: "Cabinet" } }),
}));
vi.mock("@/components/malica/telecharger-dossier-comptable", () => ({
  TelechargerDossierComptable: () => null,
}));
vi.mock("@/components/malica/apercu-de-piece", () => ({ ApercuDePiece: () => null }));

const unDocument = (
  id: string,
  type: string | null,
  reference: string,
  date = "2026-01-31",
): DocumentComptable => ({
  id,
  tenantId: "client",
  type,
  status: "lue",
  reference,
  tiers: null,
  dateDocument: null,
  dateDeClassement: date,
  recuLe: "2026-01-31 23:30:00+00",
  empreinte: null,
  montant: null,
  devise: "TND",
  sourcePieceId: null,
  kind: null,
});

const dossier = [
  unDocument("f", "facture_achat", "F-1"),
  { ...unDocument("a", "avoir", "AV-1"), comptabilisee: true, papier: "a_classer" as const },
  { ...unDocument("a2", "avoir", "AV-2"), comptabilisee: false },
  unDocument("x", null, "X-1"),
  unDocument("m", "facture_vente", "M-1", "2025-10-02"),
  { ...unDocument("p", "pv", "PV-1", "2025-10-03"), statut: "recue" as const },
  { ...unDocument("e", "extrait", "EX-1", "2025-10-04"), statut: "recue" as const },
];
/** Des documents qui accompagnent une pièce : l'épreuve des comptes les ajoute. */
let joints: DocumentComptable[] = [];
/** La borne de l'API : au-delà, la bibliothèque ne charge que le mois ouvert. */
let plafond = 2000;
const appels: Array<string | null> = [];
/** Le client dont le sommaire ne se lit pas ; `null` : tous se lisent. */
let sommaireEnEchec: string | null = null;
const lireLeSommaire = vi.fn();
/** Les autres lectures du panneau d'un client ; celle que `enPanne` nomme échoue. */
const lire = vi.fn();
let enPanne: string | null = null;
const lecture = (nom: string) => {
  lire(nom);
  if (nom === enPanne) throw new Error("panne");
};

vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    supervision: {
      listClients: async () => [
        { tenantId: "client", name: "Client", engagementStatus: "actif", legalId: null },
        // Mandat terminé, travail fait : l'archive reste (1.6).
        {
          tenantId: "ancien",
          name: "Ancien client",
          engagementStatus: "termine",
          legalId: null,
          archive: true,
        },
        // Mandat terminé sans rien pris en charge : rien à garder.
        { tenantId: "parti", name: "Parti", engagementStatus: "termine", legalId: null },
      ],
      sorties: async () => {
        lecture("sorties");
        return [];
      },
      documents: async (_c: string, _t: string, periode: string | null) => {
        lecture("documents");
        appels.push(periode);
        return [...dossier, ...joints].filter(
          (d) => !periode || d.dateDeClassement.startsWith(periode),
        );
      },
      moisDuDossier: async (_c: string, tenantId: string) => {
        lireLeSommaire(tenantId);
        if (tenantId === sommaireEnEchec) throw new Error("panne");
        return {
          plafond,
          mois: dossier.map((d) => ({
            mois: d.dateDeClassement.slice(0, 7),
            type: d.type,
            n: 1,
            documents: 1,
          })),
        };
      },
    },
    identity: { etatDesClients: async () => [] },
    facturation: { catalogueDesOffres: async () => [] },
    referential: {
      dossiers: async () => (
        lecture("dossiers"),
        [
          {
            code: "achats",
            libelle: "Achats",
            teinte: "",
            periode: "mois",
            typeParDefaut: "facture_achat",
          },
          {
            code: "ventes",
            libelle: "Ventes",
            teinte: "",
            periode: "mois",
            typeParDefaut: "facture_vente",
          },
          {
            code: "banque",
            libelle: "Banque",
            teinte: "",
            periode: "mois",
            typeParDefaut: "releve",
            gesteComptable: "rapprochement",
          },
          {
            code: "gouvernance",
            libelle: "Gouvernance",
            teinte: "",
            periode: "annee",
            typeParDefaut: "extrait",
            gesteComptable: "ecriture_libre",
          },
          {
            code: "autres",
            libelle: "Autres",
            teinte: "",
            periode: "mois",
            typeParDefaut: "autre",
            recoitLInconnu: true,
          },
        ]
      ),
      typesDeDocument: async () => (
        lecture("types"),
        [
          {
            code: "facture_achat",
            libelle: "Facture d'achat",
            dossier: "achats",
            dossierSiVente: null,
          },
          { code: "avoir", libelle: "Avoir", dossier: "achats", dossierSiVente: null },
          {
            code: "facture_vente",
            libelle: "Facture de vente",
            dossier: "ventes",
            dossierSiVente: null,
          },
          { code: "releve", libelle: "Relevé bancaire", dossier: "banque", dossierSiVente: null },
          {
            code: "pv",
            libelle: "PV d'assemblée",
            dossier: "gouvernance",
            dossierSiVente: null,
            famille: "juridique",
            issue: "libre",
          },
          {
            code: "extrait",
            libelle: "Extrait",
            dossier: "gouvernance",
            dossierSiVente: null,
            famille: "juridique",
            issue: "jamais",
          },
        ]
      ),
      grillesAuCrayon: async () => [],
    },
  }),
}));

import { douzeMois } from "@/components/malica/bibliotheque/chiffres-des-cartes";
import { Route } from "../routes/_authenticated/cabinet.bibliotheque";
import { boutonDeRelecture, relireApresLEchec } from "./lecture-en-echec-d-essai";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

afterEach(cleanup);

const ouvrir = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
const mois = () => [...document.querySelectorAll(".cb-mois-carte-titre")].map((a) => a.textContent);
const rubriques = () =>
  [...document.querySelectorAll(".cb-mois-rubrique > span:first-child")].map((e) => e.textContent);

describe("le panneau d'un client quand une lecture échoue", () => {
  afterEach(() => {
    enPanne = null;
    sommaireEnEchec = null;
  });

  it("tout se lit : aucune alerte", async () => {
    niveau = { client: "client", mois: "2026-01" };
    ouvrir();
    await screen.findAllByText("F-1", { exact: false });
    expect(screen.queryAllByRole("alert")).toEqual([]);
  });

  it("son sommaire : la panne se dit dans le panneau, et se relit", async () => {
    niveau = { client: "client" };
    sommaireEnEchec = "client";
    ouvrir();
    await waitFor(() =>
      expect(document.querySelector(".cb-panneau-corps [role=alert] button")?.textContent).toBe(
        "common.reessayer",
      ),
    );
    expect(mois()).toEqual([]);
    sommaireEnEchec = null;
    fireEvent.click(document.querySelector(".cb-panneau-corps [role=alert] button")!);
    await screen.findByText("Janvier 2026");
  });

  it.each(["documents", "dossiers", "types"])(
    "%s : un mois ne perd pas ses pièces en silence",
    async (nom) => {
      niveau = { client: "client", mois: "2026-01" };
      enPanne = nom;
      ouvrir();
      await boutonDeRelecture();
      expect(screen.queryByText("cab.biblio.mois.aucunePour")).toBeNull();
      expect(document.querySelector(".cb-mois-liste")).toBeNull();
      enPanne = null;
      await relireApresLEchec(lire);
      await screen.findAllByText("F-1", { exact: false });
      expect(rubriques()).toEqual(["Achats", "Autres"]);
    },
  );

  it("le journal des sorties : la panne se dit, les mois restent", async () => {
    niveau = { client: "client" };
    enPanne = "sorties";
    ouvrir();
    await screen.findByText("Janvier 2026");
    await relireApresLEchec(lire);
  });
});

describe("bibliothèque du cabinet", () => {
  it("range le dossier par mois, du plus récent, chaque mois vide dit le sien", async () => {
    niveau = { client: "client" };
    ouvrir();
    await screen.findByText("Janvier 2026");
    expect(mois()).toEqual(["Janvier 2026", "Décembre 2025", "Novembre 2025", "Octobre 2025"]);
    // Les deux mois sans pièce, et eux seuls, le disent.
    expect(screen.getAllByText("cab.biblio.mois.aucune")).toHaveLength(2);
    // Une pièce comptabilisée que le papier n'a pas encore : le mois l'annonce.
    expect(screen.getByText("cab.biblio.papier.n.aClasser")).toBeTruthy();
  });

  it("garde la société d'un mandat terminé, marquée « lecture seule » (1.6)", async () => {
    niveau = {};
    ouvrir();
    await screen.findByText("Ancien client");
    // Une carte par client, l'archive comprise et marquée ; un client parti n'en a pas.
    const cartes = [...document.querySelectorAll(".cb-carte-client")];
    const ancienne = cartes.find((c) => c.textContent?.includes("Ancien client"));
    expect(ancienne?.hasAttribute("data-archive")).toBe(true);
    expect(cartes.some((c) => c.textContent?.includes("Parti"))).toBe(false);
    // Ouverte, elle dit que l'on ne lit que son archive.
    expect(screen.queryByText("cab.archive.biblio")).toBeNull();
    cleanup();
    niveau = { client: "ancien" };
    ouvrir();
    expect(await screen.findByText("cab.archive.biblio")).toBeTruthy();
  });

  it("dans un mois, range les pièces sous les seuls dossiers du référentiel qu'elles occupent", async () => {
    niveau = { client: "client", mois: "2026-01" };
    ouvrir();
    await screen.findAllByText("F-1", { exact: false });
    // Un avoir se range dans le dossier de son type ; une pièce sans type, dans « Autres ».
    expect(rubriques()).toEqual(["Achats", "Autres"]);
    // Une pièce d'un autre mois n'y est pas.
    expect(screen.queryAllByText("M-1", { exact: false })).toHaveLength(0);
  });

  it("un dossier choisi ne montre que ses pièces", async () => {
    niveau = { client: "client", mois: "2026-01", dossier: "autres" };
    ouvrir();
    expect(await screen.findAllByText("X-1", { exact: false })).toBeTruthy();
    // La liste n'a qu'elle ; « Imprimer pour classer » garde le périmètre du mois.
    expect(document.querySelector(".cb-mois-liste")?.textContent).not.toContain("AV-1");
    expect(rubriques()).toEqual(["Autres"]);
  });

  it("dit « Comptabilisée » de la seule pièce dont l'écriture est acceptée à l'import", async () => {
    niveau = { client: "client", mois: "2026-01", dossier: "achats" };
    ouvrir();
    await screen.findAllByText("AV-2", { exact: false });
    expect(screen.getAllByText("cab.biblio.comptabilisee")).toHaveLength(1);
    // Et son papier : « à classer » ; les autres n'ont pas de copie à ranger.
    expect(document.querySelectorAll('.cb-papier[data-habit="a-classer"]')).toHaveLength(1);
  });

  it("date chaque document de sa date de classement, telle que l'API l'a établie", async () => {
    niveau = { client: "client", mois: "2026-01" };
    ouvrir();
    expect((await screen.findAllByText(/31\/01\/2026/)).length).toBe(4);
  });

  it("montre toutes les chemises du référentiel, vides comprises, au-dessus des mois", async () => {
    niveau = { client: "client" };
    ouvrir();
    await screen.findByText("Janvier 2026");
    const tuiles = [...document.querySelectorAll(".cb-chemises .poch")];
    expect(tuiles.map((c) => c.querySelector(".cv > b")?.textContent)).toEqual([
      "Achats",
      "Ventes",
      "Banque",
      "Gouvernance",
      "Autres",
    ]);
    expect(tuiles[2]!.textContent).toContain("pme.home.dossier.aucune");
    expect(tuiles[3]!.getAttribute("href")).toContain("dossier=gouvernance");
  });

  it("sans client ouvert, la page des cartes clients n'a pas de chemises", async () => {
    niveau = {};
    ouvrir();
    await screen.findByText("Ancien client");
    expect(document.querySelector(".cb-chemises")).toBeNull();
  });

  it("une chemise ouverte range ses pièces et saisit celles que leur type admet", async () => {
    niveau = { client: "client", dossier: "gouvernance" };
    ouvrir();
    await screen.findAllByText("PV-1", { exact: false });
    // Un dossier annuel se range par exercice ; les mois ont laissé la place.
    expect(rubriques()).toEqual(["cab.biblio.chemise.exercice"]);
    expect(mois()).toEqual([]);
    expect(screen.getByRole("button", { name: "cab.depot.titre.libre" })).toBeTruthy();
    // Le PV attend son écriture ; l'extrait n'en porte jamais.
    const saisir = [...document.querySelectorAll(".cb-piece-saisir")];
    expect(saisir).toHaveLength(1);
    expect(saisir[0]!.closest(".cb-piece")?.textContent).toContain("PV-1");
    expect(saisir[0]!.getAttribute("href")).toContain("chemise=gouvernance");
  });

  it("la chemise Banque se rapproche, Achats n'a pas de geste", async () => {
    niveau = { client: "client", dossier: "banque" };
    ouvrir();
    expect(await screen.findByRole("button", { name: "cab.banque.rapprocher" })).toBeTruthy();
    expect(screen.getByText("cab.biblio.chemise.vide")).toBeTruthy();
    cleanup();
    niveau = { client: "client", dossier: "achats" };
    ouvrir();
    await screen.findAllByText("F-1", { exact: false });
    expect(screen.queryByRole("button", { name: "cab.depot.titre.libre" })).toBeNull();
    expect(screen.queryByRole("button", { name: "cab.banque.rapprocher" })).toBeNull();
  });

  it("la tuile, la chemise ouverte et ses rubriques comptent les mêmes pièces", async () => {
    // Un avoir joint à sa facture d'achat, et le reçu d'une vente payée.
    joints = [
      { ...unDocument("aj", "avoir", "AV-J"), jointe: true },
      { ...unDocument("r", "releve", "RE-1", "2025-10-05"), accompagne: true },
    ];
    const chiffre = (e: Element | null | undefined) =>
      Number(e?.textContent?.match(/\d+/)?.[0] ?? 0);
    niveau = { client: "client" };
    ouvrir();
    await screen.findByText("Janvier 2026");
    const tuiles = new Map(
      [...document.querySelectorAll(".cb-chemises .poch")].map((c) => [
        new URLSearchParams(c.getAttribute("href")!.split("?")[1]).get("dossier")!,
        chiffre(c.querySelector(":scope > b")),
      ]),
    );
    expect(Object.fromEntries(tuiles)).toEqual({
      achats: 3,
      ventes: 1,
      banque: 0,
      gouvernance: 2,
      autres: 1,
    });
    for (const [code, n] of tuiles) {
      cleanup();
      niveau = { client: "client", dossier: code };
      ouvrir();
      await screen.findByRole("heading", { level: 3 });
      expect(chiffre(document.querySelector(".cb-chemise-barre .cb-mois-compte"))).toBe(n);
      const sections = [...document.querySelectorAll(".cb-mois-section")];
      const enPieces = sections.filter((x) => x.getAttribute("aria-label") !== "cab.review.joints");
      const somme = enPieces.reduce((t, x) => t + chiffre(x.querySelector(".num")), 0);
      expect(somme).toBe(n);
    }
    // Rien ne se perd : un document joint reste dans sa chemise, sous sa propre rubrique.
    cleanup();
    niveau = { client: "client", dossier: "banque" };
    ouvrir();
    await screen.findAllByText("RE-1", { exact: false });
    expect(rubriques()).toEqual(["cab.review.joints"]);
    joints = [];
  });

  it("une chemise trop grande montre ses seuls mois", async () => {
    plafond = 3;
    appels.length = 0;
    niveau = { client: "client", dossier: "ventes" };
    ouvrir();
    await screen.findByText("Octobre 2025");
    expect(mois()).toEqual(["Octobre 2025"]);
    expect(appels).toEqual([]);
    plafond = 2000;
  });

  it("un dossier trop grand s'ouvre sur ses mois, et ne charge que le mois ouvert", async () => {
    plafond = 3;
    appels.length = 0;
    niveau = { client: "client" };
    ouvrir();
    await screen.findByText("Janvier 2026");
    expect(appels).toEqual([]);
    cleanup();
    niveau = { client: "client", mois: "2026-01" };
    ouvrir();
    await screen.findAllByText("F-1", { exact: false });
    expect(appels).toEqual(["2026-01"]);
    plafond = 2000;
  });
});

describe("un client dont le sommaire ne se lit pas", () => {
  /** Une pièce dans le mois que « Tout exporter » propose d'abord. */
  const duMoisCourant = unDocument(
    "mc",
    "facture_achat",
    "MC-1",
    `${douzeMois(new Date())[11]}-01`,
  );
  const ouvrirLExport = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "cab.biblio.toutExporter" }));
    const fenetre = await screen.findByRole("dialog");
    return { fenetre, zip: within(fenetre).getByRole("button", { name: "cab.biblio.tout.zip" }) };
  };
  beforeEach(() => {
    niveau = {};
    appels.length = 0;
    dossier.push(duMoisCourant);
    lireLeSommaire.mockClear();
  });
  afterEach(() => {
    dossier.splice(dossier.indexOf(duMoisCourant), 1);
    sommaireEnEchec = null;
  });

  it("tous lus : aucune alerte, et l'export part d'un geste", async () => {
    ouvrir();
    await screen.findByText("Ancien client");
    await waitFor(() => expect(lireLeSommaire).toHaveBeenCalledTimes(2));
    const { zip } = await ouvrirLExport();
    await waitFor(() => expect((zip as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(zip);
    await waitFor(() => expect(appels.length).toBeGreaterThan(0));
  });

  it("l'écran le nomme et le relit, au lieu de le compter pour zéro", async () => {
    sommaireEnEchec = "ancien";
    ouvrir();
    await screen.findByText("Ancien client");
    await boutonDeRelecture();
    expect(screen.getByText(/cab\.biblio\.tout\.nonLus/).textContent).toContain("Ancien client");
    lireLeSommaire.mockClear();
    await relireApresLEchec(lireLeSommaire);
    expect(lireLeSommaire).toHaveBeenCalledWith("ancien");
  });

  it("« Tout exporter » le nomme, et ne part pas sans lui d'un seul geste", async () => {
    sommaireEnEchec = "ancien";
    ouvrir();
    await screen.findByText("Ancien client");
    const { fenetre, zip } = await ouvrirLExport();
    expect(fenetre.textContent).toContain("Ancien client");
    fireEvent.click(zip);
    await new Promise((r) => setTimeout(r, 50));
    expect(appels).toEqual([]);
    // L'accord donné, il part.
    fireEvent.click(await within(fenetre).findByRole("checkbox"));
    fireEvent.click(zip);
    await waitFor(() => expect(appels.length).toBeGreaterThan(0));
  });
});
