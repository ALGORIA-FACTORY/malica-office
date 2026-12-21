// @vitest-environment jsdom
/**
 * Les entrées de la coque n'écoutent qu'une fois le dossier connu, et les
 * raccourcis de l'icône suivent la langue de l'écran.
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const pont = vi.hoisted(() => ({
  partage: null as null | ((f: File[]) => void),
  raccourci: null as null | ((r: "photo" | "pdf") => void),
  poses: [] as unknown[],
}));

vi.mock("@/capabilities/coque", () => ({
  coque: () => ({
    entrees: {
      surPartage: (f: (x: File[]) => void) => {
        pont.partage = f;
        return () => (pont.partage = null);
      },
      surRaccourci: (f: (r: "photo" | "pdf") => void) => {
        pont.raccourci = f;
        return () => (pont.raccourci = null);
      },
      poserLesRaccourcis: async (l: unknown) => {
        pont.poses.push(l);
      },
    },
  }),
}));

import { useEntreesDeLaCoque } from "../use-entrees-de-la-coque";

const libelles = (titre: string) => ({
  photo: { titre, detail: titre },
  pdf: { titre: "PDF", detail: "PDF" },
});

afterEach(() => {
  cleanup();
  pont.poses = [];
});

describe("useEntreesDeLaCoque", () => {
  it("n'écoute rien tant que le dossier n'est pas connu, puis remet partage et raccourci", () => {
    const surFichiers = vi.fn();
    const surRaccourci = vi.fn();
    const { rerender, unmount } = renderHook(
      (p: { actif: boolean }) =>
        useEntreesDeLaCoque({
          actif: p.actif,
          libelles: libelles("Photographier"),
          surFichiers,
          surRaccourci,
        }),
      { initialProps: { actif: false } },
    );
    expect(pont.partage).toBeNull();

    rerender({ actif: true });
    const facture = new File(["%PDF-"], "facture.pdf", { type: "application/pdf" });
    pont.partage?.([facture]);
    pont.raccourci?.("photo");
    expect(surFichiers).toHaveBeenCalledWith([facture]);
    expect(surRaccourci).toHaveBeenCalledWith("photo");

    unmount();
    expect(pont.partage).toBeNull();
    expect(pont.raccourci).toBeNull();
  });

  it("repose les raccourcis quand la langue change, et seulement alors", () => {
    const { rerender } = renderHook(
      (p: { titre: string }) =>
        useEntreesDeLaCoque({
          actif: true,
          libelles: libelles(p.titre),
          surFichiers: vi.fn(),
          surRaccourci: vi.fn(),
        }),
      { initialProps: { titre: "Photographier" } },
    );
    rerender({ titre: "Photographier" });
    expect(pont.poses).toHaveLength(1);
    rerender({ titre: "صوّر" });
    expect(pont.poses).toHaveLength(2);
  });
});
