/**
 * Une pièce pas encore lue dit ce qui lui arrive (29 décembre 2026) : le fichier jamais reçu se dit
 * tel quel, sans « Lire » qui ne peut qu'échouer ; une pièce retournée par la comptabilité montre
 * son motif, ses sorties et l'étape du retour, comme une pièce lue.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "00000000-0000-4000-8000-0000000000a2";
const etat = vi.hoisted(() => ({ dossier: null as unknown, retour: null as unknown }));

const dossierDe = (faits: Record<string, unknown>) => ({
  piece: {
    id: ID,
    tenantId: "pme",
    status: "capturee",
    vis: "partage",
    documentKind: null,
    createdAt: "2026-12-01T09:00:00Z",
    auteurId: "u1",
    remplace: null,
    remplaceePar: null,
    versionCourante: ID,
  },
  contenu: null,
  fichierAbsent: false,
  extraction: null,
  precisions: {},
  corrections: [],
  prouves: [],
  archive: null,
  lectureRefusee: null,
  suivi: {
    envoyeeLe: "2026-12-01T10:00:00Z",
    vueLe: null,
    vuePar: null,
    corrigeeLe: null,
    priseLe: null,
    prise: null,
    prisePar: null,
  },
  circuit: null,
  citations: [],
  tokens: [],
  ...faits,
});

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ pieceId: "00000000-0000-4000-8000-0000000000a2" }),
    useSearch: () => ({}),
  }),
  Link: ({ children }: { children: unknown }) => createElement("a", null, children as never),
  useCanGoBack: () => false,
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() } }),
  useRouterState: () => undefined,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (o: { queryKey: unknown[] }) => {
    if (o.queryKey[0] === "piece" && o.queryKey.length === 2)
      return { isPending: false, isSuccess: true, data: etat.dossier };
    if (o.queryKey[0] === "piece" && o.queryKey[2] === "retour")
      return { isPending: false, isSuccess: true, data: etat.retour };
    return { isPending: false, isSuccess: false, data: undefined };
  },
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
    aUnCabinet: true,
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

const ecran = () => renderToStaticMarkup(createElement(Route.options.component!));

describe("une pièce pas encore lue", () => {
  beforeEach(() => {
    etat.retour = null;
  });

  it("avec son fichier, se lit", () => {
    etat.dossier = dossierDe({});
    const html = ecran();
    expect(html).toContain("pme.read.run");
    expect(html).not.toContain("pme.lire.fichierAbsent");
  });

  it("sans son fichier, le dit et n'offre pas de la lire", () => {
    etat.dossier = dossierDe({ fichierAbsent: true });
    const html = ecran();
    expect(html).toContain("pme.lire.fichierAbsent");
    expect(html).not.toContain("pme.read.run");
    expect(html).not.toContain("pme.scan.final");
  });

  it("retournée, montre le motif et l'étape du retour, avec ou sans fichier", () => {
    etat.retour = {
      le: "2026-12-02T10:00:00Z",
      note: "Rien ne s'affiche.",
      motif: "illisible",
      motifLibelle: "Pièce illisible",
      geste: "reprendre_photo",
      chez: "cabinet",
      qui: "Cabinet d'essai",
      fait: false,
    };
    for (const fichierAbsent of [false, true]) {
      const d = dossierDe({ fichierAbsent });
      etat.dossier = { ...d, piece: { ...d.piece, status: "retournee" } };
      const html = ecran();
      expect(html).toContain("Pièce illisible");
      expect(html).toContain("Rien ne s&#x27;affiche.");
      expect(html).toContain("pme.retour.geste.reprendre_photo");
      expect(html).toContain("pme.piece.ou");
      expect(html.includes("pme.read.run")).toBe(!fichierAbsent);
    }
  });
});
