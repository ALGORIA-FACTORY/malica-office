// @vitest-environment jsdom
/**
 * LEC-15, côté cabinet : la demande de suppression qui attend se lit AVEC son
 * motif, là où le comptable l'accorde ou la refuse — pas besoin d'ouvrir la
 * pièce pour savoir pourquoi le client la retire.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QueueItem } from "@malica/socle/ports/repositories";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children, className }: { children: unknown; className?: string }) =>
    createElement("a", { className }, children as never),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    capture: { miniature: async () => null },
    collab: { limiteDuMotif: async () => 1000, repondreSurPiece: async () => undefined },
  }),
}));

import { FileEnPiles } from "@/components/malica/file-en-piles";

const ligne = (pieceId: string, extra: Partial<QueueItem> = {}): QueueItem =>
  ({
    pieceId,
    tenantId: "t1",
    clientName: "CLIENT",
    status: "lue",
    statut: "recue",
    suivi: null,
    createdAt: "2026-10-27T08:00:00Z",
    envoyeeLe: "2026-10-27T08:00:00Z",
    libelle: null,
    dateEcriture: null,
    montant: null,
    collaborateur: null,
    demandeEnAttente: null,
    doublonDe: null,
    tiers: null,
    ...extra,
  }) as unknown as QueueItem;

function rendre(rows: QueueItem[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(FileEnPiles, { rows, cabinetId: "cab" }),
    ),
  );
}

describe("la file en piles montre le motif de la demande", () => {
  afterEach(cleanup);

  it("une suppression demandée se lit avec son motif, en texte et dans son sens", () => {
    rendre([
      ligne("p1", { demandeEnAttente: "suppression", demandeMotif: "<i>Doublon</i> de la 12" }),
    ]);
    expect(screen.getByText("cab.demande.motifDuClient")).toBeTruthy();
    const motif = screen.getByText("<i>Doublon</i> de la 12");
    expect(motif.getAttribute("dir")).toBe("auto");
  });

  it("une demande sans motif (un rappel) n'en affiche pas", () => {
    rendre([ligne("p2", { demandeEnAttente: "rappel", demandeMotif: null })]);
    expect(screen.queryByText("cab.demande.motifDuClient")).toBeNull();
  });

  it("aucune demande, aucun motif", () => {
    rendre([ligne("p3", { demandeMotif: "Restes d'une demande tranchée" })]);
    expect(screen.queryByText("cab.demande.motifDuClient")).toBeNull();
  });
});
