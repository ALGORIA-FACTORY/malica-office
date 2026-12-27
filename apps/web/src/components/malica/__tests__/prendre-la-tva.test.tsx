// @vitest-environment jsdom
/**
 * La case « Prendre dans la déclaration » : vide au départ, elle retient le mois de l'échéance ; un
 * achat n'entre pas dans un mois déposé ; une vente en retard avertit ; figée, elle ne change plus.
 */
import type { TvaDeLaPiece } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ tva: null as unknown, mutate: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: etat.tva }),
  useMutation: () => ({ isPending: false, isError: false, mutate: etat.mutate }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: vi.fn() }));

import { PrendreLaTva } from "@/components/malica/prendre-la-tva";
import { I18nProvider } from "@/i18n";

const tva = (reste: Partial<TvaDeLaPiece> = {}): TvaDeLaPiece => ({
  pris: null,
  prisLe: null,
  parNom: null,
  figee: null,
  vente: false,
  moisDeLaPiece: "2026-10",
  mois: [
    { mois: "2026-10", echeance: "2026-11-20", declaree: false },
    { mois: "2026-11", echeance: "2026-12-21", declaree: false },
  ],
  defaut: "2026-10",
  ...reste,
});
const OCTOBRE_DEPOSE = [
  { mois: "2026-10", echeance: "2026-11-20", declaree: true },
  { mois: "2026-11", echeance: "2026-12-21", declaree: false },
];

const montrer = (t: TvaDeLaPiece | null, inscrite = false) => {
  etat.tva = t;
  const { container } = render(
    createElement(I18nProvider, null, createElement(PrendreLaTva, { pieceId: "p", inscrite })),
  );
  return {
    container,
    coche: screen.queryByRole("checkbox") as HTMLInputElement | null,
    mois: screen.queryAllByRole("button") as HTMLButtonElement[],
    note: screen.queryByRole("status")?.textContent ?? null,
  };
};

describe("prendre dans la déclaration", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("vide au départ, rien de choisi ; cochée, le mois de l'échéance", () => {
    const { coche, mois, note } = montrer(tva());
    expect(coche!.checked).toBe(false);
    expect(mois.map((m) => [m.textContent, m.disabled, m.getAttribute("aria-pressed")])).toEqual([
      ["octobre 20/11", true, "false"],
      ["novembre 21/12", true, "false"],
    ]);
    expect(note).toBe("Non cochée : la TVA n'entre dans aucune déclaration.");
    fireEvent.click(coche!);
    expect(etat.mutate).toHaveBeenCalledWith("2026-10");
  });

  it("validée sans être cochée, elle reste à cocher", () => {
    expect(montrer(tva(), true).note).toBe("TVA non prise. La pièce reste à cocher.");
  });

  it("cochée : le nom, un autre mois, et le retrait", () => {
    const { coche, mois, note } = montrer(tva({ pris: "2026-10", parNom: "Leïla Ben Salah" }));
    expect(note).toBe("Cochée par Leïla Ben Salah");
    fireEvent.click(mois[1]!);
    expect(etat.mutate).toHaveBeenLastCalledWith("2026-11");
    fireEvent.click(coche!);
    expect(etat.mutate).toHaveBeenLastCalledWith(null);
  });

  it("un achat n'entre pas dans un mois déposé ; une vente due ce mois-là, si, et avertit", () => {
    const achat = montrer(tva({ mois: OCTOBRE_DEPOSE, pris: "2026-11" }));
    expect(achat.mois.map((m) => m.disabled)).toEqual([true, false]);
    cleanup();
    const ailleurs = montrer(tva({ mois: OCTOBRE_DEPOSE, vente: true, pris: "2026-11" }));
    expect(ailleurs.mois.map((m) => m.disabled)).toEqual([false, false]);
    expect(ailleurs.note).toBe("TVA due en octobre. Votre choix est noté à votre nom.");
    cleanup();
    expect(montrer(tva({ mois: OCTOBRE_DEPOSE, vente: true, pris: "2026-10" })).note).toBe(
      "Octobre est déjà déposé : une rectificative sera à préparer.",
    );
  });

  it("déposée, elle ne change plus ; sans déclaration de TVA, rien ne s'affiche", () => {
    const { coche, mois, note } = montrer(tva({ pris: "2026-10", figee: "2026-10" }));
    expect([coche!.disabled, ...mois.map((m) => m.disabled)]).toEqual([true, true, true]);
    expect(note).toBe("Dans la déclaration déposée. Son mois ne change plus.");
    cleanup();
    expect(montrer(null).container.textContent).toBe("");
  });
});
