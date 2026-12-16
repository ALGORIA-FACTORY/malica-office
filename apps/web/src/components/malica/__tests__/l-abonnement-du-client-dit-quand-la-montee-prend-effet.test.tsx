// @vitest-environment jsdom
/**
 * L'abonnement d'un client, côté cabinet (recette B-03 du 3 décembre 2026) : le texte dit ce que
 * la base fera, et l'écran suit l'état réel.
 *
 *   - quand la période du client court, une montée attend sa fin : « immédiate » serait faux ;
 *   - une montée posée qui attend se voit, avec son jour, et rien d'autre ne se propose (la base
 *     refuserait tout autre changement avant ce jour).
 */
import type { ClientSummary, EtatDuClient } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "TN", currency: "TND" } }),
}));
vi.mock("@/components/malica/abonnements-du-cabinet", () => ({ AbonnementsDuCabinet: () => null }));
vi.mock("@/components/malica/clients/fiche-client", () => ({
  Retour: ({ texte }: { texte: string | null }) => (texte ? <p>{texte}</p> : null),
}));
const api = vi.hoisted(() => ({ proposerAbonnement: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      proposerAbonnement: api.proposerAbonnement,
      offresDuCabinet: async () => [
        {
          code: "solo",
          libelle: "Solo",
          rang: 2,
          prix_mensuel_ht: "19.000",
          sieges_inclus: 0,
          lectures_par_organisation: 100,
        },
        {
          code: "team",
          libelle: "Team",
          rang: 3,
          prix_mensuel_ht: "34.000",
          sieges_inclus: 2,
          lectures_par_organisation: 300,
        },
      ],
    },
  }),
}));

import { OngletAbonnement } from "../clients/abonnement-du-client";

const CLIENT = { tenantId: "pme", name: "QA B Sept SARL" } as ClientSummary;

function etat(e: Partial<EtatDuClient>): EtatDuClient {
  return {
    tenantId: "pme",
    adresse: null,
    dirigeantPresent: true,
    invitationEmail: null,
    invitationEnvoyee: null,
    invitationExpiree: false,
    accesId: "a-1",
    accesStatut: "actif",
    accesOffre: "solo",
    descenteOffre: null,
    licenceId: "l-1",
    titulaireNom: "Samia",
    forfaitOffre: "solo",
    organisations: 1,
    organisationsIncluses: 1,
    siegesOccupes: 0,
    siegesInclus: 0,
    placesEnAttente: 0,
    origine: "invitee_par_nous",
    frontiere: null,
    relaiOffre: null,
    relaiLe: null,
    ...e,
  };
}

function monter(e: EtatDuClient) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OngletAbonnement client={CLIENT} etat={e} catalogue={[]} expert annoncer={vi.fn()} />
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe("l'abonnement du client, côté cabinet", () => {
  it("la période du client court : la montée se dit à sa date, jamais « immédiate »", async () => {
    monter(etat({ frontiere: "2027-01-02" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Team/ }));
    expect(screen.getByText(/^cab\.cli\.abo\.effet\.montee\.frontiere /)).toBeTruthy();
    expect(screen.queryByText(/^cab\.cli\.abo\.effet\.montee /)).toBeNull();
  });

  it("sans période en cours, la montée reste immédiate", async () => {
    monter(etat({}));
    fireEvent.click(await screen.findByRole("radio", { name: /Team/ }));
    expect(screen.getByText(/^cab\.cli\.abo\.effet\.montee /)).toBeTruthy();
  });

  it("une montée qui attend se voit avec son jour, et rien d'autre ne se propose", async () => {
    monter(etat({ relaiOffre: "team", relaiLe: "2027-01-02" }));
    expect(await screen.findByText(/^cab\.cli\.abo\.relai /)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByText("cab.cli.abo.appliquer")).toBeNull();
  });

  it("un double clic sur « Proposer cette offre » n'envoie qu'une proposition (B-08)", async () => {
    api.proposerAbonnement.mockReturnValue(new Promise(() => {}));
    monter(etat({ accesId: null, accesStatut: null, accesOffre: null }));
    fireEvent.click(await screen.findByRole("radio", { name: /Team/ }));
    const proposer = screen.getByText("cab.cli.abo.proposer");
    act(() => {
      proposer.click();
      proposer.click();
    });
    await waitFor(() => expect(api.proposerAbonnement).toHaveBeenCalled());
    await act(async () => {});
    expect(api.proposerAbonnement).toHaveBeenCalledTimes(1);
  });
});
