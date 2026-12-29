// @vitest-environment jsdom
/** La nature d'un achat : choisie parmi trois propositions, changée, gardée pour le fournisseur. */
import type { NatureDUneLigne } from "@malica/socle/ports/repositories";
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

import { NatureDeLAchat } from "../nature-de-l-achat";

const NATURES = [
  { code: "LOYER", libelle: "Loyers", compte: "613" },
  { code: "HONORAIRES", libelle: "Honoraires", compte: "622" },
  { code: "PUBLICITE", libelle: "Publicité", compte: "623" },
  { code: "TRANSPORT", libelle: "Transport", compte: "624" },
];
const ligne = (ordinal: number, plus: Partial<NatureDUneLigne> = {}): NatureDUneLigne => ({
  ordinal,
  designation: `Article ${ordinal}`,
  famille: "NON_CLASSE",
  source: "repli",
  origine: null,
  libre: null,
  pourLeFournisseur: false,
  proposees: [
    { famille: "LOYER", raison: "fournisseur" },
    { famille: "HONORAIRES", raison: "dossier" },
  ],
  ...plus,
});
const onChoisie = vi.fn().mockResolvedValue(undefined);
const monter = (
  lignes: NatureDUneLigne[],
  pieceEntiere = false,
  natures: Array<(typeof NATURES)[number] & { bienEnCharge?: boolean }> = NATURES,
) => {
  api.naturesDeLAchat.mockResolvedValue({ lignes, natures });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NatureDeLAchat pieceId="p1" pieceEntiere={pieceEntiere} onChoisie={onChoisie} />
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  api.classer.mockResolvedValue({ id: "c1" });
});
afterEach(cleanup);

describe("la nature d'un achat", () => {
  it("inconnue : ses propositions avec leur compte, et le choix rejuge la pièce", async () => {
    monter([ligne(1)]);
    fireEvent.click(await screen.findByRole("button", { name: "Loyers 613" }));
    await waitFor(() => expect(onChoisie).toHaveBeenCalled());
    expect(api.classer).toHaveBeenCalledWith("p1", 1, "LOYER", { pourLeFournisseur: false });
    expect(screen.queryByRole("button", { name: "Transport 624" })).toBeNull();
  });

  it("toutes les natures s'ouvrent, et une seule vaut pour plusieurs lignes", async () => {
    monter([ligne(1), ligne(2), ligne(3, { source: "regle", famille: "PUBLICITE" })]);
    fireEvent.click(await screen.findByText("cab.nature.toutes"));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Transport 624" }));
    await waitFor(() => expect(api.classer).toHaveBeenCalledTimes(2));
    expect(api.classer.mock.calls.map((c) => c[1])).toEqual([1, 2]);
  });

  it("les mots de la société se lisent, le compte reste à choisir", async () => {
    monter([ligne(1, { source: "personne", origine: "societe", libre: "gardiennage" })]);
    expect(await screen.findByText(/motsDeLaSociete.*gardiennage/)).toBeTruthy();
    expect(screen.getByText("cab.nature.aPreciser")).toBeTruthy();
  });

  it("choisie : elle se garde pour le fournisseur, et se change", async () => {
    monter([ligne(1, { source: "personne", origine: "cabinet", famille: "LOYER" })]);
    fireEvent.click(await screen.findByRole("checkbox"));
    await waitFor(() =>
      expect(api.classer).toHaveBeenCalledWith("p1", 1, "LOYER", { pourLeFournisseur: true }),
    );
    fireEvent.click(await screen.findByText("cab.nature.changer"));
    fireEvent.click(await screen.findByRole("button", { name: "Publicité 623" }));
    await waitFor(() =>
      expect(api.classer).toHaveBeenLastCalledWith("p1", 1, "PUBLICITE", {
        pourLeFournisseur: false,
      }),
    );
  });

  it("des montants qui ne se répartissent pas : une nature pour toute la pièce", async () => {
    monter(
      [
        ligne(1, { source: "regle", famille: "LOYER" }),
        ligne(2, { source: "regle", famille: "PUBLICITE" }),
      ],
      true,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Honoraires 622" }));
    await waitFor(() => expect(api.classer.mock.calls[0]![1]).toBe(0));
  });

  describe("un bien", () => {
    const DU_BIEN = [
      { code: "IMMO_MOBILIER", libelle: "Mobilier", compte: "2282", bienEnCharge: false },
      { code: "MARCHANDISES", libelle: "Marchandises", compte: "607", bienEnCharge: false },
      { code: "ENTRETIEN", libelle: "Entretien", compte: "615", bienEnCharge: false },
      { code: "PETIT_EQUIPEMENT", libelle: "Petit équipement", compte: "605", bienEnCharge: true },
    ];
    const fauteuil = (auDessus: boolean) =>
      monter(
        [
          ligne(1, {
            designation: "Fauteuil de direction",
            bien: { auDessus },
            proposees: DU_BIEN.map((n) => ({ famille: n.code, raison: "bien" as const })),
          }),
        ],
        false,
        [...NATURES, ...DU_BIEN],
      );

    it("l'usage se demande, avec les quatre natures", async () => {
      fauteuil(false);
      expect(await screen.findByText("cab.nature.question")).toBeTruthy();
      for (const n of DU_BIEN)
        expect(screen.getByRole("button", { name: `${n.libelle} ${n.compte}` })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Petit équipement 605" }));
      await waitFor(() =>
        expect(api.classer).toHaveBeenCalledWith("p1", 1, "PETIT_EQUIPEMENT", {
          pourLeFournisseur: false,
        }),
      );
    });

    it("au-dessus du seuil, la charge demande son motif avant de se poser", async () => {
      fauteuil(true);
      fireEvent.click(await screen.findByRole("button", { name: "Petit équipement 605" }));
      expect(api.classer).not.toHaveBeenCalled();
      const poser = screen.getByRole("button", { name: "cab.nature.motif.valider" });
      expect((poser as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText("cab.nature.motif"), {
        target: { value: "Remplace un fauteuil cassé" },
      });
      fireEvent.click(poser);
      await waitFor(() =>
        expect(api.classer).toHaveBeenCalledWith("p1", 1, "PETIT_EQUIPEMENT", {
          pourLeFournisseur: false,
          motif: "Remplace un fauteuil cassé",
        }),
      );
    });

    const chaises = (plus: Partial<NatureDUneLigne> = {}) =>
      monter(
        [
          ligne(1, {
            designation: "Chaise visiteur",
            bien: { auDessus: false, lot: true },
            proposees: DU_BIEN.map((n) => ({ famille: n.code, raison: "bien" as const })),
            ...plus,
          }),
        ],
        false,
        DU_BIEN.map((n) => ({ ...n, bienALActif: n.code === "IMMO_MOBILIER" })),
      );

    it.each([
      ["cab.nature.lot.parBien", {}],
      ["cab.nature.lot.unique", { enLot: true }],
    ])("un lot gardé à l'actif demande ses fiches : %s", async (bouton, options) => {
      chaises();
      fireEvent.click(await screen.findByRole("button", { name: "Mobilier 2282" }));
      expect(api.classer).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: bouton }));
      await waitFor(() =>
        expect(api.classer).toHaveBeenCalledWith("p1", 1, "IMMO_MOBILIER", {
          pourLeFournisseur: false,
          ...options,
        }),
      );
    });

    it("un lot revendu ne demande aucune fiche", async () => {
      chaises();
      fireEvent.click(await screen.findByRole("button", { name: "Marchandises 607" }));
      await waitFor(() => expect(api.classer).toHaveBeenCalled());
      expect(screen.queryByText("cab.nature.lot.titre")).toBeNull();
    });

    it("le choix retenu se lit, et reste quand la nature se garde pour le fournisseur", async () => {
      chaises({ source: "personne", origine: "cabinet", famille: "IMMO_MOBILIER", enLot: true });
      expect(await screen.findByText("cab.nature.lot.unique")).toBeTruthy();
      fireEvent.click(screen.getByRole("checkbox"));
      await waitFor(() =>
        expect(api.classer).toHaveBeenCalledWith("p1", 1, "IMMO_MOBILIER", {
          pourLeFournisseur: true,
          enLot: true,
        }),
      );
    });
  });
});
