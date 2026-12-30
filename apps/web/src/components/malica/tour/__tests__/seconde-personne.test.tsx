// @vitest-environment jsdom
/**
 * Tour › la seconde personne pour les avoirs : le montant se règle dans « Factures », et chaque demande
 * se valide, se refuse ou se retire dans « À traiter ». Données d'essai manifestement fictives.
 */
import type { AvoirAValider, LigneATraiter } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

const tour = vi.hoisted(() => ({
  secondePersonne: vi.fn(),
  reglerSecondePersonne: vi.fn(),
  aTraiter: vi.fn(),
  avoirsAValider: vi.fn(),
  validerAvoir: vi.fn(async () => ({})),
  refuserAvoir: vi.fn(async () => ({})),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { LesChosesATraiter } from "../a-traiter";
import { LaSecondePersonne } from "../seconde-personne";

function monter(Ecran: ComponentType) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const champ = () => screen.getByLabelText<HTMLInputElement>("tour.seconde.des");
const enregistrer = () => screen.getByText<HTMLButtonElement>("tour.enregistrer");
const saisir = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe("Tour › Factures, à partir de quel montant un avoir attend un autre", () => {
  it("le montant part au point de la base, avec son motif ; inchangé, rien ne part", async () => {
    tour.secondePersonne.mockResolvedValue({ des: "500.000", operateurs: 2 });
    tour.reglerSecondePersonne.mockResolvedValue({ des: "750.500", operateurs: 2 });
    monter(LaSecondePersonne);
    await waitFor(() => expect(champ().value).toBe("500,000"));
    saisir(screen.getByLabelText("common.motif"), "Contrôle");
    expect(enregistrer().disabled).toBe(true);
    saisir(champ(), "500");
    expect(enregistrer().disabled).toBe(true);
    saisir(champ(), "7a");
    expect(enregistrer().disabled).toBe(true);
    saisir(champ(), "750,5");
    fireEvent.click(enregistrer());
    await waitFor(() =>
      expect(tour.reglerSecondePersonne).toHaveBeenCalledWith("750.5", "Contrôle"),
    );
    expect(await screen.findByText("tour.seconde.fait")).toBeTruthy();
    expect(champ().value).toBe("750,500");
  });

  it("vide : jamais", async () => {
    tour.secondePersonne.mockResolvedValue({ des: "500.000", operateurs: 2 });
    tour.reglerSecondePersonne.mockResolvedValue({ des: null, operateurs: 2 });
    monter(LaSecondePersonne);
    await waitFor(() => expect(champ().value).toBe("500,000"));
    saisir(champ(), "");
    saisir(screen.getByLabelText("common.motif"), "Plus besoin");
    fireEvent.click(enregistrer());
    await waitFor(() =>
      expect(tour.reglerSecondePersonne).toHaveBeenCalledWith(null, "Plus besoin"),
    );
  });

  it("un opérateur seul le lit avant de saisir, et peut retirer un montant déjà posé", async () => {
    tour.secondePersonne.mockResolvedValue({ des: null, operateurs: 1 });
    monter(LaSecondePersonne);
    expect(await screen.findByText("tour.seconde.seul")).toBeTruthy();
    expect(champ().disabled).toBe(true);
    expect(enregistrer().disabled).toBe(true);
    cleanup();
    tour.secondePersonne.mockResolvedValue({ des: "500.000", operateurs: 1 });
    monter(LaSecondePersonne);
    expect(await screen.findByText("tour.seconde.seul")).toBeTruthy();
    expect(champ().disabled).toBe(false);
  });
});

const LIGNE: LigneATraiter = {
  famille: "avoir_a_valider",
  objet_id: "d-1",
  societe: "s-1",
  montant: "850.000",
  devise: "TND",
  depuis: "2026-12-30",
  cle_du_refus: null,
  porte: "plateforme.avoir_valider",
};
const DEMANDE: AvoirAValider = {
  demande_id: "d-1",
  facture: "FA-14",
  societe: "Société Exemple",
  raison: "Deux jours sans service",
  suite: "geste",
  arret_le: null,
  demandee_par: "Opérateur A",
  demandee_par_moi: false,
};

async function laLigne(demande: AvoirAValider) {
  tour.aTraiter.mockResolvedValue([LIGNE]);
  tour.avoirsAValider.mockResolvedValue([demande]);
  monter(LesChosesATraiter);
  await screen.findByText(/^tour\.atraiter\.avoir\.raison /);
  return screen.getByRole("listitem");
}

describe("Tour › À traiter, un avoir qui attend une seconde personne", () => {
  it("dit de quoi trancher, puis se valide avec un motif", async () => {
    const ligne = await laLigne(DEMANDE);
    for (const dit of ["FA-14", "Société Exemple", "Deux jours sans service", "Opérateur A"])
      expect(ligne.textContent).toContain(dit);
    expect(ligne.textContent).toContain("tour.atraiter.avoir.suite.geste");
    expect(ligne.textContent).toContain("30/12/2026");
    expect(ligne.textContent).toMatch(/850,000\u00A0TND tour\.atraiter\.avoir\.ht/);
    fireEvent.click(within(ligne).getByText("tour.atraiter.geste.valider_l_avoir"));
    expect(within(ligne).getByText("tour.atraiter.effet.valider_l_avoir")).toBeTruthy();
    saisir(within(ligne).getByLabelText("common.motif"), "Vérifié");
    fireEvent.click(within(ligne).getByText("tour.atraiter.valider"));
    await waitFor(() => expect(tour.validerAvoir).toHaveBeenCalledWith("d-1", "Vérifié"));
    await waitFor(() => expect(tour.avoirsAValider.mock.calls.length).toBeGreaterThan(1));
  });

  it("se refuse avec un motif", async () => {
    const ligne = await laLigne(DEMANDE);
    fireEvent.click(within(ligne).getByText("tour.atraiter.geste.refuser_l_avoir"));
    saisir(within(ligne).getByLabelText("common.motif"), "Non justifié");
    fireEvent.click(within(ligne).getByText("tour.atraiter.valider"));
    await waitFor(() => expect(tour.refuserAvoir).toHaveBeenCalledWith("d-1", "Non justifié"));
  });

  it("la sienne ne se valide pas : elle se retire, et un autre doit valider", async () => {
    const ligne = await laLigne({
      ...DEMANDE,
      demandee_par_moi: true,
      suite: "arret",
      arret_le: "2027-01-15",
    });
    expect(ligne.textContent).toContain("15/01/2027");
    expect(within(ligne).getByText("tour.atraiter.avoir.un_autre")).toBeTruthy();
    expect(within(ligne).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(ligne).getByText("tour.atraiter.geste.retirer_l_avoir"));
    saisir(within(ligne).getByLabelText("common.motif"), "Erreur de saisie");
    fireEvent.click(within(ligne).getByText("tour.atraiter.valider"));
    await waitFor(() => expect(tour.refuserAvoir).toHaveBeenCalledWith("d-1", "Erreur de saisie"));
  });

  it("une facture corrigée dit qu'elle peut attendre le règlement", async () => {
    const ligne = await laLigne({ ...DEMANDE, suite: "remplacee" });
    fireEvent.click(within(ligne).getByText("tour.atraiter.geste.valider_l_avoir"));
    expect(within(ligne).getByText("tour.atraiter.effet.valider_l_avoir_remplacee")).toBeTruthy();
  });

  it("sans le détail, aucun geste : l'échec de la lecture se dit", async () => {
    tour.aTraiter.mockResolvedValue([LIGNE]);
    tour.avoirsAValider.mockRejectedValue(new Error("refus"));
    monter(LesChosesATraiter);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(within(screen.getByRole("listitem")).queryByRole("button")).toBeNull();
    expect(screen.queryByText("tour.atraiter.sans_porte")).toBeNull();
  });
});
