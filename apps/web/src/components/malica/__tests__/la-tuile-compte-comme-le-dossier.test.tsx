// @vitest-environment jsdom
/**
 * La tuile d'un dossier compte ce que le dossier montre (pilote, 23 décembre 2026).
 *
 * Constat : l'accueil disait « Ventes · 3 pièces », le dossier ouvert en montrait une. La tuile
 * recevait les lectures brutes, documents joints et reçus compris ; le dossier ne compte que
 * les pièces de la bibliothèque (`piecesDeLaBibliotheque`). La tuile suit désormais la même
 * règle, quel que soit l'écran qui l'appelle.
 */
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { PieceLue } from "@malica/socle/ports/repositories";

import { RailDesDossiers } from "@/components/malica/rail-des-dossiers";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, valeurs?: Record<string, unknown>) =>
      valeurs ? `${cle} ${JSON.stringify(valeurs)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));
vi.mock("@/components/malica/pme-context", () => ({ usePme: () => ({ archivee: false }) }));
const DOSSIERS = [{ code: "ventes", libelle: "Ventes", teinte: "ventes", periode: "mois" }];
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({
    dossiers: DOSSIERS,
    types: [{ code: "facture_vente", dossier: "ventes", dossierSiVente: null }],
    pret: true,
    parCode: (code: string | null) => DOSSIERS.find((d) => d.code === code) ?? null,
  }),
}));

const piece = (id: string, autre: Partial<PieceLue> = {}): PieceLue =>
  ({
    id,
    vis: "partage",
    status: "lue",
    typeDeDocument: "facture_vente",
    kind: "facture_vente",
    dateDocument: "2026-10-08",
    createdAt: "2026-10-08T10:00:00Z",
    accompagne: false,
    jointe: false,
    ...autre,
  }) as PieceLue;

describe("la tuile d'un dossier compte comme le dossier", () => {
  it("un reçu, un document joint et une pièce privée ne font pas des pièces de plus", () => {
    render(
      <RailDesDossiers
        pieces={[
          piece("facture"),
          piece("recu", { accompagne: true, dateDocument: "2026-12-02" }),
          piece("joint", { jointe: true, dateDocument: "2026-12-03" }),
          piece("privee", { vis: "personnel" }),
        ]}
      />,
    );
    expect(screen.getByText(/pme\.home\.dossier\.pieces/).textContent).toContain('"count":1');
    // L'étendue est celle des pièces comptées : octobre seul, pas « octobre – décembre ».
    expect(document.body.textContent).not.toMatch(/décembre/);
  });
});
