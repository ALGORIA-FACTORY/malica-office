// @vitest-environment jsdom
/**
 * L'expert invité par une société, sans comptabilité encore : la page le dit et l'envoie créer SA
 * comptabilité — l'écran ouvert sur « comptabilité », pas sur « société » — puis le ramène ici.
 * (Constat du 11 déc. 2026 sur le pilote : le lien ouvrait la création d'une société.)
 * Copie de décor : accepter-l-invitation-relit-l-espace.test.tsx.
 *
 * Accepter une invitation relit l'espace où l'on arrive (ONB-11) : juste après « Accepter le mandat »,
 * la liste des clients du cabinet s'affichait vide (« Faites entrer vos clients ») jusqu'au
 * rechargement, parce que les lectures d'avant le mandat restaient en cache. Les deux acceptations
 * (la comptabilité qui accepte le mandat, la personne qui rejoint la société) marquent donc ce que la
 * page lit comme à relire, puis seulement ensuite entrent dans leur espace.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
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
  Link: ({ children, to, search }: { children: React.ReactNode; to: string; search?: object }) => (
    <a data-to={to} data-search={JSON.stringify(search ?? {})}>
      {children}
    </a>
  ),
  useNavigate: () => api.navigate,
  useLocation: () => "",
}));
vi.mock("@/components/malica/cadre-connexion", () => ({
  CadreConnexion: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/malica/AdresseAConfirmer", () => ({ AdresseAConfirmer: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    auth: { session: async () => ({ email: "expert@essai.local" }), deconnexion: vi.fn() },
    identity: api.identity,
  }),
}));

import { Route } from "../routes/invitation";

const Invitation = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

describe("l'expert invité sans comptabilité", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.history.pushState({}, "", `/invitation#${JETON}`);
  });
  afterEach(cleanup);

  it("crée sa comptabilité (pas une société), puis revient à l'invitation", async () => {
    api.identity.lireInvitationParLien.mockResolvedValue({
      valable: true,
      pourLaComptabilite: true,
      email: "expert@essai.local",
      pme: "SOCIETE ESSAI",
      cabinet: null,
    });
    api.identity.listMyOrganizations.mockResolvedValue([]);
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Invitation />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("invitation.comptabilite.aucune")).toBeTruthy();
    const lien = screen.getByText("invitation.comptabilite.creer").closest("a")!;
    expect(lien.dataset["to"]).toBe("/onboarding");
    expect(JSON.parse(lien.dataset["search"]!)).toEqual({
      nature: "cabinet",
      suite: "/invitation",
    });
    // Rien à accepter tant que la comptabilité n'existe pas.
    expect(screen.queryByText("invitation.comptabilite.accepter")).toBeNull();
  });
});
