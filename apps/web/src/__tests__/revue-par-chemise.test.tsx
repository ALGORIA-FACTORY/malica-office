// @vitest-environment jsdom
/**
 * La revue d'un relevé bancaire au cabinet (maquette « Revue par chemise », 24 décembre 2026) :
 * son compte, ses soldes, ses opérations, un crayon sur chaque champ, puis son rapprochement. Rien
 * n'y parle de facture, de sens ni de règlement. Données fictives.
 */
import { construireLaVue, type RoleDeVue } from "@malica/socle/vue-de-la-lecture";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PIECE = "00000000-0000-4000-8000-000000000001";
const api = vi.hoisted(() => ({
  vue: vi.fn(),
  releveLu: vi.fn(),
  corriger: vi.fn(),
  comptes: vi.fn(),
  ouvrirCompte: vi.fn(),
  importer: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useParams: () => ({ pieceId: "00000000-0000-4000-8000-000000000001" }),
    useSearch: () => ({}),
  }),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() } }),
  useCanGoBack: () => false,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) =>
      v ? `${cle}(${Object.values(v).join(",")})` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "TN", name: "Cabinet" } }),
  useMalicaPanel: () => undefined,
}));
vi.mock("@/components/malica/document-view", () => ({ DocumentView: () => null }));
vi.mock("@/components/malica/controles-comptables", () => ({ ControlesComptables: () => null }));
vi.mock("@/components/malica/telecharger-dossier-comptable", () => ({
  TelechargerDossierComptable: () => null,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    capture: {
      dossier: async () => ({
        piece: {
          id: "00000000-0000-4000-8000-000000000001",
          tenantId: "client",
          status: "lue",
          documentKind: "releve_bancaire",
          documentKindStatut: "declare",
        },
        contenu: { type: "pdf" },
        extraction: null,
        citations: [],
      }),
      vueDeLaLecture: api.vue,
      corrigerLaLecture: api.corriger,
      piecesIssuesDe: async () => [],
      piecesRattachees: async () => [],
      paiementsDUnePiece: async () => [],
    },
    banque: {
      releveLu: api.releveLu,
      listAccounts: api.comptes,
      createAccount: api.ouvrirCompte,
      importerLeReleveLu: api.importer,
    },
    office: { ecrituresForPiece: async () => [], reevaluationDeLaPiece: async () => null },
    supervision: {
      listClients: async () => [{ tenantId: "client", name: "Société d'essai", currency: "TND" }],
      motifs: async () => [],
      auditForPiece: async () => [],
      queue: async () => [],
    },
    referential: {
      activePack: async () => ({ id: "pack" }),
      socleParams: async () => ({ moneyDecimals: 3 }),
      moyensDePaiement: async () => [],
      taxRates: async () => [],
      typesDeDocument: async () => [
        {
          code: "releve_bancaire",
          libelle: "Relevé bancaire",
          issue: "jamais",
          porteEcriture: false,
          dossierSiVente: null,
        },
      ],
    },
    parametrage: { plan: async () => [] },
  }),
}));

import { Route } from "../routes/_authenticated/cabinet.piece.$pieceId";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

const role = (
  section: RoleDeVue["section"],
  groupe: string | null,
  nom: string,
  champ: string,
  type: string,
  sensChamp: string | null = null,
): RoleDeVue => ({ section, groupe, role: nom, champ, sensChamp, ordre: 1, type });
const ROLES: RoleDeVue[] = [
  role("resume", "titre", "compte", "compte_numero", "identifiant"),
  role("resume", "sous_titre", "banque", "banque_nom", "texte"),
  role("resume", "soldes", "solde_initial", "solde_initial", "montant", "solde_initial_sens"),
  role("resume", "soldes", "solde_final", "solde_final", "montant", "solde_final_sens"),
  role("rangee", null, "date", "ligne_date_operation", "date"),
  role("rangee", null, "libelle", "ligne_libelle", "texte"),
  role("rangee", null, "debit", "ligne_debit", "montant"),
  role("rangee", null, "credit", "ligne_credit", "montant"),
];
type Lus = Parameters<typeof construireLaVue>[2];
const lu = (champ: string, valeur: string, rang: number | null = null): Lus[number] => ({
  champ,
  rang,
  valeur,
  statut: "prouve",
});
const vueDe = (lus: Lus) =>
  construireLaVue("releve_bancaire", ROLES, lus, {
    montant: (m) => (Number(m) / 1000).toFixed(3),
  });
const LUS: Lus = [
  lu("banque_nom", "BANQUE FICTIVE"),
  lu("solde_initial", "1000000"),
  lu("solde_initial_sens", "credit"),
  lu("solde_final", "1300000"),
  lu("solde_final_sens", "credit"),
  lu("ligne_date_operation", "2026-04-02", 1),
  lu("ligne_libelle", "VERSEMENT", 1),
  lu("ligne_credit", "300000", 1),
];
const releve = (sur: Record<string, unknown> = {}) => ({
  importable: true,
  rib: null,
  lignes: [],
  compteId: null,
  importees: [],
  compteAOuvrir: { code: "5321", libelle: "Banque" },
  ...sur,
});

const monter = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );

describe("la revue d'un relevé", () => {
  beforeEach(() => {
    api.vue.mockResolvedValue(vueDe(LUS));
    api.releveLu.mockResolvedValue(releve());
    api.corriger.mockResolvedValue({ corrigees: 2 });
    api.comptes.mockResolvedValue([]);
    api.ouvrirCompte.mockResolvedValue("compte-1");
    api.importer.mockResolvedValue({ added: 1, skipped: 0 });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("s'ouvre sur ce que le relevé dit, sans détail de facture, ni sens, ni règlement", async () => {
    monter();
    const onglet = await screen.findByRole("tab", { name: /^Relevé bancaire/ });
    expect(onglet.getAttribute("aria-selected")).toBe("true");
    expect(api.vue).toHaveBeenCalledWith(PIECE, "fr", { revue: true });
    expect(screen.getByRole("tab", { name: /^cab\.revue\.rappro/ })).toBeTruthy();
    for (const absent of [
      /cab\.review\.contenu\.articles/,
      /cab\.review\.contenu\.paiements/,
      /cab\.review\.onglet\.ecriture/,
    ])
      expect(screen.queryByRole("tab", { name: absent })).toBeNull();
    expect(await screen.findByText("VERSEMENT")).toBeTruthy();
    expect(await screen.findByText("cab.revue.ferme")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("BANQUE FICTIVE");
  });

  it("un champ non lu a son crayon ; un solde s'envoie avec son sens", async () => {
    api.vue.mockResolvedValue(vueDe([]));
    api.releveLu.mockResolvedValue(releve({ importable: false }));
    monter();
    const crayon = await screen.findByRole("button", {
      name: "pme.crayon.titre(pme.vue.role.solde_initial)",
    });
    fireEvent.click(crayon);
    const saisie = await screen.findByRole("textbox");
    fireEvent.change(saisie, { target: { value: "1000,000" } });
    fireEvent.click(screen.getByRole("radio", { name: /credit/i }));
    fireEvent.click(screen.getByRole("button", { name: /pme\.crayon\.enregistrer|corriger/i }));
    await waitFor(() => expect(api.corriger).toHaveBeenCalled());
    const [piece, corrections] = api.corriger.mock.calls[0]!;
    expect(piece).toBe(PIECE);
    expect(corrections).toEqual([
      { champ: "solde_initial", rang: null, valeur: expect.stringMatching(/^1000[.,]000$/) },
      { champ: "solde_initial_sens", rang: null, valeur: "credit" },
    ]);
  });

  it("fermé, il part au rapprochement sur le compte qu'on ouvre d'un geste", async () => {
    monter();
    fireEvent.click(await screen.findByRole("tab", { name: /^cab\.revue\.rappro/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: "cab.revue.rappro.ouvrirEtEnvoyer" }),
    );
    await waitFor(() =>
      expect(api.importer).toHaveBeenCalledWith({
        tenantId: "client",
        pieceId: PIECE,
        compteId: "compte-1",
      }),
    );
    expect(api.ouvrirCompte).toHaveBeenCalledWith(
      expect.objectContaining({ label: "BANQUE FICTIVE", accountCode: "5321", devise: "TND" }),
    );
  });

  it("des comptes bancaires qui ne se chargent pas se disent, sans proposer d'en ouvrir un", async () => {
    api.comptes.mockRejectedValue(new Error("lecture coupée"));
    monter();
    fireEvent.click(await screen.findByRole("tab", { name: /^cab\.revue\.rappro/ }));
    await waitFor(() => expect(screen.queryByText("common.loading")).toBeNull());
    expect({
      alerte: screen.queryAllByRole("alert").length > 0,
      ouverture:
        screen.queryByRole("button", { name: "cab.revue.rappro.ouvrirEtEnvoyer" }) !== null,
    }).toEqual({ alerte: true, ouverture: false });
  });

  it("tant qu'il ne se ferme pas, le rapprochement attend", async () => {
    api.releveLu.mockResolvedValue(releve({ importable: false }));
    monter();
    fireEvent.click(await screen.findByRole("tab", { name: /^cab\.revue\.rappro/ }));
    expect(await screen.findByText("cab.revue.rappro.attend")).toBeTruthy();
    // Le geste reste à sa place dans la barre, désactivé.
    const geste = screen.getByRole("button", { name: "cab.revue.rappro.envoyer" });
    expect((geste as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "cab.revue.rappro.ouvrirEtEnvoyer" })).toBeNull();
  });
});
