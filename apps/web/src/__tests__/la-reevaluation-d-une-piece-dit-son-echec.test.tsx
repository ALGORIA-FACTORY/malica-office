// @vitest-environment jsdom
/**
 * Sur la page d'une pièce en devise, la réévaluation à la clôture dont la lecture échoue se dit, et
 * se relance : son silence se lirait « rien à réévaluer ».
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reevaluation = vi.hoisted(() => vi.fn());

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useParams: () => ({ pieceId: "00000000-0000-4000-8000-000000000001" }),
    useSearch: () => ({}),
  }),
  Link: ({ children }: { children: ReactNode }) => <a href="#lien">{children}</a>,
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() } }),
  useCanGoBack: () => false,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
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
          documentKind: "facture_achat",
        },
        contenu: { type: "pdf" },
        extraction: null,
        citations: [],
        corrections: [],
      }),
      piecesIssuesDe: async () => [],
      paiementsDUnePiece: async () => [],
    },
    office: { ecrituresForPiece: async () => [], reevaluationDeLaPiece: reevaluation },
    acces: { peutSuperviser: async () => true },
    supervision: {
      listClients: async () => [],
      motifs: async () => [],
      auditForPiece: async () => [],
      queue: async () => [],
    },
    referential: {
      activePack: async () => ({ id: "pack" }),
      socleParams: async () => ({ moneyDecimals: 3 }),
      moyensDePaiement: async () => [],
      typesDeDocument: async () => [],
    },
    parametrage: { plan: async () => [] },
  }),
}));

import { Route } from "../routes/_authenticated/cabinet.piece.$pieceId";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

const A_REEVALUER = {
  dossier: "client",
  cloture: "2025-12-31",
  sens: "facture_achat",
  devise: "EUR",
  versDevise: "TND",
  montantOrigine: "1000.00",
  valeurAvant: "3300.000",
  valeurApres: "3350.000",
  ecart: null,
  ecritureId: null,
  raison: null,
  coursASaisir: null,
  cours: null,
};

const ouvrir = async () => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("tab", { name: /cab\.review\.contenu\.paiements/ }));
  await waitFor(() => expect(reevaluation).toHaveBeenCalled());
};

beforeEach(() => {
  reevaluation.mockReset();
});
afterEach(cleanup);

describe("la réévaluation d'une pièce à la clôture", () => {
  it("se montre quand la lecture réussit", async () => {
    reevaluation.mockResolvedValue(A_REEVALUER);
    await ouvrir();
    expect(await screen.findByText("cab.cloture.titre")).toBeTruthy();
  });

  it("dit l'échec de la lecture, et la relance d'un bouton", async () => {
    reevaluation.mockRejectedValueOnce(new Error("panne")).mockResolvedValue(A_REEVALUER);
    await ouvrir();
    fireEvent.click(await screen.findByRole("button", { name: /reessayer|retry/ }));
    expect(await screen.findByText("cab.cloture.titre")).toBeTruthy();
  });
});
