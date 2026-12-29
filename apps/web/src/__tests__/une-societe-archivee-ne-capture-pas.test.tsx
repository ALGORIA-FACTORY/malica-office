/**
 * Re-test H-16 : sur une société archivée, l'accueil offrait sept tuiles « + Ajouter » qui
 * ouvraient la capture ; l'envoi était refusé par la base (`refus.societe.archivee`) et l'écran
 * disait « 1 pièce attend le réseau. Elle partira seule » — ce qui était faux.
 *
 * - la tuile vide d'une société archivée n'ouvre plus la capture et ne promet plus « + Ajouter » ;
 * - la capture d'une société archivée ramène à l'accueil, comme le parcours d'arrivée ;
 * - un refus définitif ne se compte plus parmi ce qui attend le réseau : il se dit, traduit.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

const monde = vi.hoisted(() => ({
  archivee: false,
  elements: [] as unknown[],
  pieces: [] as unknown[],
}));

vi.mock("@tanstack/react-router", () => ({
  useRouteContext: () => ({ user: { id: "personne" } }),
  createFileRoute: () => (options: unknown) => ({ options, useSearch: () => ({}) }),
  useNavigate: () => vi.fn(),
  Navigate: ({ to }: { to: string }) => createElement("p", { "data-vers": to }),
  Link: ({ to, children }: { to: string; children: unknown }) =>
    createElement("a", { "data-to": to }, children as never),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ isPending: false, isSuccess: false, data: undefined }),
  useQueries: () => [],
  useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));
vi.mock("@/hooks/use-pieces-lues", () => ({
  clePiecesLues: (t: string) => ["pieces-lues", t],
  usePiecesLues: () => ({ data: monde.pieces, isPending: false, isSuccess: true }),
}));
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({
    dossiers: [
      { code: "achats", libelle: "Achats", teinte: "a", periode: "mois", typeParDefaut: "x" },
    ],
    types: [],
    pret: true,
    parCode: () => null,
  }),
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
    archivee: monde.archivee,
    file: { elements: monde.elements, abandonner: vi.fn() },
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
const dire = (cle: string, vars?: Record<string, unknown>) =>
  ((fr as Record<string, string>)[cle] ?? cle).replace(/\{(\w+)\}/g, (_m, k: string) =>
    String(vars?.[k] ?? ""),
  );
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      dire(
        vars && typeof vars["count"] === "number"
          ? `${cle}#${vars["count"] === 1 ? "one" : "other"}` in fr
            ? `${cle}#${vars["count"] === 1 ? "one" : "other"}`
            : cle
          : cle,
        vars,
      ),
    locale: "fr",
    dir: "ltr",
  }),
  localeRangee: () => "fr",
}));
// Le refus se dit par la phrase du dictionnaire, dans la langue de la personne.
vi.mock("@/lib/erreur-lisible", () => ({
  direUnRefus: (code: string) => (fr as Record<string, string>)[code] ?? "common.error",
  texteDeLErreur: () => "common.error",
  vientDeNous: () => false,
}));

import { RailDesDossiers } from "@/components/malica/rail-des-dossiers";
import { Route } from "@/routes/_authenticated/pme.capturer";

const element = (cle: string, etat: string, derniereErreur: string | null = null) => ({
  cle,
  tenantId: "pme",
  entityId: null,
  source: "photo",
  vis: "entite",
  contentType: "image/jpeg",
  nomFichier: `${cle}.jpg`,
  taille: 1000,
  creeLe: "2026-12-04T10:00:00.000Z",
  etat,
  pieceId: null,
  tentatives: 0,
  prochainEssaiLe: null,
  derniereErreur,
});

const capture = () => renderToStaticMarkup(createElement(Route.options.component!));
const rail = () => renderToStaticMarkup(createElement(RailDesDossiers, { pieces: [] }));

describe("une société archivée ne capture pas (H-16)", () => {
  beforeEach(() => {
    monde.archivee = false;
    monde.elements = [];
    monde.pieces = [];
  });

  it("la tuile vide d'une société archivée n'ouvre pas la capture et ne dit pas « + Ajouter »", () => {
    monde.archivee = true;
    const html = rail();
    expect(html).toContain(fr["pme.home.dossier.aucune"]);
    expect(html).not.toContain(fr["pme.home.dossier.ajouter"]);
    expect(html).not.toContain('data-to="/pme/capturer"');
  });

  it("vivante, la tuile vide ouvre toujours la capture", () => {
    const html = rail();
    expect(html).toContain(fr["pme.home.dossier.ajouter"]);
    expect(html).toContain('data-to="/pme/capturer"');
  });

  it("la capture d'une société archivée ramène à l'accueil", () => {
    monde.archivee = true;
    expect(capture()).toBe('<p data-vers="/pme"></p>');
  });

  it("un refus définitif n'attend pas le réseau : il se dit, traduit, avec « Abandonner »", () => {
    monde.elements = [element("a", "echec_definitif", "refus.societe.archivee")];
    const html = capture();
    expect(html).not.toContain(dire("pme.capture.file.attente#one", { count: 1 }));
    expect(html).toContain(
      dire("pme.file.etat.echec_definitif", { raison: fr["refus.societe.archivee"] }),
    );
    expect(html).toContain(fr["pme.file.abandonner"]);
  });

  it("seul ce qui partira se compte comme attendant le réseau", () => {
    monde.elements = [
      element("a", "echec_definitif", "refus.societe.archivee"),
      element("b", "a_envoyer"),
    ];
    const html = capture();
    expect(html).toContain(dire("pme.capture.file.attente#one", { count: 1 }));
    expect(html).not.toContain(dire("pme.capture.file.attente#other", { count: 2 }));
  });
});

/*
 * Recette H-23 : la pièce d'un envoi refusé (413, vide sur le serveur) comptait
 * dans le lot — « 1 pièce », « Suivant (1) » — pendant le refus, et menait à
 * « Lire la pièce » sur une pièce que l'abandon allait effacer.
 */
describe("un envoi refusé ne compte pas dans le lot (H-23)", () => {
  const VIDE = "0b6f1d2e-3c4a-4b5c-8d9e-0f1a2b3c4d5e";
  const pieceVide = {
    id: VIDE,
    status: "capturee",
    createdAt: "2026-12-04T10:00:00Z",
    auteurId: null,
    vis: "entite",
  };

  beforeEach(() => {
    monde.archivee = false;
    monde.elements = [];
    monde.pieces = [pieceVide];
  });

  it("sans refus, la pièce capturée se propose : « Suivant (1) »", () => {
    expect(capture()).toContain(dire("pme.capture.repondre", { count: 1 }));
  });

  it("tenue refusée par la file, elle n'est ni comptée ni proposée", () => {
    monde.elements = [
      {
        ...element("lourde", "echec_definitif", "refus.piece.trop_volumineuse?limite=40"),
        pieceId: VIDE,
        octetsDeposes: false,
      },
    ];
    const html = capture();
    expect(html).not.toContain(dire("pme.capture.repondre", { count: 1 }));
    expect(html).not.toContain(dire("pme.capture.lot.nonLues#one", { count: 1 }));
    expect(html).toContain(fr["pme.file.abandonner"]);
  });
});

/*
 * Recette H-24 : l'effacement d'un abandon en panne retirait l'élément de la
 * file ; la pièce vide revenait dans le lot, « Suivant (1) », pour de bon. Elle
 * reste écartée, et l'écran dit que l'effacement se fera seul.
 */
describe("un abandon en attente d'effacement ne revient pas dans le lot (H-24)", () => {
  const VIDE = "0b6f1d2e-3c4a-4b5c-8d9e-0f1a2b3c4d5e";

  beforeEach(() => {
    monde.archivee = false;
    monde.pieces = [
      {
        id: VIDE,
        status: "capturee",
        createdAt: "2026-12-04T10:00:00Z",
        auteurId: null,
        vis: "entite",
      },
    ];
    monde.elements = [
      {
        ...element("lourde", "echec_definitif", "refus.piece.trop_volumineuse?limite=40"),
        pieceId: VIDE,
        octetsDeposes: false,
        abandonneLe: "2026-12-04T18:00:00.000Z",
      },
    ];
  });

  it("la pièce n'est ni comptée ni proposée, et l'abandon se dit, sans alerte de refus", () => {
    const html = capture();
    expect(html).not.toContain(dire("pme.capture.repondre", { count: 1 }));
    expect(html).not.toContain(dire("pme.capture.lot.nonLues#one", { count: 1 }));
    expect(html).toContain("data-abandon-en-attente");
    expect(html).toContain(fr["pme.file.etat.abandon"]);
    expect(html).toContain(fr["pme.file.abandonner"]);
    expect(html).not.toContain("data-refusee");
    // Ce n'est pas une pièce qui « attend le réseau » pour partir.
    expect(html).not.toContain(dire("pme.capture.file.attente#one", { count: 1 }));
  });
});
