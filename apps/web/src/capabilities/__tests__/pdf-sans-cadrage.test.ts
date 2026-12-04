// @vitest-environment jsdom
/**
 * Le repli sans cadrage (H-25) : la photo entre en PDF, une page par image,
 * réduite au côté maximal des pages numérisées — jamais en image brute.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_SIDE, pdfSansCadrage } from "../pdf-d-images";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const dessins: unknown[][] = [];
const fermees: number[] = [];

beforeEach(() => {
  dessins.length = 0;
  fermees.length = 0;
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => ({
    width: blob.size === 1 ? 3600 : 800,
    height: blob.size === 1 ? 1800 : 600,
    close: () => fermees.push(blob.size),
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => ({ drawImage: (...a: unknown[]) => dessins.push(a) }) as never,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb) {
    cb(new Blob([JPEG], { type: "image/jpeg" }));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("un PDF sans cadrage", () => {
  it("une page par image, réduite au côté maximal, sans rien prétendre cadré", async () => {
    const r = await pdfSansCadrage(
      [new Blob([new Uint8Array(1)]), new Blob([new Uint8Array(2)])],
      "ticket",
    );
    expect(r.cropped).toBe(false);
    expect(r.name).toMatch(/^ticket-.+\.pdf$/);
    expect(r.blob.type).toBe("application/pdf");
    const texte = new TextDecoder("latin1").decode(await r.blob.arrayBuffer());
    expect(texte.startsWith("%PDF-")).toBe(true);
    expect(texte).toContain("/Count 2");
    // 3600 × 1800 ramené à MAX_SIDE ; 800 × 600 laissé tel quel.
    expect(texte).toContain(`/Width ${MAX_SIDE} /Height ${MAX_SIDE / 2}`);
    expect(texte).toContain("/Width 800 /Height 600");
    expect(dessins).toHaveLength(2);
    expect(fermees).toEqual([1, 2]);
  });

  it("une image illisible lève : rien d'autre ne serait honnête", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 0, height: 0 }));
    await expect(pdfSansCadrage([new Blob([new Uint8Array(3)])])).rejects.toThrow(
      "image illisible",
    );
  });
});
