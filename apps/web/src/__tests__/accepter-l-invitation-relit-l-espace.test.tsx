// @vitest-environment jsdom
/**
 * Accepter une invitation relit l'espace où l'on arrive (ONB-11) : juste après « Accepter le mandat »,
 * la liste des clients du cabinet s'affichait vide (« Faites entrer vos clients ») jusqu'au
 * rechargement, parce que les lectures d'avant le mandat restaient en cache. Les deux acceptations
 * (la comptabilité qui accepte le mandat, la personne qui rejoint la société) marquent donc ce que la
 * page lit comme à relire, puis seulement ensuite entrent dans leur espace.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const JETON = "a".repeat(64);
const api = vi.hoisted(() => ({
  navigate: vi.fn(),
  identity: {
    lireInvitationParLien: vi.fn(),
    listMyOrganizations: vi.fn(),
    accepterInvitationDeLaSociete: vi.fn(),
    accepterInvitationParLien: vi.fn(),
  },
}));

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children: unknown }) => children,
  useNavigate: () => api.navigate,
  useLocation: () => "",
}));
vi.mock("@/components/malica/cadre-connexion", () => ({
  CadreConnexion: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/malica/adresse-du-compte", () => ({ BandeauDeLAdresse: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    auth: { session: async () => ({ email: "expert@essai.local" }), deconnexion: vi.fn() },
    identity: api.identity,
  }),
}));

import { Route } from "../routes/invitation";

const Invitation = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Ce que la page d'arrivée avait lu AVANT l'acceptation : une liste de clients vide.
  client.setQueryData(["mes-clients"], []);
  render(
    <QueryClientProvider client={client}>
      <Invitation />
    </QueryClientProvider>,
  );
  return client;
}

describe("accepter une invitation relit l'espace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.history.pushState({}, "", `/invitation#${JETON}`);
  });
  afterEach(cleanup);

  it("la comptabilité qui accepte le mandat : ses lectures sont à relire avant d'entrer chez elle", async () => {
    api.identity.lireInvitationParLien.mockResolvedValue({
      valable: true,
      pourLaComptabilite: true,
      email: "expert@essai.local",
      pme: "SOCIETE ESSAI",
      cabinet: null,
    });
    api.identity.listMyOrganizations.mockResolvedValue([
      { id: "cab-1", name: "Cabinet", kind: "cabinet", role: "expert" },
    ]);
    api.identity.accepterInvitationDeLaSociete.mockResolvedValue({
      pmeTenantId: "pme-1",
      cabinetTenantId: "cab-1",
    });
    const client = monter();
    fireEvent.click(await screen.findByText("invitation.comptabilite.accepter"));
    await waitFor(() => expect(api.navigate).toHaveBeenCalled());
    expect(api.navigate.mock.calls[0]![0]).toMatchObject({ to: "/cabinet/clients" });
    expect(client.getQueryState(["mes-clients"])?.isInvalidated).toBe(true);
  });

  it("la personne qui rejoint la société : de même avant d'entrer dans son espace", async () => {
    api.identity.lireInvitationParLien.mockResolvedValue({
      valable: true,
      pourLaComptabilite: false,
      email: "expert@essai.local",
      pme: "SOCIETE ESSAI",
      cabinet: "Cabinet",
    });
    api.identity.accepterInvitationParLien.mockResolvedValue({
      tenantId: "pme-1",
      role: "dirigeant",
    });
    const client = monter();
    fireEvent.click(await screen.findByText("invitation.rejoindre"));
    await waitFor(() => expect(api.navigate).toHaveBeenCalled());
    expect(api.navigate.mock.calls[0]![0]).toMatchObject({ to: "/pme" });
    expect(client.getQueryState(["mes-clients"])?.isInvalidated).toBe(true);
  });
});
