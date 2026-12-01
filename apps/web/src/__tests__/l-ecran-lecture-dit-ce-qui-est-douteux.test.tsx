/**
 * Pilote, « Facture achat 2026/142 » — l'écran Lecture. L'émetteur, la date et la TVA étaient
 * « à vérifier » alors qu'ils étaient justes : la confiance GLOBALE de la désignation abaissait
 * chaque ligne, et l'utilisateur voyait trois étiquettes sans savoir laquelle était douteuse.
 *
 * Le jugement ne nomme plus que les champs réellement douteux, avec leur raison, en mots simples ;
 * la confiance seulement globale se dit UNE fois, en tête, au lieu de s'accrocher à chaque ligne.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const dossier = vi.hoisted(() => ({
  piece: {
    id: "00000000-0000-4000-8000-0000000000a1",
    tenantId: "pme",
    status: "lue",
    vis: "entite",
    documentKind: "facture_achat",
    createdAt: "2026-11-02T10:00:00Z",
    auteurId: "u1",
    remplace: null,
    remplaceePar: null,
    versionCourante: "00000000-0000-4000-8000-0000000000a1",
  },
  contenu: null,
  extraction: {
    id: "x1",
    contract: "extract.v1",
    createdAt: "2026-11-02T10:00:00Z",
    flags: [],
    payload: {
      issuer: "FOURNISSEUR SA",
      document_date: "2026-11-02",
      document_kind: "facture_achat",
      currency: "TND",
      lines: [],
      articles: [],
      other_charges: [],
      totals: { base_ht: "400.000", vat: "76.000", ttc: "476.000" },
    },
  },
  precisions: {},
  corrections: [],
  prouves: ["totals.vat"],
  decimalesDeLaPiece: 3,
  baseProposee: null,
  retenue: null,
  archive: null,
  lectureRefusee: null,
  suivi: null,
  circuit: null,
  montantsDuCabinet: null,
  ecritureIllisible: false,
  // Une citation par ligne de la lecture : l'émetteur, la date, la TVA.
  citations: ["issuer", "document_date", "totals.vat"].map((field) => ({
    field,
    page: 1,
    bbox: { x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.12 },
    zone: null,
  })),
  tokens: [],
}));

/** Ce que le jugement dit de la proposition : change d'un cas à l'autre. */
const jugement = vi.hoisted(() => ({
  courant: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ pieceId: "00000000-0000-4000-8000-0000000000a1" }),
    useSearch: () => ({}),
  }),
  Link: ({ children }: { children: unknown }) => createElement("a", null, children as never),
  useCanGoBack: () => false,
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() } }),
  useRouterState: () => undefined,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (o: { queryKey: unknown[] }) =>
    o.queryKey[0] === "piece" && o.queryKey.length === 2
      ? { isPending: false, isSuccess: true, data: dossier }
      : o.queryKey[0] === "proposition"
        ? { isPending: false, isSuccess: true, data: jugement.courant }
        : { isPending: false, isSuccess: false, data: undefined },
  useQueries: () => [],
  useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
    getQueryData: () => undefined,
    setQueryData: vi.fn(),
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "pme",
    entityId: null,
    jurisdiction: "TN",
    currency: "TND",
    packId: null,
    orgName: "Société",
    matricule: null,
    adresse: null,
    dossiers: [{ id: "pme", name: "Société" }],
    choisirDossier: vi.fn(),
    societeAffichee: "pme",
    afficherSociete: vi.fn(),
    aUnCabinet: false,
    reprendreLaPhoto: vi.fn(),
    forfait: { ligne: null, enCours: false, illisible: false },
  }),
}));
vi.mock("@/components/malica/document-view", () => ({ DocumentView: () => null }));
vi.mock("@/components/malica/apercu-de-piece", () => ({ ApercuDePiece: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));

import { Route } from "@/routes/_authenticated/pme.piece.$pieceId";

const rendu = (proposition: Record<string, unknown>) => {
  jugement.courant = { ok: false, controlesEnDefaut: [], ...proposition };
  return renderToStaticMarkup(createElement(Route.options.component!));
};
const compte = (html: string, motif: string) => html.split(motif).length - 1;

describe("l'écran Lecture dit ce qui est réellement douteux", () => {
  it("une confiance seulement globale : une note en tête, aucune étiquette « à vérifier » par ligne", () => {
    const html = rendu({ champsAVerifier: [], raisonsDeLecture: {}, confianceGlobale: 0.5 });
    expect(compte(html, "pme.lecture.globalePeuSure")).toBe(1);
    expect(compte(html, "pme.citation.aVerifier")).toBe(0);
  });

  it("un champ réellement mal lu : étiqueté, avec sa raison, et lui seul", () => {
    const html = rendu({
      champsAVerifier: ["issuer"],
      raisonsDeLecture: { issuer: "lecture_peu_sure" },
      confianceGlobale: null,
    });
    expect(compte(html, "pme.citation.aVerifier")).toBe(1);
    expect(compte(html, "pme.lecture.raison.lecture_peu_sure")).toBe(1);
    expect(compte(html, "pme.lecture.globalePeuSure")).toBe(0);
  });

  it("les deux ensemble : la note une fois, l'étiquette sur la seule ligne douteuse", () => {
    const html = rendu({
      champsAVerifier: ["document_date"],
      raisonsDeLecture: { document_date: "date_hors_periode" },
      confianceGlobale: 0.5,
    });
    expect(compte(html, "pme.lecture.globalePeuSure")).toBe(1);
    expect(compte(html, "pme.citation.aVerifier")).toBe(1);
    expect(compte(html, "pme.lecture.raison.date_hors_periode")).toBe(1);
  });

  it("un jugement d'avant (sans raison) : le champ reste à vérifier, sans raison inventée", () => {
    const html = rendu({ champsAVerifier: ["issuer"] });
    expect(compte(html, "pme.citation.aVerifier")).toBe(1);
    expect(html).not.toContain("pme.lecture.raison.");
    expect(compte(html, "pme.lecture.globalePeuSure")).toBe(0);
  });
});
