// @vitest-environment jsdom
/** La nature d'une vente : demandée quand rien ne la reconnaît, choisie, gardée pour l'article. */
import type { NatureDUnArticleVendu } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ naturesDeLaVente: vi.fn(), choisirLaNatureDeVente: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ office: api }) }));

import { NatureDeLaVente } from "../nature-de-la-vente";

const NATURES = [
  { code: "marchandises", libelle: "Marchandises", compte: "707", laPlusUtilisee: true },
  { code: "travaux", libelle: "Travaux", compte: "704", laPlusUtilisee: false },
];
const article = (
  designation: string | null,
  plus: Partial<NatureDUnArticleVendu> = {},
): NatureDUnArticleVendu => ({
  designation,
  nature: null,
  source: null,
  pourLArticle: false,
  ...plus,
});
const onChoisie = vi.fn().mockResolvedValue(undefined);
const monter = (lignes: NatureDUnArticleVendu[], aPreciser: boolean) => {
  api.naturesDeLaVente.mockResolvedValue({ lignes, natures: NATURES });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NatureDeLaVente pieceId="p1" aPreciser={aPreciser} onChoisie={onChoisie} />
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  api.choisirLaNatureDeVente.mockResolvedValue({ id: "c1" });
});
afterEach(cleanup);

describe("la nature d'une vente", () => {
  it("inconnue : la plus utilisée est dite, rien n'est choisi d'avance, le choix rejuge", async () => {
    monter([article("Kit 12")], true);
    const boutons = await screen.findAllByRole("button");
    expect(boutons.map((b) => b.textContent)).toEqual([
      "Marchandisescab.nature_vente.plusUtilisee 707",
      "Travaux 704",
    ]);
    expect(api.choisirLaNatureDeVente).not.toHaveBeenCalled();
    fireEvent.click(boutons[1]!);
    await waitFor(() => expect(onChoisie).toHaveBeenCalled());
    expect(api.choisirLaNatureDeVente).toHaveBeenCalledWith("p1", "Kit 12", "travaux", true);
  });

  it("deux articles inconnus : l'un après l'autre, ou la même nature pour les deux", async () => {
    monter(
      [
        article("Kit 12"),
        article("Kit 13"),
        article("Installation", { nature: "travaux", source: "regle" }),
      ],
      true,
    );
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Marchandises/ }));
    await waitFor(() => expect(api.choisirLaNatureDeVente).toHaveBeenCalledTimes(2));
    expect(api.choisirLaNatureDeVente.mock.calls.map((c) => c[1])).toEqual(["Kit 12", "Kit 13"]);
  });

  it("des montants qui ne se répartissent pas : une nature pour toute la pièce", async () => {
    monter([article("Installation", { nature: "travaux", source: "regle" })], true);
    expect(await screen.findByText("cab.nature.piece")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Marchandises/ }));
    await waitFor(() => expect(api.choisirLaNatureDeVente).toHaveBeenCalled());
    expect(api.choisirLaNatureDeVente).toHaveBeenCalledWith("p1", null, "marchandises", false);
  });

  it("retenue : elle se change, et cesse de se proposer quand on la décoche", async () => {
    monter(
      [article("Kit 12", { nature: "marchandises", source: "personne", pourLArticle: true })],
      false,
    );
    expect(await screen.findByText("cab.nature.choisie")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(api.choisirLaNatureDeVente).toHaveBeenCalled());
    expect(api.choisirLaNatureDeVente).toHaveBeenCalledWith("p1", "Kit 12", "marchandises", false);
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "cab.nature.changer" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "cab.nature.changer" }));
    expect(screen.getByRole("button", { name: /Travaux/ })).toBeTruthy();
  });

  it("une vente reconnue par le référentiel n'affiche aucune carte", async () => {
    const { container } = monter(
      [article("Installation", { nature: "travaux", source: "regle" })],
      false,
    );
    await waitFor(() => expect(api.naturesDeLaVente).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });
});
