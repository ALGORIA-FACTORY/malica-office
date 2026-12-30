// @vitest-environment jsdom
/**
 * Une échéance propre au cabinet posée le 31 : l'écran dit les jours admis, avec les vrais textes
 * français, au lieu d'un refus qui ne nomme pas le champ.
 */
import { MESSAGES } from "@malica/socle/messages";
import type { MessageKey } from "@malica/socle/messages-fr";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { chargerLaLangue, chargerLesEspaces } from "@/i18n/dictionnaires";
import { ErreurApi } from "@/lib/transport/erreurs";

const creer = vi.hoisted(() => vi.fn());
const calendrier = vi.hoisted(() => vi.fn(async (): Promise<unknown[]> => []));
vi.mock("@/i18n", async (original) => ({
  ...(await original<typeof import("@/i18n")>()),
  useI18n: () => ({ t: (cle: MessageKey) => MESSAGES.fr[cle], locale: "fr", dir: "ltr" }),
}));
vi.mock("@/lib/journal-atelier", () => ({ noterAuJournal: vi.fn() }));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "TN" } }),
}));
vi.mock("@/components/malica/entete-des-reglages", () => ({
  EnteteDesReglages: ({ gestes }: { gestes?: React.ReactNode }) => <header>{gestes}</header>,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    parametrage: {
      secteursDuCabinet: async () => [],
      calendrierCabinet: calendrier,
      creerObligationPropre: creer,
    },
    acces: { monAcces: async () => ({ role: "expert", droits: [] }) },
  }),
}));

import { CalendrierDuCabinet } from "../calendrier-du-cabinet";

const remplir = async (jour: string) => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CalendrierDuCabinet />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: MESSAGES.fr["cab.settings.cal.ajouter"] }),
  );
  const fenetre = await screen.findByRole("dialog");
  const champ = (cle: MessageKey) => within(fenetre).getByLabelText(new RegExp(MESSAGES.fr[cle]));
  fireEvent.change(champ("cab.settings.cal.propre.libelle"), { target: { value: "Rapport" } });
  fireEvent.change(champ("cab.settings.cal.propre.jour"), { target: { value: jour } });
  fireEvent.change(champ("cab.settings.cal.propre.regle"), {
    target: { value: "À la fin de chaque mois" },
  });
  fireEvent.click(
    within(fenetre).getByRole("button", { name: MESSAGES.fr["cab.settings.cal.propre.ajouter"] }),
  );
  return fenetre;
};

beforeAll(async () => {
  await chargerLaLangue("fr");
  await chargerLesEspaces("fr");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("le jour limite d'une échéance propre au cabinet", () => {
  it("un jour admis s'ajoute", async () => {
    creer.mockResolvedValue({ id: "o1" });
    await remplir("28");
    await waitFor(() =>
      expect(creer).toHaveBeenCalledWith(expect.objectContaining({ echeanceJour: 28 })),
    );
  });

  it("le 31 : l'écran dit jusqu'à quel jour aller", async () => {
    // Ce que l'API répond aujourd'hui à un jour hors des bornes de la base.
    creer.mockRejectedValue(new ErreurApi("refus.moteur.une_valeur_non_admise", 400));
    const fenetre = await remplir("31");
    await new Promise((fin) => setTimeout(fin, 50));
    expect(fenetre.textContent).toMatch(/\b28\b|dernier jour/);
  });
});

it("une obligation dont la fiche ne dit pas la condition se lit « à préciser », jamais active", async () => {
  calendrier.mockResolvedValueOnce([
    {
      id: "o1",
      code: "IRPP_COMM",
      libelle: "Déclaration des revenus, commerçants",
      periodicite: "annuelle",
      regime: "reel",
      echeanceJour: 25,
      echeanceMois: [4],
      moisApresCloture: null,
      seuil: null,
      regle: "Le 25 avril",
      source: "Code de l'IRPP, article 60",
      active: true,
      propre: false,
      mandats: 0,
      aPreciser: 1,
      manque: ["categorie"],
    },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CalendrierDuCabinet />
    </QueryClientProvider>,
  );
  const ligne = await screen.findByText(/Déclaration des revenus, commerçants/);
  const carte = ligne.closest("button, li, tr, [role=row]") ?? ligne.parentElement!;
  expect(carte.textContent).toContain(MESSAGES.fr["cab.settings.cal.aPreciser"]);
  expect(carte.textContent).not.toContain(MESSAGES.fr["cab.settings.cal.origine.pack"]);
  expect(carte.textContent).toContain("Régime réel");
});
