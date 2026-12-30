// @vitest-environment jsdom
/**
 * L'onglet « Original » d'une pièce de la bibliothèque : la page du document, qu'il soit une
 * photo ou une facture sortie d'un logiciel ; sinon le moyen de l'ouvrir. Jamais une image
 * prise dans la page à la place de la page, jamais une feuille grise sans un mot.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const capture = vi.hoisted(() => ({ apercu: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ capture }) }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
// Le pied de la pièce et le relevé ont leurs propres épreuves.
vi.mock("@/components/malica/imprimer-les-pieces", () => ({ ImprimerLesPieces: () => null }));
vi.mock("@/components/malica/imprimer-pour-classer", () => ({ ImprimerPourClasser: () => null }));
vi.mock("@/components/malica/resume-du-releve", () => ({
  ResumeDuReleve: () => null,
  useReleveDeLaPiece: () => null,
}));
vi.mock("@/hooks/use-nom-de-la-piece", () => ({ useNomDeLaDeclaration: () => () => null }));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", async () => {
  const { documentOuvert } = await import("./pdf-d-essai");
  return { PDFWorker: { create: () => ({}) }, getDocument: () => documentOuvert(1) };
});
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker", () => ({
  default: class extends EventTarget {},
}));

import { buildImagesPdf } from "@/capabilities/scanner";
import { PieceOuverte } from "@/components/malica/bibliotheque/piece-ouverte";
import { relireApresLEchec } from "@/__tests__/lecture-en-echec-d-essai";
import { I18nProvider } from "@/i18n";
import type { ClientSummary, DocumentComptable } from "@malica/socle/ports/repositories";

import { factureEnPdf, LOGO, simulerLeCanevas, suivreLesUrls } from "./pdf-d-essai";

let contenus: Map<string, Blob>;
beforeEach(() => {
  contenus = suivreLesUrls();
  simulerLeCanevas();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  capture.apercu.mockReset();
});

const enPdf = (octets: ArrayBuffer) => new Blob([octets], { type: "application/pdf" });
const ouvrir = () => {
  render(
    createElement(
      QueryClientProvider,
      { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
      createElement(
        I18nProvider,
        null,
        createElement(PieceOuverte, {
          piece: { id: "p", tenantId: "client", type: "facture_achat" } as DocumentComptable,
          client: { name: "Client", currency: "TND" } as ClientSummary,
          cabinetId: "cabinet",
          nomType: "Facture d'achat",
          aSaisirDepuis: null,
          onFermer: vi.fn(),
        }),
      ),
    ),
  );
  return document.querySelector<HTMLElement>(".cb-piece-original")!;
};
/** L'image affichée dans l'onglet, relue par son adresse. */
const imageAffichee = (onglet: HTMLElement) =>
  contenus.get(onglet.querySelector("img")?.getAttribute("src") ?? "");
/** La page se voit, ou l'onglet donne le moyen d'ouvrir le document. */
const montreOuOuvre = (onglet: HTMLElement) =>
  onglet.querySelector("img, canvas:not(.hidden), object, iframe") !== null ||
  [...onglet.querySelectorAll("a, button")].some((e) => /ouvrir/i.test(e.textContent ?? ""));

describe("l'original d'une pièce de la bibliothèque", () => {
  it("un scan montre sa page", async () => {
    const page = Uint8Array.from({ length: 1500 }, (_, i) => i % 251);
    const scan = buildImagesPdf([{ jpeg: page, widthPx: 800, heightPx: 1100 }], "scan");
    capture.apercu.mockResolvedValue(enPdf(await scan.arrayBuffer()));
    const onglet = ouvrir();
    await waitFor(() => expect(imageAffichee(onglet)?.size).toBe(1500));
  });

  it("une facture de texte montre sa page, ou s'ouvre : jamais une feuille grise sans un mot", async () => {
    capture.apercu.mockResolvedValue(enPdf(factureEnPdf()));
    const onglet = ouvrir();
    await waitFor(() => expect(montreOuOuvre(onglet)).toBe(true));
  });

  it("une facture à logo ne montre pas son logo à la place de la page", async () => {
    capture.apercu.mockResolvedValue(enPdf(factureEnPdf(LOGO)));
    const onglet = ouvrir();
    await waitFor(() => expect(montreOuOuvre(onglet)).toBe(true));
    expect(imageAffichee(onglet)?.size).not.toBe(LOGO.length);
  });

  it("un original qui ne se lit pas le dit et se relit", async () => {
    capture.apercu.mockRejectedValue(new Error("panne"));
    ouvrir();
    await relireApresLEchec(capture.apercu);
    expect(screen.queryByRole("img")).toBeNull();
  });
});
