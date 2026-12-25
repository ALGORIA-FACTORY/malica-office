// @vitest-environment jsdom
/** Sans date de clôture, une dette en devise ouverte ne se tait pas (25 décembre 2026). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/lib/erreur-lisible", () => ({
  direUnRefus: (cle: string) => cle,
  texteDeLErreur: String,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#piece">{children}</a>,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    office: {
      piecesAReevaluer: async () => [
        {
          pieceId: "p",
          cloture: null,
          devise: "EUR",
          montant: "1190.00",
          tiers: "FOURNISSEUR SA",
          reference: null,
        },
      ],
    },
  }),
}));

import { PiecesAReevaluer } from "@/components/malica/reevaluation-a-la-cloture";

it("nomme la dette ouverte et demande la date de clôture", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PiecesAReevaluer dossierId="d" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("cab.dos.cloture.sansDate")).toBeTruthy();
  expect(screen.getByText("refus.exercice.cloture_inconnue")).toBeTruthy();
  expect(screen.getByText("FOURNISSEUR SA")).toBeTruthy();
});
