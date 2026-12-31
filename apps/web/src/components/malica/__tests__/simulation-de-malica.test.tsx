// @vitest-environment jsdom
/**
 * La simulation à l'écran : la personne écrit une valeur, le serveur refait le calcul, et ce que
 * l'export emporte est ce que l'écran montre.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BlocDeSimulation } from "@malica/socle/ports/assistant";

const api = vi.hoisted(() => ({ simuler: vi.fn(), exporterUnBloc: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ malica: api }),
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({ enregistrerUnFichier: vi.fn() }));

import { I18nProvider } from "@/i18n";
import { chargerLesEspaces } from "@/i18n/dictionnaires";

import { BlocsDeReponse } from "../blocs-de-reponse";

const bloc = (retenu: string): BlocDeSimulation => ({
  type: "simulation",
  titre: "Honoraires",
  periode: null,
  perimetre: null,
  source: "Calcul de Malica",
  unite: "TND",
  decimales: 3,
  variables: [{ id: "prix", libelle: "Honoraires hors taxe", unite: "TND", valeur: "7.5" }],
  cas: [
    {
      libelle: "Avec retenue",
      parts: [
        { libelle: "Au consultant", formule: "prix", valeur: "8,000", part: 0.8 },
        { libelle: "Impôt retenu", formule: "prix", valeur: retenu, part: 0.2 },
      ],
      total: { libelle: "Coût réel", formule: "prix", valeur: "10,000" },
    },
    {
      libelle: "Sans retenue",
      parts: [{ libelle: "Au consultant", formule: "prix", valeur: "9,999", part: 1 }],
      total: null,
    },
  ],
  feuille: { entete: ["a"], lignes: [[{ montant: retenu.replace(",", ".") }]] },
});

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.simuler.mockReset();
  api.exporterUnBloc.mockReset().mockResolvedValue(new Blob(["x"]));
  window.localStorage.setItem("malica.locale", "fr");
  await chargerLesEspaces("fr");
  render(
    <I18nProvider>
      <BlocsDeReponse blocs={[bloc("2,000")]} espace="pme" />
    </I18nProvider>,
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const champ = () => screen.getByLabelText<HTMLInputElement>(/Honoraires hors taxe/);
const ecrire = async (...textes: string[]) => {
  for (const texte of textes) fireEvent.change(champ(), { target: { value: texte } });
  await act(() => vi.advanceTimersByTimeAsync(300));
};

describe("une simulation dans la réponse", () => {
  it("montre la première situation sans rien demander, et change de situation sans requête", () => {
    expect(champ().value).toBe("7,5");
    expect(screen.getByText("2,000")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sans retenue" }));
    expect(screen.getByText("9,999")).toBeTruthy();
    expect(screen.queryByText("2,000")).toBeNull();
    expect(api.simuler).not.toHaveBeenCalled();
  });

  it("demande un seul calcul quand la personne a fini d'écrire, et exporte ce qu'elle voit", async () => {
    api.simuler.mockResolvedValue(bloc("4,000"));
    await ecrire("1", "12", "1 200,5");
    expect(api.simuler).toHaveBeenCalledTimes(1);
    expect(api.simuler.mock.calls[0]![0]).toMatchObject({ valeurs: { prix: "1200.5" } });
    expect(screen.getByText("4,000")).toBeTruthy();
    expect(champ().value).toBe("1 200,5");
    fireEvent.click(screen.getByRole("button", { name: "Excel" }));
    await vi.waitFor(() => expect(api.exporterUnBloc).toHaveBeenCalled());
    expect(api.exporterUnBloc.mock.calls[0]![0].feuille.lignes).toEqual([[{ montant: "4.000" }]]);
  });

  it("une réponse en retard ne recouvre pas la dernière", async () => {
    let tardive: (b: BlocDeSimulation) => void = () => undefined;
    api.simuler
      .mockReturnValueOnce(new Promise((r) => (tardive = r)))
      .mockResolvedValueOnce(bloc("6,000"));
    await ecrire("10");
    await ecrire("20");
    await act(async () => tardive(bloc("3,000")));
    expect(screen.getByText("6,000")).toBeTruthy();
    expect(screen.queryByText("3,000")).toBeNull();
  });

  it("dit qu'une valeur est illisible sans rien envoyer, et qu'un calcul est impossible", async () => {
    await ecrire("abc");
    expect(screen.getByRole("alert").textContent).toContain("illisible");
    expect(champ().getAttribute("aria-invalid")).toBe("true");
    expect(api.simuler).not.toHaveBeenCalled();
    api.simuler.mockRejectedValue(new Error("400"));
    await ecrire("0");
    expect(screen.getByRole("alert").textContent).toContain("pas possible");
    expect(screen.getByText("2,000")).toBeTruthy();
  });
});
