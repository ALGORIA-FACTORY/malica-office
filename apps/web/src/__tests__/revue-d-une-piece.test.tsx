// @vitest-environment jsdom
/**
 * L'écran de revue d'une pièce, côté cabinet : le retour, les libellés de
 * ligne, et la qualification fiscale du règlement.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CompteDuPlan,
  Ecriture,
  PropositionDeReglement,
} from "@malica/socle/ports/repositories";

const nav = vi.hoisted(() => ({ peutRevenir: false, retour: vi.fn(), naviguer: vi.fn() }));
const api = vi.hoisted(() => ({
  ecritures: vi.fn(),
  reglement: vi.fn(),
  paiements: vi.fn(),
  book: vi.fn(),
  cours: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useParams: () => ({ pieceId: "00000000-0000-4000-8000-000000000001" }),
    useSearch: () => ({}),
  }),
  Link: ({
    to,
    children,
    onClick,
    ...reste
  }: {
    to: string;
    children: ReactNode;
    onClick?: (e: unknown) => void;
    [cle: string]: unknown;
  }) => {
    const { params: _p, search: _s, ...attributs } = reste;
    return (
      <a
        href={to}
        onClick={(e) => {
          onClick?.(e);
          // jsdom ne navigue pas : seul compte ce que l'écran a demandé au routeur.
          e.preventDefault();
        }}
        {...attributs}
      >
        {children}
      </a>
    );
  },
  useNavigate: () => nav.naviguer,
  useRouter: () => ({ history: { back: nav.retour } }),
  useCanGoBack: () => nav.peutRevenir,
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
      paiementsDUnePiece: api.paiements,
    },
    office: {
      ecrituresForPiece: api.ecritures,
      propositionDeReglement: api.reglement,
      inscrireLeReglement: vi.fn(),
      book: api.book,
      saisirLeCoursDuReglement: api.cours,
    },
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
    parametrage: {
      plan: async (): Promise<CompteDuPlan[]> => [
        { code: "4011", libelle: "Fournisseurs", origine: "officiel" } as CompteDuPlan,
      ],
    },
  }),
}));

import { Route } from "../routes/_authenticated/cabinet.piece.$pieceId";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

/** Les règlements et justificatifs se lisent dans leur onglet, comme sur la maquette du 13/12. */
async function ouvrirLesReglements() {
  fireEvent.click(await screen.findByRole("tab", { name: /cab\.review\.contenu\.paiements/ }));
}

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Ecran />
    </QueryClientProvider>,
  );
}

const reglement = (
  retenue: unknown,
  retenueLue: { code: string; assiette: string; montant: string } | null = null,
): PropositionDeReglement =>
  ({
    ok: true,
    inscrite: null,
    ecriture: {
      journal: "BQ",
      dateEcriture: "2026-10-20",
      devise: "TND",
      libelle: "Règlement",
      lignes: [
        { account_code: "4011", libelle: "Retenue 1,5 % / tiers", debit: "18.512", credit: "0" },
      ],
    },
    tauxDisponibles: [{ code: "RAS", taux: "0.015", libelle: "RAS 1,5 %", famille: "ir" }],
    ttc: "1234.500",
    paye: "1215.988",
    retenue,
    retenueLue,
  }) as PropositionDeReglement;

beforeEach(() => {
  nav.peutRevenir = false;
  nav.retour.mockReset();
  api.ecritures.mockResolvedValue([]);
  api.paiements.mockResolvedValue([]);
  api.reglement.mockReset();
});
afterEach(cleanup);

describe("revue d'une pièce", () => {
  it("revient à l'écran d'où l'on vient, et à la file de revue sans historique", async () => {
    nav.peutRevenir = true;
    monter();
    const retour = await screen.findByRole("link", { name: "cab.review.back" });
    expect(retour.getAttribute("href")).toBe("/cabinet");
    fireEvent.click(retour);
    expect(nav.retour).toHaveBeenCalledTimes(1);
    cleanup();

    nav.peutRevenir = false;
    monter();
    fireEvent.click(await screen.findByRole("link", { name: "cab.review.back" }));
    expect(nav.retour).toHaveBeenCalledTimes(1);
  });

  it("montre l'intitulé du compte ET le libellé de la ligne", async () => {
    api.ecritures.mockResolvedValue([
      {
        id: "e",
        vivante: true,
        libelle: "Facture F1",
        journal: "AC",
        dateEcriture: "2026-10-20",
        devise: "TND",
        lines: [
          {
            ordinal: 1,
            accountCode: "4011",
            libelle: "Retenue 1,5 % / tiers",
            debit: "0",
            credit: "18.512",
            taxCode: null,
          },
        ],
      } as unknown as Ecriture,
    ]);
    monter();
    // L'écriture s'édite sur place : l'intitulé du compte s'affiche sous le
    // code (et dans la liste du plan), le libellé de la ligne est la valeur
    // de son champ.
    fireEvent.click(await screen.findByRole("button", { name: /Retenue 1,5 % \/ tiers/ }));
    expect((await screen.findAllByText("Fournisseurs")).length).toBeGreaterThan(0);
  });

  describe("le traitement fiscal du règlement", () => {
    beforeEach(() => {
      api.paiements.mockResolvedValue([
        {
          id: "paiement",
          moyenCode: "virement",
          montantMineur: 1215988,
          devise: "TND",
          payeLe: "2026-10-20",
          reference: null,
          justificatifPieceId: "talon",
          eteint: false,
        },
      ]);
    });

    it("au-dessus du seuil, « sans retenue » se motive avant d'être envoyé", async () => {
      // Décision du 24 octobre 2026 : sous le seuil rien n'est demandé ;
      // au-dessus, ne rien retenir est une décision qui se motive.
      api.reglement.mockImplementation(async (_id: string, q?: unknown) =>
        reglement(q ? { cas: "sans_objet" } : { cas: "a_confirmer" }),
      );
      monter();
      await ouvrirLesReglements();
      const verifier = await screen.findByRole("button", { name: "cab.retenue.preview" });
      expect((verifier as HTMLButtonElement).disabled).toBe(true);
      // Le bouton grisé dit ce qui manque.
      expect(screen.getByText("cab.retenue.manqueJustification")).toBeTruthy();
      fireEvent.change(screen.getByLabelText("cab.retenue.taxEvidence"), {
        target: { value: "Attestation d'exonération 118" },
      });
      expect(screen.getByText("cab.retenue.manqueVerification")).toBeTruthy();
      expect((verifier as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(verifier);
      await waitFor(() =>
        expect(api.reglement).toHaveBeenLastCalledWith("paiement", {
          codes: [],
          baseReglee: "1215.988",
          tvaReglee: null,
          assietteIR: null,
          justification: "Attestation d'exonération 118",
        }),
      );
    });

    it("la retenue imprimée sur la facture ouvre la qualification, pré-remplie", async () => {
      // La note d'honoraires de MAP : la retenue lue et reconnue au référentiel.
      api.reglement.mockResolvedValue(
        reglement({ cas: "sans_objet" }, { code: "RAS", assiette: "1234.500", montant: "18.512" }),
      );
      monter();
      await ouvrirLesReglements();
      const retenue = (await screen.findByRole("combobox", {
        name: "cab.retenue.withholding",
      })) as HTMLSelectElement;
      await waitFor(() => expect(retenue.value).toBe("RAS"));
      expect(screen.getByText("cab.retenue.lueSurLaFacture")).toBeTruthy();
      expect((screen.getByLabelText("cab.retenue.irBase") as HTMLInputElement).value).toBe(
        "1234.500",
      );
      // Une proposition, pas une qualification : rien n'est envoyé sans le comptable.
      expect(api.reglement).not.toHaveBeenCalledWith("paiement", expect.anything());
    });

    it("sous le seuil, le comptable peut quand même déclarer une retenue", async () => {
      api.reglement.mockResolvedValue(reglement({ cas: "sans_objet" }));
      monter();
      await ouvrirLesReglements();
      expect(screen.queryByRole("combobox", { name: "cab.retenue.withholding" })).toBeNull();
      fireEvent.click(await screen.findByRole("button", { name: "cab.retenue.declarer" }));
      expect(await screen.findByRole("combobox", { name: "cab.retenue.withholding" })).toBeTruthy();
    });

    it("relit « 1 234,500 » comme l'écran l'affiche, et exige le certificat d'une retenue", async () => {
      api.reglement.mockResolvedValue(reglement({ cas: "a_confirmer" }));
      monter();
      await ouvrirLesReglements();
      const retenue = await screen.findByRole("combobox", { name: "cab.retenue.withholding" });
      fireEvent.change(retenue, { target: { value: "RAS" } });
      const verifier = screen.getByRole("button", { name: "cab.retenue.preview" });
      expect((verifier as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText("cab.retenue.grossSettled"), {
        target: { value: "1 234,500" },
      });
      fireEvent.change(screen.getByLabelText("cab.retenue.taxEvidence"), {
        target: { value: "Certificat 12" },
      });
      expect((verifier as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(verifier);
      await waitFor(() =>
        expect(api.reglement).toHaveBeenLastCalledWith(
          "paiement",
          expect.objectContaining({ codes: ["RAS"], baseReglee: "1234.500" }),
        ),
      );
    });

    it("refuse d'envoyer un montant illisible", async () => {
      api.reglement.mockResolvedValue(reglement({ cas: "a_confirmer" }));
      monter();
      await ouvrirLesReglements();
      fireEvent.change(await screen.findByRole("combobox", { name: "cab.retenue.withholding" }), {
        target: { value: "RAS" },
      });
      fireEvent.change(screen.getByLabelText("cab.retenue.grossSettled"), {
        target: { value: "1,234.500" },
      });
      fireEvent.change(screen.getByLabelText("cab.retenue.taxEvidence"), {
        target: { value: "Certificat 12" },
      });
      expect(screen.getByRole("alert").textContent).toBe("cab.retenue.montantIllisible");
      expect(
        (screen.getByRole("button", { name: "cab.retenue.preview" }) as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    it("sous le seuil, le moteur rend « sans objet » : l'écran le dit, sans rien demander", async () => {
      api.reglement.mockResolvedValue(reglement({ cas: "sans_objet" }));
      monter();
      await ouvrirLesReglements();
      expect(await screen.findByText("cab.retenue.sansObjet")).toBeTruthy();
      expect(screen.queryByRole("group")).toBeNull();
      expect(
        (screen.getByRole("button", { name: "cab.review.reglement.inscrire" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
      // Le libellé de la ligne du règlement reste lisible à côté de l'intitulé.
      expect(screen.getAllByText("Retenue 1,5 % / tiers").length).toBeGreaterThan(0);
    });
  });

  it("une annulation demandée par le client attend l'inscription de l'expert", async () => {
    api.paiements.mockResolvedValue([
      {
        id: "paiement",
        moyenCode: "virement",
        montantMineur: 100000,
        devise: "TND",
        payeLe: "2026-10-20",
        reference: null,
        justificatifPieceId: null,
        eteint: true,
        annulationAInscrire: "contre-passation",
      },
    ]);
    api.book.mockResolvedValue(undefined);
    monter();
    await ouvrirLesReglements();
    expect(await screen.findByText("cab.review.paiement.annulationAInscrire")).toBeTruthy();
    expect(screen.queryByText("cab.review.paiement.eteint")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "cab.review.paiement.inscrireAnnulation" }));
    await waitFor(() => expect(api.book).toHaveBeenCalledWith("contre-passation"));
  });

  const paiement = (id: string, autre: object = {}) => ({
    id,
    moyenCode: "virement",
    montantMineur: 100000,
    devise: "TND",
    decimales: 3,
    payeLe: "2026-10-20",
    reference: null,
    justificatifPieceId: null,
    eteint: false,
    annulationAInscrire: null,
    ...autre,
  });
  const bouton = (nom: string) => screen.findByRole("button", { name: nom });

  it("un règlement corrigé s'inscrit dans l'ordre : l'annulation d'abord", async () => {
    const ancien = { eteint: true, annulationAInscrire: "contre-passation" };
    api.paiements.mockResolvedValue([paiement("nouveau"), paiement("ancien", ancien)]);
    api.reglement.mockResolvedValue(reglement({ cas: "sans_objet" }));
    api.book.mockResolvedValue(undefined);
    monter();
    await ouvrirLesReglements();
    const etape = await screen.findByText("cab.reglement.etape.annuler");
    const suivante = await screen.findByText(/cab\.reglement\.etape\.inscrire/);
    expect(etape.compareDocumentPosition(suivante) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(((await bouton("cab.review.reglement.inscrire")) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText("refus.ecriture.annulation_d_abord")).toBeTruthy();

    api.paiements.mockResolvedValue([paiement("nouveau"), paiement("ancien", { eteint: true })]);
    fireEvent.click(await bouton("cab.review.paiement.inscrireAnnulation"));
    await waitFor(async () =>
      expect(((await bouton("cab.review.reglement.inscrire")) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    expect(screen.queryByText("refus.ecriture.annulation_d_abord")).toBeNull();
  });

  it("un règlement en devise demande son cours, puis montre l'écart de change", async () => {
    api.paiements.mockResolvedValue([paiement("paiement", { devise: "EUR", decimales: 2 })]);
    const facture = { taux: "3.3", date: "2026-10-05" };
    api.reglement.mockResolvedValue({
      ok: false,
      raison: "refus.ecriture.reglement_cours_a_saisir",
      coursASaisir: { devise: "EUR", versDevise: "TND", jour: "2026-10-12", source: "BCT" },
      coursDeLaFacture: facture,
    });
    monter();
    await ouvrirLesReglements();
    expect(await screen.findByText("cab.cours.facture")).toBeTruthy();
    // La clé du refus ne s'affiche jamais telle quelle.
    expect(screen.queryByText("refus.ecriture.reglement_cours_a_saisir")).toBeNull();
    expect(screen.queryByRole("button", { name: "cab.review.reglement.inscrire" })).toBeNull();

    api.reglement.mockResolvedValue({
      ...reglement({ cas: "sans_objet" }),
      tauxDisponibles: [],
      change: {
        devise: "EUR",
        versDevise: "TND",
        coursDeLaFacture: facture,
        cours: { taux: "3.4", unite: 1, date: "2026-10-12", source: "BCT" },
        ecart: "119.000",
        exerciceClosDepuis: false,
      },
    });
    api.cours.mockResolvedValue({});
    fireEvent.change(screen.getByLabelText("cab.cours.taux"), { target: { value: "3,4" } });
    fireEvent.click(await bouton("cab.cours.enregistrer"));
    await waitFor(() => expect(api.cours).toHaveBeenCalledWith("paiement", "3.4", 1, null));
    expect(await screen.findByText("cab.reglement.change.perte")).toBeTruthy();
    expect(await bouton("cab.review.reglement.inscrire")).toBeTruthy();
  });

  it("une retenue choisie sous son seuil dit le cas du paiement groupé", async () => {
    api.paiements.mockResolvedValue([paiement("paiement")]);
    api.reglement.mockResolvedValue({
      ...reglement({ cas: "sans_objet" }),
      ttc: "600.000",
      paye: "591.000",
      tauxDisponibles: [
        { code: "RAS", taux: "0.015", libelle: "RAS 1,5 %", famille: "ir", seuil: "1000.0" },
      ],
    });
    monter();
    await ouvrirLesReglements();
    fireEvent.click(await bouton("cab.retenue.declarer"));
    expect(screen.queryByText("cab.retenue.sousLeSeuil")).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "cab.retenue.withholding" }), {
      target: { value: "RAS" },
    });
    expect(await screen.findByText("cab.retenue.sousLeSeuil")).toBeTruthy();
  });

  it("une retenue imprimée et non gardée se signale, sans se pré-remplir", async () => {
    api.paiements.mockResolvedValue([paiement("paiement")]);
    api.reglement.mockResolvedValue({
      ...reglement({ cas: "sans_objet" }),
      retenueNonGardee: "18.512",
    });
    monter();
    await ouvrirLesReglements();
    expect(await screen.findByText("cab.retenue.nonGardee")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "cab.retenue.withholding" })).toBeNull();
  });

  it("le règlement vivant d'abord ; les annulés se replient sous une ligne", async () => {
    const reglementDe = (id: string, eteint: boolean) => ({
      id,
      moyenCode: "virement",
      montantMineur: 100000,
      devise: "TND",
      payeLe: "2026-10-20",
      reference: null,
      justificatifPieceId: null,
      eteint,
      annulationAInscrire: null,
    });
    // L'ordre de staging : six annulés, puis le vivant.
    api.paiements.mockResolvedValue([
      ...["a1", "a2", "a3", "a4", "a5", "a6"].map((id) => reglementDe(id, true)),
      reglementDe("vivant", false),
    ]);
    monter();
    await ouvrirLesReglements();
    const repli = await screen.findByRole("button", { name: "cab.review.paiement.annules" });
    expect(repli.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("cab.review.paiement.eteint")).toBeNull();

    fireEvent.click(repli);
    expect(repli.getAttribute("aria-expanded")).toBe("true");
    const lignes = screen.getAllByText("cab.review.paiement.eteint");
    expect(lignes).toHaveLength(6);
    // Le vivant est rendu avant le premier annulé : la première ligne n'est pas éteinte.
    const premiere = screen.getAllByText("cab.review.paiement.sansPreuve")[0]!.closest("li")!;
    expect(premiere.textContent).not.toContain("cab.review.paiement.eteint");
    expect(
      premiere.compareDocumentPosition(lignes[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
