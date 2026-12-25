// @vitest-environment jsdom
/**
 * Un avoir rattaché se déduit de ce qui reste dû : le solde déjà en cache se relit, sinon la feuille
 * des règlements propose encore l'ancien reste (revue de la PR 658, 25 décembre 2026).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { rattacher } = vi.hoisted(() => ({ rattacher: vi.fn().mockResolvedValue({ deja: false }) }));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/hooks/use-superposition", () => ({ useSuperposition: () => undefined }));
vi.mock("@/components/malica/pme-context", () => ({ usePme: () => ({ joindreA: vi.fn() }) }));
vi.mock("@/components/malica/apercu-de-piece", () => ({ ApercuDePiece: () => null }));
vi.mock("@/hooks/use-pieces-lues", () => ({
  usePiecesLues: () => ({
    isPending: false,
    data: [
      {
        id: "avoir",
        vis: "partage",
        emetteur: "Fournisseur fictif",
        typeDeDocument: "avoir",
        createdAt: "2026-12-01",
        dateDocument: "2026-12-01",
        total: "100.000",
      },
    ],
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    capture: { rattacher },
    referential: { typesDeDocument: () => Promise.resolve([]) },
  }),
}));

import { RattacherUnDocument } from "../rattacher-un-document";

afterEach(cleanup);

it("rattacher un document relit le reste dû", async () => {
  const qc = new QueryClient();
  const solde = ["paiements", "facture", "solde"];
  qc.setQueryData(solde, { resteMineur: 100_000 });
  render(
    <QueryClientProvider client={qc}>
      <RattacherUnDocument
        pieceId="facture"
        vis="partage"
        dejaLiees={new Set()}
        ouvert
        onFermer={() => undefined}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Fournisseur fictif/ }));
  await waitFor(() => expect(rattacher).toHaveBeenCalledWith("facture", "avoir"));
  await waitFor(() => expect(qc.getQueryState(solde)?.isInvalidated).toBe(true));
});
