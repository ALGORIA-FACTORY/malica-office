// @vitest-environment jsdom
/**
 * Tour › À traiter (lot S1, R8) : la liste dit tout ce qui attend une personne, la cause nommée, le
 * geste que la base offre ; un geste exige un motif, part nominativement vers la porte, et la liste se
 * relit. Données d'essai manifestement fictives.
 */
import type { LigneATraiter } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

const LIGNES: LigneATraiter[] = [
  {
    famille: "paiement_a_regulariser",
    objet_id: "p-1",
    societe: "s-1",
    montant: "119.000",
    devise: "TND",
    depuis: "2026-11-20T10:00:00Z",
    cle_du_refus: "refus.regularisation.cause_inconnue",
    porte: "plateforme.paiement_reprendre",
  },
  {
    famille: "passage_en_erreur",
    objet_id: "l-1",
    societe: "s-2",
    montant: null,
    devise: null,
    depuis: "2026-11-21T10:00:00Z",
    cle_du_refus: "refus.facturation.destinataire_sans_nom",
    porte: "plateforme.facturation_rejouer",
  },
  {
    famille: "solde_crediteur",
    objet_id: "l-2",
    societe: "s-3",
    montant: "10.000",
    devise: "TND",
    depuis: null,
    cle_du_refus: null,
    porte: null,
  },
];

const tour = {
  aTraiter: vi.fn(async () => LIGNES),
  aTraiterResume: vi.fn(async () => ({ n: 3, plus_ancien: null, par_famille: {} })),
  paiementReprendre: vi.fn(async () => ({})),
  facturationRejouer: vi.fn(async () => ({})),
};
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { LesChosesATraiter } from "../a-traiter";

function monter() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <LesChosesATraiter />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("la tour liste ce qui attend une personne", () => {
  it("une ligne par objet, sa famille, sa cause nommée ; sans porte, elle le dit au lieu de se taire", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.paiement_a_regulariser");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/refus\.facturation\.destinataire_sans_nom/)).toBeTruthy();
    expect(screen.getByText("tour.atraiter.sans_porte")).toBeTruthy();
  });

  it("un geste exige un motif, part vers sa porte avec lui, et la liste se relit", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.paiement_a_regulariser");
    fireEvent.click(screen.getByRole("button", { name: "tour.atraiter.geste.reprendre" }));
    const valider = screen.getByRole("button", {
      name: "tour.atraiter.valider",
    }) as HTMLButtonElement;
    expect(valider.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("common.motif"), {
      target: { value: "Série rétablie" },
    });
    expect(valider.disabled).toBe(false);
    fireEvent.click(valider);
    await waitFor(() =>
      expect(tour.paiementReprendre).toHaveBeenCalledWith("p-1", "Série rétablie"),
    );
    await waitFor(() => expect(tour.aTraiter.mock.calls.length).toBeGreaterThan(1));
  });

  it("une licence en erreur se rejoue sur le périmètre PME, une comptabilité sur le sien", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.passage_en_erreur");
    fireEvent.click(screen.getByRole("button", { name: "tour.atraiter.geste.rejouer" }));
    fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Nom rétabli" } });
    fireEvent.click(screen.getByRole("button", { name: "tour.atraiter.valider" }));
    await waitFor(() =>
      expect(tour.facturationRejouer).toHaveBeenCalledWith("pme", "l-1", "Nom rétabli"),
    );
  });
});
