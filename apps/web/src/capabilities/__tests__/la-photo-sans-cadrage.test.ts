// @vitest-environment jsdom
/**
 * Recette H-25 (4 décembre 2026) : hors ligne, « Importer des images » perdait
 * la photo quand le module de cadrage n'était pas encore chargé. Son
 * téléchargement échouait (le service worker ne garde rien en cache, ANO-033),
 * l'écran disait « Une erreur est survenue », et rien n'entrait dans la file.
 *
 * Sans le cadrage, la photo entre quand même : non cadrée, encodée en PDF.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const repli = vi.hoisted(() => ({ appels: [] as Array<{ images: Blob[]; base: string }> }));

vi.mock("../scanner", () => {
  // Ce que fait le navigateur hors ligne : le morceau ne se télécharge pas.
  throw new TypeError("Failed to fetch dynamically imported module: /assets/scanner.js");
});
vi.mock("../pdf-d-images", () => ({
  pdfSansCadrage: async (images: Blob[], base: string) => {
    repli.appels.push({ images, base });
    return {
      blob: new Blob(["%PDF-1.7"], { type: "application/pdf" }),
      name: `${base}-brute.pdf`,
      cropped: false,
    };
  },
}));

import { files } from "../files";

/** La dernière entrée fabriquée par la capacité, pour la jouer. */
let derniere: HTMLInputElement | null = null;

beforeEach(() => {
  vi.restoreAllMocks();
  repli.appels = [];
  derniere = null;
  const vrai = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((nom: string) => {
    const el = vrai(nom);
    if (nom === "input") {
      derniere = el as HTMLInputElement;
      (el as HTMLInputElement).click = () => undefined;
    }
    return el;
  }) as typeof document.createElement);
});

function choisit(entree: HTMLInputElement, fichier: File) {
  Object.defineProperty(entree, "files", { value: [fichier], configurable: true });
  entree.onchange?.(new Event("change"));
}

describe("le cadrage ne se charge pas (H-25)", () => {
  it("« Importer des images » garde la photo : non cadrée, en PDF, sans erreur", async () => {
    const image = new File([new Uint8Array([1, 2, 3])], "ticket.jpg", { type: "image/jpeg" });
    const promesse = files.choisir("images");
    choisit(derniere!, image);
    const lot = await promesse;
    expect(lot).toHaveLength(1);
    expect(lot[0]).toMatchObject({ name: "ticket-brute.pdf", source: "photo", cropped: false });
    expect(lot[0]!.blob.type).toBe("application/pdf");
    expect(repli.appels).toEqual([{ images: [image], base: "ticket" }]);
  });

  it("la photo prise à l'appareil aussi", async () => {
    const image = new File([new Uint8Array([4, 5])], "photo.jpg", { type: "image/jpeg" });
    const promesse = files.choisir("photo");
    choisit(derniere!, image);
    expect(await promesse).toHaveLength(1);
  });

  it("une image glissée sur l'écran aussi", async () => {
    const image = new File([new Uint8Array([6])], "colle.png", { type: "image/png" });
    const lot = await files.deposer([image]);
    expect(lot.map((p) => p.name)).toEqual(["colle-brute.pdf"]);
  });

  it("les pages d'une même pièce font un seul PDF, non cadré", async () => {
    const pages = [new Blob([new Uint8Array([1])]), new Blob([new Uint8Array([2])])];
    const une = await files.scanPages(pages, {}, "facture");
    expect(une).toMatchObject({ name: "facture-brute.pdf", source: "photo", cropped: false });
    expect(repli.appels).toEqual([{ images: pages, base: "facture" }]);
  });
});
