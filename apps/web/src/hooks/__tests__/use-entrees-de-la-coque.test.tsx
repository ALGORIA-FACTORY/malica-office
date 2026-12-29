// @vitest-environment jsdom
/**
 * Les entrées de la coque n'écoutent qu'une fois le dossier connu, et les
 * raccourcis de l'icône suivent la langue de l'écran.
 */
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const pont = vi.hoisted(() => ({
  partage: null as null | ((recu: { fichiers: File[]; illisibles: number }) => void),
  raccourci: null as null | ((r: "photo" | "pdf") => void),
  poses: [] as unknown[],
}));

vi.mock("@/capabilities/coque", async (original) => ({
  ...(await original<typeof import("@/capabilities/coque")>()),
  coque: () => ({
    langue: { lire: async () => null, poser: async () => undefined },
    entrees: {
      surPartage: (f: NonNullable<typeof pont.partage>) => {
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

import { I18nProvider } from "@/i18n";
import { AvisDeLaCoque } from "@/components/malica/avis-de-la-coque";
import { donnerLAvis } from "@/lib/avis-de-la-coque";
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
    pont.partage?.({ fichiers: [facture], illisibles: 0 });
    pont.raccourci?.("photo");
    expect(surFichiers).toHaveBeenCalledWith([facture]);
    expect(surRaccourci).toHaveBeenCalledWith("photo");

    unmount();
    expect(pont.partage).toBeNull();
    expect(pont.raccourci).toBeNull();
  });

  it("dit combien de fichiers partagés n'ont pas pu être lus, et prend les autres", async () => {
    const surFichiers = vi.fn();
    renderHook(() =>
      useEntreesDeLaCoque({
        actif: true,
        libelles: libelles("Photographier"),
        surFichiers,
        surRaccourci: vi.fn(),
      }),
    );
    render(
      <I18nProvider>
        <AvisDeLaCoque />
      </I18nProvider>,
    );

    // Seul et illisible : rien à déposer, mais la personne l'apprend.
    await act(async () => pont.partage?.({ fichiers: [], illisibles: 1 }));
    expect(surFichiers).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").textContent).toContain(
      "1 fichier partagé n’a pas pu être lu.",
    );

    const facture = new File(["%PDF-"], "facture.pdf", { type: "application/pdf" });
    await act(async () => pont.partage?.({ fichiers: [facture], illisibles: 2 }));
    expect(surFichiers).toHaveBeenCalledWith([facture]);
    expect(screen.getByRole("dialog").textContent).toContain(
      "2 fichiers partagés n’ont pas pu être lus.",
    );
    await act(async () => donnerLAvis(null));
    expect(screen.queryByRole("dialog")).toBeNull();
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
