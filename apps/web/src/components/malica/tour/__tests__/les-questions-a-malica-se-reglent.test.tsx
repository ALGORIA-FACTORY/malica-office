// @vitest-environment jsdom
/** Tour › Questions à Malica : ce qui part à la base, et le coût lu avant de donner. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/i18n", async () => {
  const { MESSAGES } = await import("@malica/socle/messages");
  const { remplirLeGabarit } = await import("@malica/socle/gabarit");
  return {
    useI18n: () => ({
      locale: "fr",
      t: (cle: string, v: Record<string, string | number> = {}) =>
        remplirLeGabarit((MESSAGES.fr as Record<string, string>)[cle] ?? cle, v),
    }),
    localeRangee: () => "fr",
  };
});
const tour = vi.hoisted(() => ({
  questions: vi.fn(),
  reglerQuestions: vi.fn(),
  donnerQuestions: vi.fn(),
  arreterDonDeQuestions: vi.fn(),
  chercherOrganisations: vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { DonnerDesQuestions, NombresEtPrix, QuestionsDuMois } from "../questions";

const monter = (carte: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {carte}
    </QueryClientProvider>,
  );
const taper = (champ: HTMLElement, value: string) => fireEvent.change(champ, { target: { value } });
const bouton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Enregistrer" });

beforeEach(() => {
  vi.resetAllMocks();
  tour.questions.mockResolvedValue({
    reglage: {
      essai: 3,
      comptabilite: 0,
      lots: [
        { questions: 5, prix_ht: "12.000" },
        { questions: 10, prix_ht: "20.500" },
      ],
      offres: [
        { code: "basic", libelle: "Basic", questions: 0 },
        { code: "solo", libelle: "Solo", questions: 5 },
      ],
    },
    cout_par_question: "0.18",
    dons: [
      {
        id: "don-1",
        nom: "Cabinet d'essai",
        nombre: 20,
        chaque_mois: true,
        motif: "Découverte",
        donne_le: "2026-12-31",
        utilisees: 2,
      },
    ],
    mois: [{ origine: "offre", questions: 12, cout: "2.16" }],
  });
  tour.reglerQuestions.mockResolvedValue(undefined);
  tour.donnerQuestions.mockResolvedValue(undefined);
  tour.arreterDonDeQuestions.mockResolvedValue(undefined);
  tour.chercherOrganisations.mockResolvedValue([
    { organisation_id: "org-1", nom: "Société d'essai", matricule: null },
  ]);
});
afterEach(cleanup);

it("enregistre les nombres et les prix, motif compris ; un lot vidé ne part plus", async () => {
  monter(<NombresEtPrix />);
  const solo = await screen.findByLabelText<HTMLInputElement>("Solo");
  await waitFor(() => expect(solo.value).toBe("5"));
  const lots = document.querySelectorAll<HTMLElement>("[data-lot]");
  const [n0, p0] = within(lots[0]!).getAllByRole("textbox");
  const [, p1] = within(lots[1]!).getAllByRole<HTMLInputElement>("textbox");
  expect(p1!.value).toBe("20,5");
  taper(solo, "6");
  taper(n0!, "");
  expect(bouton().disabled).toBe(true);
  taper(p0!, "");
  expect(bouton().disabled).toBe(true);
  taper(screen.getByLabelText("Motif"), "Essai");
  fireEvent.click(bouton());
  await waitFor(() =>
    expect(tour.reglerQuestions).toHaveBeenCalledWith(
      {
        parOffre: { basic: 0, solo: 6 },
        essai: 3,
        comptabilite: 0,
        lots: [{ questions: 10, prix_ht: "20.5" }],
      },
      "Essai",
    ),
  );
});

it("dit le coût avant de donner, puis donne le nombre choisi, sans maximum", async () => {
  monter(<DonnerDesQuestions />);
  await screen.findByText("Dons en cours");
  taper(screen.getByRole("searchbox"), "Soc");
  fireEvent.click(await screen.findByRole("button", { name: /Société d'essai/ }));
  taper(screen.getByLabelText("Questions"), "50");
  expect(document.querySelector("[data-cout]")?.textContent).toMatch(
    /50 questions .*9,00.* \$ .*chaque mois/,
  );
  fireEvent.change(screen.getByLabelText("Quand"), { target: { value: "une" } });
  expect(document.querySelector("[data-cout]")?.textContent).not.toContain("chaque mois");
  taper(screen.getByLabelText("Questions"), "5000");
  taper(screen.getByLabelText("Motif"), "Geste");
  fireEvent.click(bouton());
  await waitFor(() =>
    expect(tour.donnerQuestions).toHaveBeenCalledWith("org-1", 5000, false, "Geste"),
  );
});

it("arrête un don avec un motif", async () => {
  monter(<DonnerDesQuestions />);
  fireEvent.click(await screen.findByRole("button", { name: "Arrêter" }));
  const ligne = within(document.querySelector<HTMLElement>("[data-don]")!);
  taper(ligne.getByLabelText("Motif"), "Fini");
  fireEvent.click(ligne.getByRole("button", { name: "Arrêter" }));
  await waitFor(() => expect(tour.arreterDonDeQuestions).toHaveBeenCalledWith("don-1", "Fini"));
});

it("montre les questions du mois et leur coût", async () => {
  monter(<QuestionsDuMois />);
  const ligne = (await screen.findByText("Incluses dans les offres")).closest("tr")!;
  expect(ligne.textContent).toMatch(/12.*2,16 \$/);
});
