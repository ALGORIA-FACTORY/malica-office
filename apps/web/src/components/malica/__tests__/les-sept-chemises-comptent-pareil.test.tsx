// @vitest-environment jsdom
/**
 * Pour chacune des sept chemises de la société, la tuile et la chemise ouverte disent le même
 * nombre (pilote, 24 décembre 2026 : « Tickets et reçus · 2 pièces » dehors, « 0 pièce » dedans).
 *
 * Les deux écrans se dessinent ici sur les MÊMES pièces, avec des reçus, des documents joints et
 * une pièce privée dans chaque chemise.
 */
import { cleanup, render } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { PieceLue } from "@malica/socle/ports/repositories";

let ouverte = "";
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: { count?: number }) =>
      cle === "pme.home.dossier.pieces" ? `${v?.count} pièces` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options, useParams: () => ({ type: ouverte }) }),
  useNavigate: () => vi.fn(),
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    archivee: false,
    tenantId: "societe",
    societeAffichee: "societe",
    dossiers: [{ id: "societe", name: "Société" }],
    forfait: { ouvertures: { sieges: false } },
  }),
}));
vi.mock("@/hooks/use-revenir", () => ({ useRevenir: () => vi.fn() }));
vi.mock("@/hooks/use-photos-de-profil", () => ({ usePhotosDeProfil: () => ({}) }));
vi.mock("@/components/malica/apercu-de-piece", () => ({ ApercuDePiece: () => null }));
vi.mock("@/components/malica/imprimer-les-pieces", () => ({ ImprimerDepuisLaPme: () => null }));

const CODES = [
  "achats",
  "ventes",
  "banque",
  "tickets_recus",
  "gouvernance",
  "fiscal_social",
  "autres",
];
const DOSSIERS = CODES.map((code) => ({
  code,
  libelle: code,
  teinte: code,
  periode: code === "gouvernance" || code === "fiscal_social" ? "annee" : "mois",
}));
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({
    lectures: [],
    dossiers: DOSSIERS,
    types: CODES.map((c) => ({ code: `type_${c}`, dossier: c, dossierSiVente: null })),
    pret: true,
    inconnu: DOSSIERS[6],
    parCode: (code: string | null) => DOSSIERS.find((d) => d.code === code) ?? null,
  }),
}));

const piece = (id: string, type: string | null, autre: Partial<PieceLue> = {}): PieceLue =>
  ({
    id,
    vis: "partage",
    status: "lue",
    typeDeDocument: type,
    kind: null,
    total: null,
    emetteur: null,
    dateDocument: "2026-10-08",
    createdAt: "2026-10-08T10:00:00Z",
    accompagne: false,
    jointe: false,
    ...autre,
  }) as PieceLue;

/** La chemise n° i tient i vraies pièces : la première n'a que des documents joints. */
const LUES: PieceLue[] = [
  ...CODES.flatMap((c, i) => [
    ...Array.from({ length: i }, (_, n) => piece(`${c}-${n}`, `type_${c}`)),
    piece(`${c}-recu`, `type_${c}`, { accompagne: true, dateDocument: "2026-12-02" }),
    piece(`${c}-joint`, `type_${c}`, { jointe: true }),
    piece(`${c}-privee`, `type_${c}`, { vis: "personnel" }),
  ]),
  // « Je ne sais pas » : rangée dans « Autres ».
  piece("sans-type", null),
];
vi.mock("@/hooks/use-pieces-lues", () => ({
  usePiecesLues: () => ({ data: LUES, isPending: false }),
  usePiecesLuesDesSocietes: () => [],
}));

import { RailDesDossiers } from "@/components/malica/rail-des-dossiers";
import { Route } from "@/routes/_authenticated/pme.dossier.$type";

const Dossier = (Route as unknown as { options: { component: ComponentType } }).options.component;
const nombre = (e: Element | null) => Number(e?.textContent?.match(/^\d+/)?.[0] ?? 0);

describe("les sept chemises de la société", () => {
  it.each(CODES)("« %s » : la tuile et la chemise ouverte disent le même nombre", (code) => {
    const i = CODES.indexOf(code);
    render(<RailDesDossiers pieces={LUES} />);
    const tuile = nombre(document.querySelector(`.poch:nth-child(${i + 1}) > b`));
    cleanup();
    ouverte = code;
    render(<Dossier />);
    const dedans = nombre(document.querySelector(".id .tx > span:last-child"));
    expect(dedans).toBe(code === "autres" ? i + 1 : i);
    expect(tuile).toBe(dedans);
  });
});
