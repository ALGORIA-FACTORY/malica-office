// @vitest-environment jsdom
/**
 * La TVA d'un dossier, mois par mois (maquette validée le 27 décembre 2026) : la comptabilité fixe
 * un mois avec le crédit repris, relit un mois déposé, et ne touche ni au mois qui vient, ni à une
 * archive.
 */
import type { DeclarationDeTva, Echeance, TvaADeclarer } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const tvaADeclarer = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ office: { tvaADeclarer, anneesAuProrata: async () => [] } }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: unknown }) => <a>{children as never}</a>,
}));
vi.mock("@/components/malica/deposer-un-document", () => ({
  DeposerUnDocument: ({ echeanceId }: { echeanceId: string }) => (
    <div role="dialog">dépôt {echeanceId}</div>
  ),
}));
vi.mock("@/components/malica/document-d-une-piece", () => ({
  DocumentDUnePiece: ({ pieceId }: { pieceId: string }) => <p>pdf {pieceId}</p>,
}));

import { TvaMoisParMois } from "@/components/malica/tva-mois-par-mois";
import { I18nProvider } from "@/i18n";
import { moisDeTva } from "@malica/socle/engines/tva/declaree";

const echeance = (period: string, reste: Partial<Echeance> = {}) =>
  ({
    id: `e-${period}`,
    tenantId: "k",
    label: "TVA",
    period,
    dueDate: "2027-01-20",
    enRetardApres: "2027-01-20",
    status: "a_venir",
    depotPieceId: null,
    estTva: true,
    tvaARevoir: null,
    ...reste,
  }) as Echeance;
const NOVEMBRE = echeance("2026-11", { status: "fait", depotPieceId: "p-11" });
const TOUTES = [echeance("2027-02"), echeance("2027-01"), echeance("2026-12"), NOVEMBRE];
const DEPOSEE = {
  periode: "2026-11",
  version: 1,
  derniere: true,
  collectee: "0.000",
  deductible: "171.000",
  creditAnterieur: "0.000",
  aPayer: "0.000",
  creditReporte: "171.000",
  deposeeLe: "2026-12-27",
  parNom: "Leïla Ben Salah",
} as DeclarationDeTva;
const CALCUL: TvaADeclarer = {
  periode: "2026-12",
  devise: "TND",
  decimales: 3,
  collectee: "874.000",
  deductible: "1026.000",
  credit: "171.000",
  tvaRetenue: null,
  pieces: ["a", "b"],
  aCocher: [{ pieceId: "c", libelle: "Facture", jour: "2026-12-04", montant: "119.000" }],
  horsDuCalcul: 0,
};

const carte = (props: Partial<Parameters<typeof TvaMoisParMois>[0]> = {}) => {
  tvaADeclarer.mockResolvedValue(CALCUL);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <TvaMoisParMois
          client={{ id: "k", nom: "Transports Ksar" }}
          echeances={TOUTES}
          declarations={[DEPOSEE]}
          periode="2026-12"
          moisCourant="2026-12"
          enArchive={false}
          onLignes={vi.fn()}
          {...props}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
};
const montants = async () =>
  [...(await screen.findByText("Collectée")).closest("dl")!.querySelectorAll("div")].map((d) =>
    [...d.children].map((x) => x.textContent!.replace(/\s/g, " ")),
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("la TVA mois par mois", () => {
  it("le mois à fixer s'ouvre avec le crédit repris ; « Fixer » ouvre le dépôt de son échéance", async () => {
    carte();
    expect(await montants()).toEqual([
      ["Collectée", "874,000"],
      ["Déductible", "1 026,000"],
      ["Crédit du mois précédent", "171,000"],
      ["Crédit à reporter", "323,000"],
    ]);
    expect(screen.getByText(/2 pièces cochées · 1 non cochée/)).toBeTruthy();
    expect(screen.getByText("Avant le 20/01")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fixer décembre" }));
    expect(screen.getByRole("dialog").textContent).toBe("dépôt e-2026-12");
  });

  it("un mois déposé montre ce qui l'a été, son PDF, et se rectifie", async () => {
    carte();
    fireEvent.click(screen.getByRole("button", { name: /novembre/i }));
    await screen.findByText("Fixée le 27/12 par Leïla Ben Salah");
    expect((await montants()).at(-1)).toEqual(["Crédit à reporter", "171,000"]);
    expect(screen.queryByText(/pièces cochées/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Voir le PDF" }));
    expect(within(screen.getByRole("dialog")).getByText("pdf p-11")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rectifier" }));
    expect(screen.getByText("dépôt e-2026-11")).toBeTruthy();
  });

  it("marqué fait sans montants connus, il ne montre pas le calcul pour ce qui a été déposé", async () => {
    carte({ declarations: [], periode: "2026-11" });
    expect(await screen.findByText("Malica ne connaît pas les montants déposés.")).toBeTruthy();
    expect(screen.queryByText("Collectée")).toBeNull();
  });

  it("le mois qui vient ne s'ouvre pas ; une archive se relit sans rien demander", () => {
    carte({ enArchive: true });
    expect(screen.getByText("janvier 2027")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(tvaADeclarer).not.toHaveBeenCalled();
  });

  it("l'année choisie, le mois qui vient, et ce qui attend encore d'une autre année", () => {
    const liste = (periode: string, courant: string, e = TOUTES) =>
      moisDeTva(e, periode, courant).map((x) => x.id);
    expect(liste("2026-12", "2026-12")).toEqual(["e-2026-11", "e-2026-12", "e-2027-01"]);
    expect(liste("2027-01", "2027-01")).toEqual(["e-2026-12", "e-2027-01", "e-2027-02"]);
    const papier = echeance("2026-11", { id: "papier" });
    expect(liste("2026-11", "2026-11", [papier, NOVEMBRE])).toEqual(["e-2026-11"]);
    expect(liste("2026-11", "2026-11", [NOVEMBRE, papier])).toEqual(["e-2026-11"]);
    expect(liste("2026-11", "2026-11", [echeance("2026-T4"), echeance("2026")])).toEqual([]);
  });
});
