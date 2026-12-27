// @vitest-environment jsdom
/** « À classer » : une charge à la fois, des propositions, une nature en mots, et l'annulation. */
import type { NaturesDeLAchat, PieceArticle } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ naturesDeLAchat: vi.fn(), classer: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ charges: api }) }));

import { avecLesNaturesLibres } from "@malica/socle/engines/charges/natures-libres";
import { ChargesAClasser } from "../charges-a-classer";

const charge = (plus: Partial<PieceArticle> = {}) =>
  ({
    pieceId: "p1",
    ordinal: 1,
    designation: "Frais de domiciliation",
    quantity: null,
    unitPriceHt: null,
    unitPriceTtc: null,
    totalHt: "150.000",
    familleCode: "NON_CLASSE",
    familleSource: "fallback",
    natureLibre: null,
    period: "2026-12",
    documentDate: "2026-12-10",
    citationField: null,
    citationQuantity: null,
    citationUnitPriceHt: null,
    citationUnitPriceTtc: null,
    citationTotalHt: "lines[0]",
    source: "lecture",
    ...plus,
  }) as PieceArticle;
const natures = (plus: Partial<NaturesDeLAchat["lignes"][number]> = {}): NaturesDeLAchat => ({
  fournisseur: "Domicilia Exemple",
  lignes: [
    {
      ordinal: 1,
      designation: "Frais de domiciliation",
      famille: "NON_CLASSE",
      source: "repli",
      origine: null,
      libre: null,
      pourLeFournisseur: false,
      proposees: [{ famille: "LOYER", raison: "mots" }],
      ...plus,
    },
  ],
  natures: [
    { code: "LOYER", libelle: "Loyers", compte: "613" },
    { code: "TELECOM", libelle: "Télécoms", compte: "626" },
  ],
});
const monter = (charges: PieceArticle[], cabinetConfirme = false) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChargesAClasser
        tenantId="t1"
        charges={charges}
        familleDeRepli="NON_CLASSE"
        cabinetConfirme={cabinetConfirme}
      />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  api.classer.mockResolvedValue({ id: "c1" });
  api.naturesDeLAchat.mockResolvedValue(natures());
});
afterEach(cleanup);

describe("les charges à classer", () => {
  it("rien à classer : rien ne s'affiche", () => {
    expect(monter([]).container.textContent).toBe("");
  });

  it("une proposition se choisit sans montrer de compte, et se défait", async () => {
    monter([charge()], true);
    expect(await screen.findByText(/Domicilia Exemple · 10\/12\/2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Loyers" }));
    await waitFor(() => expect(api.classer).toHaveBeenCalledWith("p1", 1, "LOYER", {}));
    expect(await screen.findByText(/cabinetConfirme/)).toBeTruthy();
    expect(screen.queryByText(/613/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "pme.charges.annulerChoix" }));
    await waitFor(() => expect(api.classer).toHaveBeenLastCalledWith("p1", 1, "NON_CLASSE"));
  });

  it("une nature s'écrit quand le pack ne la porte pas, sans doubler celles qu'il porte", async () => {
    monter([charge()]);
    fireEvent.click(await screen.findByRole("button", { name: "pme.charges.autreNature" }));
    const champ = screen.getByRole("searchbox");
    fireEvent.change(champ, { target: { value: "telecoms" } });
    expect(screen.getByRole("button", { name: /Télécoms/ })).toBeTruthy();
    expect(screen.queryByText(/garderMesMots/)).toBeNull();
    fireEvent.change(champ, { target: { value: "Gardiennage" } });
    fireEvent.click(screen.getByRole("button", { name: /garderMesMots.*Gardiennage/ }));
    await waitFor(() =>
      expect(api.classer).toHaveBeenCalledWith("p1", 1, null, { libre: "Gardiennage" }),
    );
  });

  it("le même fournisseur : la dernière nature devant, en un geste", async () => {
    api.naturesDeLAchat.mockResolvedValue(
      natures({ source: "habitude", famille: "LOYER", proposees: [] }),
    );
    monter([charge()]);
    fireEvent.click(await screen.findByRole("button", { name: /pme\.charges\.habitude.*Loyers/ }));
    await waitFor(() => expect(api.classer).toHaveBeenCalledWith("p1", 1, "LOYER", {}));
  });

  it("une nature en mots se lit sous ses mots, plus sous « Non classée »", () => {
    const familles = [{ code: "NON_CLASSE", label: "Non classée", isFallback: true, ordinal: 99 }];
    const r = avecLesNaturesLibres(
      [
        charge({ natureLibre: "Gardiennage" }),
        charge({ ordinal: 2, natureLibre: "gardiennage" }),
        charge({ ordinal: 3 }),
      ],
      familles,
    );
    expect(r.articles.map((a) => a.familleCode)).toEqual([
      "libre:gardiennage",
      "libre:gardiennage",
      "NON_CLASSE",
    ]);
    expect(r.familles.map((f) => f.label)).toEqual(["Non classée", "Gardiennage"]);
  });
});
