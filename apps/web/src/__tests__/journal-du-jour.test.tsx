// @vitest-environment jsdom
/** Le journal du jour d'un client : quatre tuiles, les lignes du jour, rien de calculé ici. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JournalDuJour, LigneAuJournal } from "@malica/socle/ports/repositories";

let recherche: { client?: string; jour?: string } = {};

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => recherche,
  }),
  useNavigate: () => vi.fn(),
  Link: ({
    children,
    to,
    ...reste
  }: {
    children: ReactNode;
    to: string;
    "aria-label"?: string;
  }) => (
    <a href={to} aria-label={reste["aria-label"]}>
      {children}
    </a>
  ),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", name: "Cabinet" } }),
}));
const ecrireDossierCourant = vi.fn();
let courant: { id: string; name: string } | null = null;
vi.mock("@/components/malica/dossier-courant", () => ({
  useDossierCourant: () => courant,
  ecrireDossierCourant: (...a: unknown[]) => ecrireDossierCourant(...a),
}));

const solde = {
  devise: "XXX",
  debit: "9007199254740.993",
  credit: "9007199254740.993",
  equilibre: true,
};
const ligne = (compte: string, debit: string, credit: string, ordinal: number): LigneAuJournal => ({
  ordinal,
  compte,
  compteLibelle: `Compte ${compte}`,
  debit,
  credit,
  origine: null,
});
const ecriture = (id: string, pieceId: string | null = `piece-${id}`) => ({
  id,
  clientTenantId: "client",
  clientNom: "Client d'essai",
  pieceId,
  libelle: `Facture ${id}`,
  devise: "XXX",
  origine: "validee" as const,
  inscriteLe: "2026-10-28T09:15:00.000Z",
  heure: "09:15",
  par: null,
  contrePasse: null,
  contrePasseeLe: null,
  debit: "1.000",
  credit: "1.000",
  lignes: [ligne("A", "1.000", "0.000", 1), ligne("B", "0.000", "1.000", 2)],
});

const JOURNAL: JournalDuJour = {
  jour: "2026-10-28",
  aujourdhui: "2026-10-29",
  fuseau: "Africa/Tunis",
  journaux: [
    { code: "J1", libelle: "Journal un", ecritures: [ecriture("v1")], soldes: [solde] },
    { code: "J2", libelle: "Journal deux", ecritures: [ecriture("c1", null)], soldes: [solde] },
  ],
  totaux: { ecritures: 2, validees: 2, forcees: 0, contrePassations: 0, soldes: [solde] },
  dernierExport: null,
  exports: [],
};
const VIDE: JournalDuJour = {
  ...JOURNAL,
  journaux: [],
  totaux: { ecritures: 0, validees: 0, forcees: 0, contrePassations: 0, soldes: [] },
};

const lire = vi.fn(async () => JOURNAL);
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    supervision: {
      listClients: async () => [
        { tenantId: "client", name: "Client d'essai", engagementStatus: "actif" },
        { tenantId: "autre", name: "Autre client", engagementStatus: "actif" },
      ],
    },
    journalDuJour: { lire },
  }),
}));

import { Route } from "../routes/_authenticated/cabinet.journal";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;
const monter = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Ecran />
    </QueryClientProvider>,
  );

beforeEach(() => {
  recherche = { jour: "2026-10-28" };
  courant = null;
  lire.mockResolvedValue(JOURNAL);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("le journal du jour", () => {
  it("lit le dossier ouvert et dit ses totaux tels que l'API les rend", async () => {
    monter();
    const table = await screen.findByRole("table", { name: "cab.nav.journal" });
    expect(lire).toHaveBeenCalledWith("cabinet", "client", "2026-10-28", "fr");
    // Le montant passe tel quel : aucun flottant entre l'API et l'écran.
    expect(screen.getAllByText("9 007 199 254 740,993")).toHaveLength(2);
    expect(screen.getByText("cab.jdj.equilibre.oui").getAttribute("data-ton")).toBe("ok");
    // Une ligne par ligne d'écriture, tous journaux confondus.
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 4);
    expect(within(table).getAllByText("Compte A")).toHaveLength(2);
  });

  it("mène à la pièce de chaque ligne qui en a une", async () => {
    monter();
    await screen.findByRole("table", { name: "cab.nav.journal" });
    const liens = screen.getAllByRole("link", { name: "cab.jdj.ouvrirLaPiece" });
    expect(liens).toHaveLength(2);
  });

  it("dit un journal qui ne tient pas, sans rien recalculer", async () => {
    lire.mockResolvedValue({
      ...JOURNAL,
      totaux: { ...JOURNAL.totaux, soldes: [{ ...solde, credit: "1.000", equilibre: false }] },
    });
    monter();
    const non = await screen.findByText("cab.jdj.equilibre.non");
    expect(non.getAttribute("data-ton")).toBe("ko");
  });

  it("une ligne convertie dit d'où vient son cours, et pourquoi (revue de #148)", async () => {
    const convertie = ecriture("d1");
    convertie.lignes = [
      {
        ...ligne("A", "1.000", "0.000", 1),
        origine: {
          devise: "YYY",
          montant: "1",
          taux: "1",
          dateDuCours: "2026-10-28",
          source: "SRC",
          origineDuCours: "derogation_dossier",
          libelleOrigineDuCours: "Dérogation pour ce dossier",
          motifDuCours: "Cours de la banque du client",
        },
      },
      ligne("B", "0.000", "1.000", 2),
    ];
    lire.mockResolvedValue({
      ...JOURNAL,
      journaux: [{ ...JOURNAL.journaux[0]!, ecritures: [convertie] }],
    });
    monter();
    expect(
      await screen.findByText("Dérogation pour ce dossier · Cours de la banque du client"),
    ).toBeTruthy();
  });

  it("un jour sans écriture le dit, et rien ne s'imprime", async () => {
    lire.mockResolvedValue(VIDE);
    monter();
    expect(await screen.findByText("cab.jdj.vide")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "cab.jdj.imprimer" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("un lien qui nomme un client en fait le dossier des livres, une seule fois", async () => {
    recherche = { client: "autre", jour: "2026-10-28" };
    monter();
    await waitFor(() =>
      expect(ecrireDossierCourant).toHaveBeenCalledWith({ id: "autre", name: "Autre client" }),
    );
    expect(ecrireDossierCourant).toHaveBeenCalledTimes(1);
  });
});
