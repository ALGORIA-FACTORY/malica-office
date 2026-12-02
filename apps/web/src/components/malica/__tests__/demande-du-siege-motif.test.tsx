// @vitest-environment jsdom
/**
 * Le refus d'une demande de siège, chez le propriétaire, dit pourquoi comme en base : un texte
 * vide, ou fait seulement d'espaces, de tabulations et de retours à la ligne, ne se confirme pas ;
 * un accord n'a besoin d'aucun motif. Le champ suit le sens du texte (arabe compris).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
  }),
}));
vi.mock("@/hooks/use-limite-du-motif", () => ({ useLimiteDuMotif: () => 1000 }));
const repondre = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ collab: { repondreSurPiece: repondre } }),
}));

import { DemandeDuSiege } from "../demande-du-siege";

afterEach(() => {
  cleanup();
  repondre.mockClear();
});

const monter = () =>
  render(
    createElement(
      QueryClientProvider,
      { client: new QueryClient({ defaultOptions: { mutations: { retry: false } } }) },
      createElement(DemandeDuSiege, {
        pieceId: "p1",
        objet: "suppression",
        auteur: "Sami",
        chezLeComptable: false,
        onTranchee: async () => undefined,
      }),
    ),
  );

const ouvrirLeRefus = () => {
  fireEvent.click(screen.getByText("cab.demande.refuser"));
  return screen.getByLabelText("circuit.demande.note") as HTMLTextAreaElement;
};
const confirmer = () =>
  screen
    .getAllByText("cab.demande.refuser")
    .find((b) => b.tagName === "BUTTON") as HTMLButtonElement;

describe("DemandeDuSiege : le refus exige un vrai texte", () => {
  it("des blancs seuls ne se confirment pas, rien ne part, même au clic", () => {
    monter();
    const champ = ouvrirLeRefus();
    expect(confirmer().disabled).toBe(true);
    for (const blanc of ["   ", "\n\t", " \r\n\t "]) {
      fireEvent.change(champ, { target: { value: blanc } });
      expect(confirmer().disabled, JSON.stringify(blanc)).toBe(true);
      fireEvent.click(confirmer());
    }
    expect(repondre).not.toHaveBeenCalled();
  });

  it("un vrai texte part nettoyé de ses blancs", async () => {
    monter();
    const champ = ouvrirLeRefus();
    fireEvent.change(champ, { target: { value: "\n Gardons-la \t" } });
    fireEvent.click(confirmer());
    await waitFor(() =>
      expect(repondre).toHaveBeenCalledWith("p1", "suppression", false, "Gardons-la"),
    );
  });

  it("un accord n'envoie aucun motif", async () => {
    monter();
    fireEvent.click(screen.getByText("cab.demande.accorder"));
    await waitFor(() => expect(repondre).toHaveBeenCalledWith("p1", "suppression", true, null));
  });

  it("le champ suit le sens du texte écrit, sans côté en dur", () => {
    monter();
    expect(ouvrirLeRefus().getAttribute("dir")).toBe("auto");
  });
});
