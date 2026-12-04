// @vitest-environment jsdom
/**
 * Tour › Émetteur (retest du 3 décembre 2026) :
 *   G-11  un double clic sur « Enregistrer » envoyait deux désignations ; la seconde, refusée, effaçait le
 *         « C'est enregistré. » de la première ;
 *   G-03  le refus (société sans matricule) s'affichait en gris, comme un succès : il se dit dans la couleur
 *         d'erreur de la charte (jeton `etat-stop`, Vermilion).
 * Données d'essai manifestement fictives.
 */
import type { OrganisationEmettrice } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

const CANDIDATE: OrganisationEmettrice = {
  organisation_id: "org-essai",
  nom: "Société émettrice d'essai",
  matricule: null,
  juridiction: "TN",
  devise: "TND",
};

const tour = vi.hoisted(() => ({
  emetteur: vi.fn(async () => null),
  chercherOrganisations: vi.fn(),
  designerEmetteur: vi.fn(),
}));

vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { DesignerLEmetteur } from "../emetteur";

function monter() {
  tour.chercherOrganisations.mockResolvedValue([CANDIDATE]);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DesignerLEmetteur />
    </QueryClientProvider>,
  );
}

async function choisirEtMotiver() {
  fireEvent.change(screen.getByLabelText("tour.emetteur.chercher"), {
    target: { value: "Société" },
  });
  fireEvent.click(await screen.findByText(/^tour\.emetteur\.designer /));
  fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Essai" } });
  return screen.getByRole("button", { name: "tour.enregistrer" });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Tour › Émetteur", () => {
  it("G-11 : un double clic sur « Enregistrer » ne désigne qu'une fois, et dit le succès", async () => {
    let rendre!: (v: unknown) => void;
    tour.designerEmetteur.mockReturnValue(new Promise((r) => (rendre = r)));
    monter();
    const enregistrer = await choisirEtMotiver();
    fireEvent.click(enregistrer);
    fireEvent.click(enregistrer);
    rendre({ emetteur_id: "e-essai" });
    const succes = await screen.findByText("tour.fait");
    expect(succes.className).not.toContain("text-etat-stop");
    expect(tour.designerEmetteur).toHaveBeenCalledTimes(1);
  });

  it("G-03 : le refus se dit dans la couleur d'erreur, et le succès non", async () => {
    tour.designerEmetteur.mockRejectedValue(new Error("refus.facturation.emetteur_sans_matricule"));
    monter();
    fireEvent.click(await choisirEtMotiver());
    const refus = await screen.findByText(/emetteur_sans_matricule|Cette société|common\.error/);
    expect(refus.className).toContain("text-etat-stop");
    expect(refus.getAttribute("role")).toBe("alert");
  });
});
