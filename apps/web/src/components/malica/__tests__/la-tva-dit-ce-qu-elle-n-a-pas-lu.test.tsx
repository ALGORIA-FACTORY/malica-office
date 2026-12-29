// @vitest-environment jsdom
/**
 * Les écrans de TVA ne se taisent pas : une lecture en échec se dit, elle ne passe pas pour une
 * absence ; et la fenêtre du dépôt montre la même taxe retenue que le mois du dossier.
 */
import type { Echeance, TvaADeclarer } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const MOIS = "2026-11";
const api = vi.hoisted(() => ({
  tvaDeLaPiece: vi.fn(),
  tvaADeclarer: vi.fn(),
  declarationsDeTva: vi.fn(),
  echeances: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ clientId: "k" }),
    useSearch: () => ({}),
  }),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "TN", currency: "TND" } }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/hooks/use-mois-du-cabinet", () => ({ useMoisDuCabinet: () => "2026-11" }));
vi.mock("@/components/malica/dossier-courant", () => ({ ecrireDossierCourant: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => {
  const vide = async () => [];
  const depot = (methodes: Record<string, unknown>) =>
    new Proxy(methodes, { get: (cible, nom: string) => cible[nom] ?? vide });
  return {
    office: () =>
      new Proxy(
        {
          supervision: depot({
            listClients: async () => [
              {
                tenantId: "k",
                name: "Transports Ksar",
                currency: "TND",
                jurisdiction: "TN",
                engagementStatus: "actif",
                counts: {},
              },
            ],
          }),
          office: depot(api),
          collab: depot({ echeances: api.echeances }),
          parametrage: depot({ fuseauDuCabinet: async () => null }),
          referential: depot({ activePack: async () => null }),
        } as Record<string, unknown>,
        { get: (cible, nom: string) => cible[nom] ?? depot({}) },
      ),
  };
});

import { MontantsDeLaDeclaration, useMontantsDeTva } from "@/components/malica/montants-de-tva";
import { PrendreLaTva } from "@/components/malica/prendre-la-tva";
import { TvaMoisParMois } from "@/components/malica/tva-mois-par-mois";
import { I18nProvider } from "@/i18n";
import { Route } from "@/routes/_authenticated/cabinet.dossier.$clientId";

const Dossier = (Route as unknown as { options: { component: () => ReactNode } }).options.component;

const CALCUL: TvaADeclarer = {
  periode: MOIS,
  devise: "TND",
  decimales: 3,
  collectee: "874.000",
  deductible: "100.000",
  credit: "0.000",
  tvaRetenue: "773.262",
  pieces: ["a"],
  aCocher: [],
  horsDuCalcul: 0,
};
const echeance = (reste: Partial<Echeance> = {}) =>
  ({
    id: "e",
    tenantId: "k",
    label: "TVA",
    period: MOIS,
    dueDate: "2026-12-21",
    status: "a_venir",
    depotPieceId: null,
    estTva: true,
    tvaARevoir: null,
    ...reste,
  }) as Echeance;

const montrer = (contenu: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>{contenu}</I18nProvider>
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("la TVA dit ce qu'elle n'a pas lu", () => {
  it("la case « prendre dans la déclaration » : sa lecture en échec se dit", async () => {
    api.tvaDeLaPiece.mockRejectedValue(new Error("panne"));
    montrer(<PrendreLaTva pieceId="p" inscrite />);
    await waitFor(() => expect(api.tvaDeLaPiece).toHaveBeenCalled());
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  const Fenetre = () => <MontantsDeLaDeclaration tva={useMontantsDeTva("k", MOIS)} />;
  const MOIS_DU_DOSSIER = (
    <TvaMoisParMois
      key="mois"
      client={{ id: "k", nom: "Transports Ksar" }}
      echeances={[echeance()]}
      declarations={[]}
      periode={MOIS}
      moisCourant={MOIS}
      enArchive={false}
      onLignes={null}
    />
  );
  for (const [ou, contenu] of [
    ["le mois du dossier", MOIS_DU_DOSSIER],
    ["la fenêtre du dépôt", <Fenetre key="fenetre" />],
  ] as const) {
    it(`la taxe retenue à un fournisseur étranger se lit dans ${ou}`, async () => {
      api.tvaADeclarer.mockResolvedValue(CALCUL);
      const { container } = montrer(contenu);
      await screen.findByText("874,000");
      expect(container.textContent).toContain("773,262");
    });
  }

  /** Les deux colonnes de chaque ligne de la fenêtre, les champs lus par leur valeur. */
  const lignes = () =>
    [...document.querySelectorAll(".cb-tva-montants :is(tbody, tfoot) tr")].map((tr) =>
      [...tr.children].map((c) =>
        (c.querySelector("input")?.value ?? c.textContent).replace(/\s/gu, " "),
      ),
    );
  const mois = (reste: Partial<TvaADeclarer>) =>
    api.tvaADeclarer.mockResolvedValue({
      ...CALCUL,
      deductible: "3900.000",
      tvaRetenue: "1900.000",
      tvaRetenueDeduite: "1900.000",
      ...reste,
    });

  it("le dépôt ajoute la taxe retenue au solde à payer, et dit ce qui s'en déduit", async () => {
    mois({ collectee: "5000.000" });
    montrer(<Fenetre />);
    await screen.findByText("TVA à payer");
    expect(lignes().slice(3)).toEqual([
      ["TVA à payer", "1 100,000", "1 100,000"],
      ["TVA retenue, à verser en plus", "1 900,000", "1900,000"],
      ["Total TVA et TVA retenue à verser", "3 000,000", "3 000,000"],
    ]);
    expect(screen.getByText("dont TVA retenue à un fournisseur étranger : 1 900,000")).toBeTruthy();
    expect(screen.getByText(/certificat sur TEJ/)).toBeTruthy();
    // Changée, elle demande un motif comme les autres montants.
    fireEvent.change(screen.getByRole("textbox", { name: "TVA retenue, à verser en plus" }), {
      target: { value: "1800" },
    });
    expect(screen.getByText("Le montant déposé diffère du calcul.")).toBeTruthy();
  });

  it("un crédit de TVA ne paie pas la taxe retenue", async () => {
    mois({ collectee: "1000.000" });
    montrer(<Fenetre />);
    await screen.findByText("Crédit à reporter");
    expect(lignes().at(3)).toEqual(["Crédit à reporter", "2 900,000", "2 900,000"]);
    expect(lignes().at(-1)!.slice(1)).toEqual(["1 900,000", "1 900,000"]);
  });

  it("sans taxe retenue, le dépôt n'en parle pas", async () => {
    api.tvaADeclarer.mockResolvedValue({ ...CALCUL, tvaRetenue: null });
    montrer(<Fenetre />);
    await screen.findByText("TVA à payer");
    expect(lignes()).toHaveLength(4);
    expect(screen.queryByText(/certificat sur TEJ/)).toBeNull();
  });

  it("les pièces hors du calcul et les écritures sans pièce se nomment", async () => {
    api.tvaADeclarer.mockResolvedValue({
      ...CALCUL,
      horsDuCalcul: 1,
      manquantes: [{ pieceId: "m", libelle: "Facture perdue", jour: "2026-11-04", montant: null }],
      sansPiece: [
        {
          ecritureId: "c",
          libelle: "Cession d'un véhicule",
          jour: "2026-11-20",
          sens: "collectee",
          montant: "1520.000",
          horsDuCalcul: false,
        },
      ],
    });
    montrer(MOIS_DU_DOSSIER);
    expect(await screen.findByText("Facture perdue")).toBeTruthy();
    expect(screen.getByText("Cession d'un véhicule")).toBeTruthy();
    expect(screen.getByText("1 écriture sans pièce comptée")).toBeTruthy();
  });

  for (const [cas, lecture] of [
    ["aucun montant gardé", async () => []],
    ["la lecture a échoué", () => Promise.reject(new Error("panne"))],
  ] as const) {
    it(`un mois déposé, ${cas} : l'écran dit lequel des deux`, async () => {
      const echec = cas === "la lecture a échoué";
      api.echeances.mockResolvedValue([echeance({ status: "fait", depotPieceId: "pdf" })]);
      api.tvaADeclarer.mockResolvedValue(CALCUL);
      api.declarationsDeTva.mockImplementation(lecture);
      montrer(<Dossier />);
      // Le mois ouvert est lu : son PDF se propose, ou l'échec se dit à sa place.
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: "Voir le PDF" }) ?? screen.queryByRole("alert"),
        ).not.toBeNull(),
      );
      expect(screen.queryByText("Malica ne connaît pas les montants déposés.") !== null).toBe(
        !echec,
      );
      expect(screen.queryAllByRole("alert").length > 0).toBe(echec);
    });
  }
});
