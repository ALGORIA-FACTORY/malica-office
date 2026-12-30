/**
 * Recette v29, LEC-03 — « dépôt en lot : 5 pièces créées, une par fichier, ordre stable, aucune perdue
 * ni doublée, progression visible ». Les trois premiers points sont tenus côté base (un-dossier-garde-
 * toutes-ses-pieces.test.ts) ; ce fichier tient le dernier, sur l'écran réel de capture (étape 3, « Je
 * lis ») : chaque fichier du lot a SA ligne, dans l'ordre du lot, avec SON état dit en mots ; le titre
 * compte les pièces tant que l'une tourne, puis dit « lues sur total » ; et le haut de l'écran donne le
 * rang de l'étape et un trait qui avance. Le texte est celui du dictionnaire français.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

const IDS = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-00000000000${n}`);

const monde = vi.hoisted(() => ({
  lot: [] as unknown[],
  search: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  useRouteContext: () => ({ user: { id: "personne" } }),
  createFileRoute: () => (options: unknown) => ({ options, useSearch: () => monde.search }),
  useNavigate: () => vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ isPending: false, isSuccess: false, data: undefined }),
  useQueries: () => [],
  useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));
vi.mock("@/hooks/use-pieces-lues", () => ({
  clePiecesLues: (t: string) => ["pieces-lues", t],
  usePiecesLues: () => ({ data: monde.lot, isPending: false, isSuccess: true }),
}));
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({ dossiers: [], types: [], pret: true, parCode: () => null }),
}));
vi.mock("@/hooks/use-rangements-prives", () => ({
  useRangementsPrives: () => ({ data: [], isPending: false }),
}));
vi.mock("@/hooks/use-destination-de-l-envoi", () => ({
  useDestinationDeLEnvoi: () => ({
    destination: "proprietaire",
    quiPour: () => "",
    quoiDuLot: () => "",
  }),
}));
vi.mock("@/hooks/use-gestes-du-circuit", () => {
  const geste = () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
    peut: () => true,
  });
  return { useEnvoyerUneAUne: geste, useMettreDeCote: geste, useSupprimerEnLot: geste };
});
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "pme",
    entityId: null,
    jurisdiction: "TN",
    currency: "TND",
    orgName: "Société",
    dossiers: [{ id: "pme", name: "Société" }],
    societeAffichee: "pme",
    capturing: false,
    file: { elements: [] },
    packId: null,
    ouvrirScanner: vi.fn(),
    choisirDossier: vi.fn(),
    captureError: null,
    reprendreLaPhoto: vi.fn(),
    forfait: { ligne: { lectures_restantes: 70 }, enCours: false, illisible: false },
  }),
}));
vi.mock("@/components/malica/apercu-de-piece", () => ({ ApercuDePiece: () => null }));
vi.mock("@/components/malica/detail-de-la-piece", () => ({ DetailDeLaPiece: () => null }));
vi.mock("@/components/malica/garde-du-bon", () => ({ GardeDuBon: () => null }));
vi.mock("@/components/malica/pour-qui", () => ({ SocieteDesPhotos: () => null }));
vi.mock("@/components/malica/rayons-prives", () => ({ RayonsPrives: () => null }));
vi.mock("@/components/malica/aide", () => ({ Aide: () => null }));
vi.mock("@/components/malica/societes-a-la-ligne", () => ({ SocietesALaLigne: () => null }));
vi.mock("@/components/malica/sources-de-capture", () => ({ SourcesDeCapture: () => null }));
vi.mock("@/components/malica/envoye", () => ({
  EcranEnvoye: () => null,
  PasEncoreParti: () => null,
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      ((fr as Record<string, string>)[cle] ?? cle).replace(/\{(\w+)\}/g, (_m, k: string) =>
        String(vars?.[k] ?? ""),
      ),
    locale: "fr",
    dir: "ltr",
  }),
}));

import { Route } from "@/routes/_authenticated/pme.capturer";

const il = new Date().toISOString();
const enCours = (id: string) => ({
  id,
  status: "capturee",
  vis: "entite",
  createdAt: il,
  emetteur: null,
  lecture: { etat: "en_cours", demandeLe: il, code: null, reessaieLe: null },
});
const lue = (id: string, emetteur: string) => ({
  id,
  status: "lue",
  vis: "entite",
  createdAt: il,
  emetteur,
  dateDocument: "2026-11-12",
  total: "119.000",
  devise: "TND",
  typeDeDocument: "facture_achat",
});

const rendre = (lot: unknown[]) => {
  monde.lot = lot;
  monde.search = { etape: 3, pieces: IDS.join(",") };
  return renderToStaticMarkup(createElement(Route.options.component!));
};
const place = (html: string, motif: string) => html.indexOf(motif);

describe("le dépôt en lot montre son avancement (LEC-03)", () => {
  it("cinq fichiers, trois lus, deux en cours : le titre compte ce qui se lit, chaque fichier a sa ligne, dans l'ordre", () => {
    const html = rendre([
      lue(IDS[0]!, "ORVANE"),
      lue(IDS[1]!, "TAZRANE"),
      enCours(IDS[2]!),
      lue(IDS[3]!, "ZENNARA"),
      enCours(IDS[4]!),
    ]);
    expect(html).toContain(fr["pme.capture.lire.q"].replace("{count}", "2"));
    expect(html).not.toContain(
      fr["pme.lecture.bilan"].replace("{lues}", "3").replace("{total}", "5"),
    );
    // une ligne par fichier : aucun perdu, aucun doublé
    expect(html.split("c-liste")[1]!.split('class="ligne"').length - 1).toBe(5);
    // les lus disent leur émetteur, dans l'ordre du lot ; les autres disent qu'elles lisent
    const o = place(html, "ORVANE");
    const t = place(html, "TAZRANE");
    const z = place(html, "ZENNARA");
    expect(o).toBeGreaterThan(-1);
    expect(o).toBeLessThan(t);
    expect(t).toBeLessThan(z);
    // sans type déclaré (« Je ne sais pas ») : des étapes neutres, jamais celles d'une facture
    expect(html.split(fr["pme.lecture.hf.titre"]).length - 1).toBe(2);
    expect(html).not.toContain(fr["pme.lecture.pas.fournisseur"]);
    // on peut vérifier ce qui est lu sans attendre le reste
    expect(html).toContain(fr["pme.capture.lire.verifier"].replace("{count}", "3"));
  });

  it("tout est lu : « J'ai lu 5 sur 5 », plus aucune pièce en cours", () => {
    const html = rendre(IDS.map((id, i) => lue(id, `SOCIETE${i + 1}`)));
    expect(html).toContain(fr["pme.lecture.bilan"].replace("{lues}", "5").replace("{total}", "5"));
    expect(html).not.toContain(fr["pme.lecture.pas.fournisseur"]);
    expect(html).not.toContain(fr["pme.capture.lire.q"].replace("{count}", "5"));
  });

  it("une pièce non lue passe devant quand tout est fini, avec « Retirer »", () => {
    const html = rendre([
      lue(IDS[0]!, "ORVANE"),
      {
        ...enCours(IDS[1]!),
        emetteur: "ILLISIBLE",
        lecture: { etat: "epuise", demandeLe: il, code: "lecture.illisible", reessaieLe: null },
      },
    ]);
    expect(place(html, "ILLISIBLE")).toBeLessThan(place(html, "ORVANE"));
    expect(html.split(`>${fr["pme.capture.retirer"]}<`).length - 1).toBe(1);
  });

  it("une pièce en cours dit les étapes de son type : lu par le serveur d'abord, déclaré sinon", () => {
    const html = rendre([
      { ...enCours(IDS[0]!), typeDeDocument: "facture_achat" },
      { ...enCours(IDS[1]!), typeDeDocument: "facture_achat", typeLuDocument: "pv_ago" },
      ...IDS.slice(2).map((id, i) => lue(id, `SOCIETE${i + 3}`)),
    ]);
    // la facture déclarée, non encore lue autrement : « Je trouve le fournisseur… », une fois
    expect(html.split(fr["pme.lecture.pas.fournisseur"]).length - 1).toBe(1);
    // le type lu (un procès-verbal) l'emporte sur le type déclaré
    expect(html.split(fr["pme.lecture.hf.titre"]).length - 1).toBe(1);
  });

  it("le haut de l'écran donne le rang de l'étape et un trait qui avance", () => {
    const html = rendre(IDS.map((id, i) => lue(id, `SOCIETE${i + 1}`)));
    expect(html).toContain(fr["pme.capture.rang"].replace("{n}", "3").replace("{m}", "6"));
    expect(html).toMatch(/class="avance"[^>]*><i style="width:50%"/);
  });
});
