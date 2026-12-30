// @vitest-environment jsdom
/**
 * La fiche fiscale d'un client, côté comptabilité : tant qu'elle n'a pas pu être lue, l'écran le
 * dit, propose de réessayer et n'enregistre rien ; relue, un seul champ changé garde les autres.
 * La clôture se choisit par jour et par mois, comme sur la fiche de la société.
 */
import type { ClientSummary } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  ficheCourante: vi.fn(),
  etablirFiche: vi.fn(async (_fiche: Record<string, unknown>) => ({ id: "f2" })),
}));

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "TN", currency: "TND" } }),
  useMalicaPanel: vi.fn(),
}));
const vide = async () => [];
const depot = (m: Record<string, unknown>) => new Proxy(m, { get: (c, n: string) => c[n] ?? vide });
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {
        identity: depot({
          matriculeFige: async () => true,
          ficheCourante: api.ficheCourante,
          etablirFiche: api.etablirFiche,
        }),
      } as Record<string, unknown>,
      { get: (c, n: string) => c[n] ?? depot({}) },
    ),
}));

import { FicheEnOnglets } from "./fiche-en-onglets";

const CLIENT = {
  tenantId: "pme-1",
  name: "Atelier Samia",
  legalId: "1234567A/A/M/000",
  engagementStatus: "actif",
} as unknown as ClientSummary;

const FICHE = {
  regimeImposition: "reel",
  regimeTva: "partiel",
  prorataTva: "60.00",
  clotureExercice: "06-30",
  formeJuridique: "morale",
  modeDepot: "papier",
  secteur: "Commerce",
  debutActivite: "2019-03-01",
  validFrom: "2026-01-01",
};

const monter = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <FicheEnOnglets
        client={CLIENT}
        etat={undefined}
        mandat={undefined}
        offres={[]}
        expert
        ongletInitial="societe"
        annoncer={() => undefined}
        societesDeLaLicence={[]}
      />
    </QueryClientProvider>,
  );
/** La personne change le secteur, s'il s'offre à la saisie, et enregistre. */
const changerLeSecteur = () => {
  const secteur = screen.queryByLabelText<HTMLInputElement>("fiche.champ.secteur");
  if (secteur) fireEvent.change(secteur, { target: { value: "Services" } });
  const bouton = screen.queryByRole("button", { name: "cab.cli.enregistrer" });
  if (bouton) fireEvent.click(bouton);
};
const unTour = () => new Promise((fin) => setTimeout(fin, 20));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("la fiche fiscale d'un client", () => {
  it("lue, un seul champ changé garde le régime, la clôture et le prorata", async () => {
    api.ficheCourante.mockResolvedValue(FICHE);
    monter();
    await screen.findByDisplayValue("Commerce");
    changerLeSecteur();
    await waitFor(() => expect(api.etablirFiche).toHaveBeenCalled());
    expect(api.etablirFiche.mock.calls[0]![0]).toMatchObject({
      secteur: "Services",
      clotureExercice: "06-30",
      prorataTva: 60,
      formeJuridique: "morale",
    });
  });

  it("sa lecture échoue : rien ne s'enregistre par-dessus", async () => {
    api.ficheCourante.mockRejectedValue(new Error("panne"));
    monter();
    await waitFor(() => expect(api.ficheCourante).toHaveBeenCalled());
    await unTour();
    changerLeSecteur();
    await unTour();
    expect(api.etablirFiche.mock.calls).toEqual([]);
  });

  it("sa lecture n'est pas finie : rien ne s'enregistre par-dessus", async () => {
    api.ficheCourante.mockReturnValue(new Promise(() => undefined));
    monter();
    await waitFor(() => expect(api.ficheCourante).toHaveBeenCalled());
    changerLeSecteur();
    await unTour();
    expect(api.etablirFiche.mock.calls).toEqual([]);
  });

  it("sa lecture échoue : l'écran le dit et propose de réessayer", async () => {
    api.ficheCourante.mockRejectedValueOnce(new Error("panne")).mockResolvedValue(FICHE);
    monter();
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /reessayer|retry/ }));
    expect(await screen.findByDisplayValue("Commerce")).toBeTruthy();
  });

  it("la clôture se choisit par jour et par mois : un 31 février ne se saisit pas", async () => {
    api.ficheCourante.mockResolvedValue({ ...FICHE, clotureExercice: "02-28" });
    monter();
    await screen.findByDisplayValue("Commerce");
    const jour = screen.getByLabelText("fiche.cloture.jour");
    expect(screen.getByLabelText("fiche.cloture.mois")).toBeTruthy();
    expect(jour.querySelector('option[value="29"]')).toBeTruthy();
    expect(jour.querySelector('option[value="31"]')).toBeNull();
  });
});
