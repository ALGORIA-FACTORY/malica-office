// @vitest-environment jsdom
/**
 * Les écrans de TVA ne se taisent pas : une lecture en échec se dit, elle ne passe pas pour une
 * absence ; et la fenêtre du dépôt montre la même taxe retenue que le mois du dossier.
 */
import type { Echeance, TvaADeclarer } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MOIS = "2026-11";
const api = vi.hoisted(() => ({
  tvaDeLaPiece: vi.fn(),
  tvaADeclarer: vi.fn(),
  declarationsDeTva: vi.fn(),
  echeances: vi.fn(),
  bookedExtracts: vi.fn(),
}));
const ref = vi.hoisted(() => ({
  activePack: vi.fn(),
  taxRates: vi.fn(),
  declarationTva: vi.fn(),
  socleParams: vi.fn(),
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
          referential: depot(ref),
        } as Record<string, unknown>,
        { get: (cible, nom: string) => cible[nom] ?? depot({}) },
      ),
  };
});

import { MontantsDeLaDeclaration } from "@/components/malica/montants-de-tva";
import { PrendreLaTva } from "@/components/malica/prendre-la-tva";
import { TvaMoisParMois } from "@/components/malica/tva-mois-par-mois";
import { I18nProvider } from "@/i18n";
import { Route } from "@/routes/_authenticated/cabinet.dossier.$clientId";
import { useMontantsDeTva } from "@/hooks/use-montants-de-tva";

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
    enRetardApres: "2026-12-21",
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

// Sans pack ni écriture, le dossier ne calcule rien.
beforeEach(() => {
  ref.activePack.mockResolvedValue(null);
  api.bookedExtracts.mockResolvedValue([]);
});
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

  it("le montant repris d'un mois déjà déclaré se lit avec son signe devant, dans les deux colonnes", async () => {
    mois({ collectee: "-133.000", tvaRetenue: null, tvaRetenueDeduite: null });
    montrer(<Fenetre />);
    const champ = await screen.findByRole("textbox", { name: "TVA collectée" });
    expect(champ.getAttribute("dir")).toBe("ltr");
    const calcul = champ.closest("tr")!.querySelector("td.num > bdi")!;
    expect(calcul.getAttribute("dir")).toBe("ltr");
    expect(calcul.textContent).toMatch(/^[-−]133,000$/u);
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

  it("la facture d'un mois déjà déclaré se nomme, et la taxe garde son signe", async () => {
    api.tvaADeclarer.mockResolvedValue({
      ...CALCUL,
      collectee: "-190.000",
      reprises: [
        {
          pieceId: "v",
          libelle: "FV-2026-118",
          jour: "2026-11-04",
          sens: "collectee",
          montant: "-190.000",
        },
      ],
    });
    montrer(MOIS_DU_DOSSIER);
    expect(await screen.findByText("1 facture d’un mois déjà déclaré, reprise ici")).toBeTruthy();
    const lien = screen.getByText("FV-2026-118").closest("a")!;
    expect(lien.textContent).toMatch(/Collectée [-−]190,000$/u);
    const collectee = screen.getAllByText("Collectée")[0]!.closest("div")!;
    expect(collectee.querySelector("dd")!.textContent).toMatch(/^[-−]190,000$/u);
  });

  it("les achats que la déclaration demande hors TVA se lisent à part, avec ce qui manque", async () => {
    api.echeances.mockResolvedValue([echeance()]);
    api.tvaADeclarer.mockResolvedValue(CALCUL);
    api.declarationsDeTva.mockResolvedValue([]);
    api.bookedExtracts.mockResolvedValue([
      {
        pieceId: "t",
        extract: {
          contract: "extract.v1",
          issuer: "Station",
          document_date: `${MOIS}-03`,
          document_kind: "facture_achat",
          currency: "TND",
          lines: [
            { label: "x", tax_code: "ND", base_ht: "100.000", vat_amount: "0.000", ttc: "100.000" },
          ],
          other_charges: [],
          articles: [],
          totals: { base_ht: "100.000", vat: "0.000", ttc: "100.000" },
        },
      },
    ]);
    ref.activePack.mockResolvedValue({ id: "pack", version: "1", ratified: true });
    ref.socleParams.mockResolvedValue({ moneyDecimals: 3 });
    ref.taxRates.mockResolvedValue([
      { code: "ND", label: "ND", rate: "0", validFrom: "2020-01-01", validTo: null },
    ]);
    ref.declarationTva.mockResolvedValue({
      natureParDefaut: "AUTRE",
      natures: [{ code: "AUTRE", label: "Autre" }],
      affectations: [],
      lignes: [
        {
          code: "INFO",
          label: "Achats sans droit à déduction",
          sens: "information",
          nature: null,
          codeDeTaxe: "ND",
          taxeSupportee: true,
          ordinal: 1,
          incertain: false,
        },
      ],
    });
    montrer(<Dossier />);
    fireEvent.click(await screen.findByRole("button", { name: "Lignes de la déclaration" }));
    const ligne = (await screen.findByText(/Achats sans droit à déduction/)).closest("li")!;
    expect(ligne.textContent).toContain("100,000");
    expect(ligne.textContent).toContain("à compléter");
    expect(screen.getByText(/Autres indications/)).toBeTruthy();
    expect(ref.taxRates).toHaveBeenCalledWith("pack", "TN", "fr", true);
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
