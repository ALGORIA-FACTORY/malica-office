// @vitest-environment jsdom
/**
 * La visionneuse de document — afficher la pièce, photo ou PDF, sans « Document illisible ».
 *
 * Garantit qu'une photo garde une URL locale vivante même en mode strict de React, que
 * « Réessayer » repart d'une URL neuve, que l'URL est révoquée au départ, et que pendant
 * l'ouverture d'un PDF l'aperçu de la pièce reste visible et le canevas encore vide caché
 * (il s'affichait en grand bloc noir sur téléphone).
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));
vi.mock("@/lib/journal-atelier", () => ({ noterAuJournal: vi.fn() }));

import { DocumentView } from "../document-view";
import { documentOuvert, simulerLeCanevas } from "./pdf-d-essai";

/** Les premiers octets d'un JPEG : ce n'est pas un PDF, c'est une image. */
const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]).buffer;

/**
 * Audit du 25 octobre 2026 : une photo JPEG s'ouvrait sur « Document
 * illisible ». L'URL locale était créée par un mémo et révoquée par un effet ;
 * le mode strict (démonter, remonter) révoquait celle que l'image affichait.
 */
describe("la visionneuse d'une photo", () => {
  let vivantes: Set<string>;
  let n: number;

  beforeEach(() => {
    vivantes = new Set();
    n = 0;
    URL.createObjectURL = vi.fn(() => {
      const url = `blob:essai/${++n}`;
      vivantes.add(url);
      return url;
    });
    URL.revokeObjectURL = vi.fn((url: string) => {
      vivantes.delete(url);
    });
  });
  afterEach(cleanup);

  it("affiche une URL vivante, même en mode strict", async () => {
    render(
      <StrictMode>
        <DocumentView contenu={jpeg()} highlight={null} label="pièce" />
      </StrictMode>,
    );
    const img = await screen.findByAltText("pièce");
    const src = img.getAttribute("src")!;
    expect(vivantes.has(src)).toBe(true);
  });

  it("« Réessayer » repart d'une URL neuve, pas de celle qui a échoué", async () => {
    render(<DocumentView contenu={jpeg()} highlight={null} label="pièce" />);
    const premiere = (await screen.findByAltText("pièce")).getAttribute("src")!;
    act(() => {
      fireEvent.error(screen.getByAltText("pièce"));
    });
    fireEvent.click(await screen.findByText("doc.retry"));
    await waitFor(() => {
      const src = screen.getByAltText("pièce").getAttribute("src")!;
      expect(src).not.toBe(premiere);
      expect(vivantes.has(src)).toBe(true);
    });
    expect(vivantes.has(premiere)).toBe(false);
  });

  it("les commandes réduites à un signe portent un nom", () => {
    render(<DocumentView contenu={jpeg()} highlight={null} label="pièce" />);
    for (const [cle, signe] of [
      ["doc.zoom.out", "−"],
      ["doc.zoom.in", "+"],
      ["doc.rotate", "↻"],
    ] as const) {
      const bouton = screen.getByText(signe).closest("button")!;
      expect(bouton.getAttribute("aria-label")).toBe(cle);
    }
  });

  it("révoque son URL en partant", async () => {
    const { unmount } = render(<DocumentView contenu={jpeg()} highlight={null} label="pièce" />);
    await screen.findByAltText("pièce");
    unmount();
    expect(vivantes.size).toBe(0);
  });
});

/** Le lecteur de PDF : par défaut, un document qui ne finit jamais de s'ouvrir (l'attente, figée). */
const lecteur = vi.hoisted(() => ({
  jamaisOuvert: () => ({ promise: new Promise(() => {}), destroy: async () => {} }),
  ouvrir: (): unknown => null,
}));
lecteur.ouvrir = lecteur.jamaisOuvert;
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  PDFWorker: { create: () => ({}) },
  getDocument: () => lecteur.ouvrir(),
}));
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker", () => ({
  default: class extends EventTarget {},
}));

/** Les premiers octets d'un PDF. */
const pdf = () => new TextEncoder().encode("%PDF-1.7\n").buffer;

/**
 * Relevé sur staging le 29 octobre 2026, au téléphone : pendant « Ouverture du
 * document… », le canevas encore vide s'affichait en grand bloc noir.
 */
describe("la visionneuse pendant l'ouverture", () => {
  afterEach(cleanup);

  it("montre l'aperçu de la pièce, et cache le canevas encore vide", async () => {
    const { container } = render(
      <DocumentView
        contenu={pdf()}
        highlight={null}
        label="pièce"
        attente={<span data-testid="apercu" />}
      />,
    );
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("pme.doc.loading"));
    expect(screen.getByTestId("apercu")).toBeTruthy();
    expect(container.querySelector("canvas")?.classList.contains("hidden")).toBe(true);
  });
});

/** Le document est bon, mais le lecteur intégré renonce (son worker n'a pas démarré). */
describe("la visionneuse quand le lecteur renonce", () => {
  beforeEach(() => {
    simulerLeCanevas();
    URL.createObjectURL = vi.fn(() => "blob:essai");
    URL.revokeObjectURL = vi.fn();
    lecteur.ouvrir = () => ({
      promise: Promise.reject(new Error("worker")),
      destroy: async () => {},
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    lecteur.ouvrir = lecteur.jamaisOuvert;
  });

  it("propose d'ouvrir la pièce ou de réessayer, sans contenu incorporé, et réessayer l'affiche", async () => {
    const { container } = render(<DocumentView contenu={pdf()} highlight={null} label="pièce" />);
    expect(await screen.findByText("pme.doc.native")).toBeTruthy();
    // La politique de sécurité du site bloque tout contenu incorporé : il serait vide.
    expect(container.querySelector("object, embed, iframe")).toBeNull();

    lecteur.ouvrir = () => documentOuvert(2);
    fireEvent.click(screen.getByRole("button", { name: "doc.retry" }));
    expect(await screen.findByText("1 / 2")).toBeTruthy();
    expect(screen.queryByText("pme.doc.native")).toBeNull();
  });
});

/** Un document de deux pages ouvert, et le montant cité sur la première. */
describe("la visionneuse d'un document ouvert", () => {
  const CITATION = {
    field: "totals.ttc",
    page: 1,
    bbox: { x0: 0.5, y0: 0.4, x1: 0.7, y1: 0.43 },
    zone: "totaux",
  };
  beforeEach(() => {
    simulerLeCanevas();
    URL.createObjectURL = vi.fn(() => "blob:essai");
    URL.revokeObjectURL = vi.fn();
    lecteur.ouvrir = () => documentOuvert(2);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    lecteur.ouvrir = lecteur.jamaisOuvert;
  });

  const ouvrir = async (highlight: typeof CITATION | null = CITATION) => {
    const { container } = render(
      <DocumentView contenu={pdf()} highlight={highlight} label="pièce" suivre={false} />,
    );
    await screen.findByText("1 / 2");
    return {
      cadre: screen.getByLabelText("pièce"),
      marque: () => container.querySelector("span.border-signal-warn"),
      loupe: () => container.querySelector("[data-loupe]"),
      echelle: () => container.querySelector(".num")!.textContent,
    };
  };

  it("ne cerne le montant et ne l'agrandit que sur la page où il a été lu", async () => {
    const { marque, loupe } = await ouvrir();
    await waitFor(() => expect(marque()).not.toBeNull());
    expect(loupe()).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "doc.page.next" }));
    await screen.findByText("2 / 2");
    expect(marque()).toBeNull();
    expect(loupe()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "doc.page.prev" }));
    await screen.findByText("1 / 2");
    expect(marque()).not.toBeNull();
    expect(loupe()).not.toBeNull();
  });

  // `fireEvent` rend `false` quand l'écran a retenu la touche pour lui.
  it("répond à ses propres touches", async () => {
    const { cadre } = await ouvrir(null);
    for (const key of ["r", "R", "+", "-", "Home"])
      expect(fireEvent.keyDown(cadre, { key }), key).toBe(false);
    expect(fireEvent.keyDown(cadre, { key: "PageDown" })).toBe(false);
    expect(await screen.findByText("2 / 2")).toBeTruthy();
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
    ["Alt", { altKey: true }],
  ])("laisse au navigateur ses raccourcis avec %s", async (_nom, touche) => {
    const { cadre, echelle } = await ouvrir(null);
    const avant = echelle();
    const retenues = ["r", "R", "+", "=", "-", "ArrowLeft", "ArrowRight", "Home", "End"].filter(
      (key) => !fireEvent.keyDown(cadre, { key, ...touche }),
    );
    expect(retenues).toEqual([]);
    expect(echelle()).toBe(avant);
    expect(screen.getByText("1 / 2")).toBeTruthy();
  });
});
