// @vitest-environment jsdom
/**
 * « Vérifier la lecture » d'un procès-verbal et d'un relevé (OCR-26, OCR-27, OCR-38).
 *
 * L'écran disait « Pièce non lue » et « je n'ai pas lu » pour un type qu'il n'avait pourtant pas
 * manqué de lire ; il ne montrait ni les soldes ni les lignes d'un relevé, ni les résolutions d'un
 * PV. Ici, l'en-tête et le détail ensemble, avec les textes français du dictionnaire.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

const { vueDeLaLecture } = vi.hoisted(() => ({ vueDeLaLecture: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (k: string, p?: Record<string, string | number>) =>
      ((fr as Record<string, string>)[k] ?? k).replace(/\{(\w+)\}/g, (_, c) =>
        String(p?.[c] ?? ""),
      ),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ capture: { vueDeLaLecture } }),
}));

import { DetailDeLaPiece } from "../detail-de-la-piece";

afterEach(cleanup);

const monter = (piece: Parameters<typeof DetailDeLaPiece>[0]["piece"], libelle: string | null) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DetailDeLaPiece
        pieceId="p1"
        piece={piece}
        devise="TND"
        jour={(d) => d}
        libelleDuType={libelle}
        onCorriger={() => {}}
      />
    </QueryClientProvider>,
  );

describe("le détail d'une pièce lue", () => {
  it("un procès-verbal : le bon type, ses résolutions et ses voix, ni HT ni TVA ni total", async () => {
    vueDeLaLecture.mockResolvedValue({
      grille: "pv_ago",
      groupes: [],
      colonnes: ["numero", "objet", "pour"],
      rangees: [
        {
          rang: 1,
          statut: "prouve",
          valeurs: [
            { role: "numero", type: "nombre", valeur: "1", sens: null, statut: "conforme" },
            { role: "objet", type: "liste", valeur: "quitus", sens: null, statut: "conforme" },
            { role: "pour", type: "nombre", valeur: "2000", sens: null, statut: "prouve" },
          ],
        },
      ],
      fermeture: { statut: "prouvee", rang: null, motif: null },
    });
    monter(
      {
        emetteur: "ZELVARIA SARL",
        dateDocument: "2026-06-23",
        kind: null,
        total: null,
        devise: null,
        retenue: null,
        typeLu: "pv_ago",
        typeSansTotal: true,
      },
      "PV d'AGO",
    );
    await screen.findByRole("table");
    const lu = document.querySelector(".lu")!;
    expect(lu.textContent).toContain("PV d'AGO");
    expect(lu.textContent).not.toContain(fr["pme.capture.lu.nonLu"]);
    expect(lu.textContent).not.toContain(fr["pme.extract.base"]);
    expect(lu.textContent).not.toContain(fr["pme.capture.lu.total"]);
    expect(screen.getByText("quitus")).toBeTruthy();
    expect(screen.getByText(fr["pme.vue.note.pv_ago"])).toBeTruthy();
  });

  it("une facture n'ajoute aucun détail et n'interroge rien", async () => {
    vueDeLaLecture.mockClear();
    monter(
      {
        emetteur: "FOURNISSEUR D'ESSAI",
        dateDocument: "2026-02-14",
        kind: "facture_achat",
        total: "2875.055",
        devise: "TND",
        retenue: null,
      },
      null,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(vueDeLaLecture).not.toHaveBeenCalled();
    expect(document.querySelector(".vue-lue")).toBeNull();
    expect(document.querySelector(".lu")!.textContent).toContain(fr["pme.capture.type.achat"]);
  });
});
