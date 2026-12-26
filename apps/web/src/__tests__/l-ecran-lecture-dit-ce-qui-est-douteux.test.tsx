/**
 * Pilote, « Facture achat 2026/142 » — l'écran Lecture. L'émetteur, la date et la TVA étaient
 * « à vérifier » alors qu'ils étaient justes : la confiance GLOBALE de la désignation abaissait
 * chaque ligne, et l'utilisateur voyait trois étiquettes sans savoir laquelle était douteuse.
 *
 * Le jugement ne nomme plus que les champs réellement douteux, avec leur raison, en mots simples ;
 * la confiance seulement globale se dit UNE fois, en tête, au lieu de s'accrocher à chaque ligne.
 */
import { MESSAGES } from "@malica/socle/messages";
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
    expect(compte(html, "pme.champ.aVerifier")).toBe(0);
  });

  it("un champ réellement mal lu : étiqueté, avec sa raison, et lui seul", () => {
    const html = rendu({
      champsAVerifier: ["issuer"],
      raisonsDeLecture: { issuer: "lecture_peu_sure" },
      confianceGlobale: null,
    });
    expect(compte(html, "pme.champ.aVerifier")).toBe(1);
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
    expect(compte(html, "pme.champ.aVerifier")).toBe(1);
    expect(compte(html, "pme.lecture.raison.date_hors_periode")).toBe(1);
  });

  it("un jugement d'avant (sans raison) : le champ reste à vérifier, sans raison inventée", () => {
    const html = rendu({ champsAVerifier: ["issuer"] });
    expect(compte(html, "pme.champ.aVerifier")).toBe(1);
    expect(html).not.toContain("pme.lecture.raison.");
    expect(compte(html, "pme.lecture.globalePeuSure")).toBe(0);
  });
});

/**
 * Un seul état « corrigé » (8 décembre 2026) : le serveur dit quels champs une personne a
 * corrigés, et par qui ; leur valeur l'emporte sur le calcul.
 */
describe("l'écran Lecture dit qui a corrigé, et si le moteur ferme", () => {
  it("corrigé par vous, et le calcul ferme : « Corrigé par vous », pas « à vérifier »", () => {
    const html = rendu({
      champsAVerifier: [],
      raisonsDeLecture: {},
      champsCorriges: [{ champ: "totals.vat", par: "Amel Ben Salah", parVous: true }],
    });
    expect(compte(html, "pme.champ.corrige.vous")).toBeGreaterThan(0);
    expect(compte(html, "pme.champ.aVerifier")).toBe(0);
  });

  it("corrigé par vous, mais le total ne ferme pas : votre valeur l'emporte, sans ambre", () => {
    const html = rendu({
      champsAVerifier: ["totals.vat"],
      raisonsDeLecture: { "totals.vat": "ne_ferme_pas" },
      champsCorriges: [{ champ: "totals.vat", par: "Amel Ben Salah", parVous: true }],
    });
    expect(compte(html, "pme.champ.corrige.vous")).toBeGreaterThan(0);
    expect(html).not.toMatch(/data-ton="am"[^>]*>\s*<span class="mot">/);
  });

  // Décision du dirigeant, 25 décembre 2026 : la main de la personne l'emporte sur le moteur.
  it("le total donné par une personne fait taire l'échec du calcul, sans dire « juste »", () => {
    const enEchec = {
      verdict: "anomalie",
      verdictCode: "anomalie",
      controlesEnDefaut: ["coherence_arithmetique"],
    };
    const avant = rendu(enEchec);
    expect(avant).toContain("pme.decision.montants.titre");
    // Une TVA corrigée est retenue ; le total, que personne n'a donné, reste contredit.
    const autreMontant = rendu({
      ...enEchec,
      champsCorriges: [{ champ: "totals.vat", par: null, parVous: true }],
    });
    expect(autreMontant).toContain("pme.decision.montants.titre");
    const apres = rendu({
      ...enEchec,
      champsCorriges: [{ champ: "totals.ttc", par: null, parVous: true }],
    });
    for (const echec of [
      "pme.decision.montants.titre",
      "pme.detail.totalNeFermePas",
      "pme.bloque.",
      "pme.decision.tombeJuste",
    ])
      expect(apres).not.toContain(echec);
  });

  it("ce que la valeur ne tranche pas reste dit : un doublon bloque encore", () => {
    const html = rendu({
      verdict: "anomalie",
      verdictCode: "anomalie",
      controlesEnDefaut: ["coherence_arithmetique", "doublon"],
      champsCorriges: [{ champ: "totals.ttc", par: null, parVous: true }],
    });
    expect(html).toContain("pme.bloque.anomalie");
    expect(html).not.toContain("pme.decision.montants.titre");
  });

  it("corrigé par un tiers : son nom ; une initiale seule ne se montre jamais", () => {
    const nomme = rendu({
      champsAVerifier: [],
      champsCorriges: [{ champ: "issuer", par: "Amel Ben Salah", parVous: false }],
    });
    expect(compte(nomme, "pme.champ.corrige.par")).toBeGreaterThan(0);
    const initiale = rendu({
      champsAVerifier: [],
      champsCorriges: [{ champ: "issuer", par: "A", parVous: false }],
    });
    expect(compte(initiale, "pme.champ.corrige.par")).toBe(0);
    expect(compte(initiale, "pme.champ.corrige.tiers")).toBeGreaterThan(0);
  });
});

/**
 * OCR-42 (recette v29) — « libellé « TVA que vous récupérez » sur une vente ». Une vente ne récupère rien :
 * la TVA qu'elle porte est collectée. Le libellé suit le CÔTÉ de la pièce — celui que la personne a dit, puis
 * celui qu'on lui propose, puis celui de la lecture —, et jamais l'inverse.
 */
describe("la ligne de TVA dit le côté de la pièce (OCR-42)", () => {
  const avecLeCote = (lu: string, precisions: Record<string, string> = {}) => {
    const payload = dossier.extraction.payload;
    const avant = [payload.document_kind, dossier.precisions] as const;
    payload.document_kind = lu;
    dossier.precisions = precisions as typeof dossier.precisions;
    try {
      return rendu({ champsAVerifier: [], raisonsDeLecture: {}, confianceGlobale: null });
    } finally {
      payload.document_kind = avant[0];
      dossier.precisions = avant[1];
    }
  };

  it("une vente lue : « TVA que vous avez collectée », jamais « récupérez »", () => {
    const html = avecLeCote("facture_vente");
    expect(compte(html, "pme.verifie.tvaCollectee")).toBeGreaterThan(0);
    expect(compte(html, "pme.verifie.tvaRecuperee")).toBe(0);
  });

  it("un achat lu : « TVA que vous récupérez »", () => {
    const html = avecLeCote("facture_achat");
    expect(compte(html, "pme.verifie.tvaRecuperee")).toBeGreaterThan(0);
    expect(compte(html, "pme.verifie.tvaCollectee")).toBe(0);
  });

  it("le côté dit l'emporte sur le côté lu : une pièce lue achat, déclarée vente, collecte", () => {
    const html = avecLeCote("facture_achat", { sens: "facture_vente" });
    expect(compte(html, "pme.verifie.tvaCollectee")).toBeGreaterThan(0);
    expect(compte(html, "pme.verifie.tvaRecuperee")).toBe(0);
  });

  it("le côté proposé au cabinet l'emporte aussi sur le côté lu, tant que rien n'est dit", () => {
    const html = avecLeCote("facture_achat", { sens_propose: "facture_vente" });
    expect(compte(html, "pme.verifie.tvaCollectee")).toBeGreaterThan(0);
  });

  it("les deux libellés existent dans les trois langues, et aucun n'est celui de l'autre", () => {
    for (const l of ["fr", "en", "ar"] as const) {
      const d = MESSAGES[l] as Record<string, string>;
      expect(d["pme.verifie.tvaCollectee"]).toBeTruthy();
      expect(d["pme.verifie.tvaRecuperee"]).toBeTruthy();
      expect(d["pme.verifie.tvaCollectee"]).not.toBe(d["pme.verifie.tvaRecuperee"]);
    }
  });
});

describe("la ligne du client d'une vente dit qui a écrit le nom", () => {
  const vente = (proposition: Record<string, unknown>) => {
    const avant = dossier.precisions;
    dossier.precisions = { sens: "facture_vente", client: "SOCIETE D'ESSAI" } as typeof avant;
    try {
      return rendu({
        champsAVerifier: [],
        raisonsDeLecture: {},
        confianceGlobale: null,
        ...proposition,
      });
    } finally {
      dossier.precisions = avant;
    }
  };

  it("un nom saisi, sans zone sur la pièce : « Corrigé par vous », jamais « pas situé »", () => {
    const html = vente({
      champsCorriges: [{ champ: "client", par: null, parVous: true, confirme: false }],
    });
    expect(compte(html, "pme.champ.corrige.vous")).toBeGreaterThan(0);
    expect(compte(html, "pme.citation.missing")).toBe(0);
  });

  it("un nom que personne n'a dit, sans zone : la ligne le dit", () => {
    expect(compte(vente({}), "pme.citation.missing")).toBe(1);
  });
});
