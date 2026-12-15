// @vitest-environment jsdom
/**
 * Réglages de la comptabilité : les gestes de l'expert ne se montrent qu'à l'expert
 * (recette famille H, H-01). Le collaborateur et l'assistant voyaient
 * « Modifier », « Inviter un collaborateur » et « Retirer » : la base refusait
 * après la saisie (`refus.reserve.expert`). L'écran suit maintenant la même
 * garde que le serveur et dit pourquoi la page est en lecture seule.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ role: "expert" }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: () => null,
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (k: string) => k, locale: "fr" }) }));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "pack", currency: "devise" } }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/components/malica/panneau-malica", () => ({
  panneauOuvertParDefaut: () => false,
  definirPanneauParDefaut: vi.fn(),
}));
vi.mock("@/components/malica/integrations-panel", () => ({ IntegrationsEtApi: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    parametrage: {
      reglagesCabinet: async () => ({
        seuilConfianceLot: 0.9,
        seuilConfianceRevue: 0.7,
        doubleValidationAuDela: null,
        propositionsProactives: true,
        capaciteDossiers: 8,
        ton: "sobre",
        seuilCertitudeConseil: 0.8,
        regle: true,
      }),
      definirReglagesCabinet: vi.fn(),
      plan: async () => [],
      fuseauDuCabinet: async () => ({ regle: false, fuseau: null, defaut: "Africa/Tunis" }),
    },
    acces: { monAcces: async () => ({ role: etat.role, droits: [] }) },
    referential: { activePack: async () => ({ version: "test" }) },
    collab: {
      members: async () => [
        { userId: "e", email: "e@x.tn", nom: "Experte", role: "expert" },
        { userId: "c", email: "c@x.tn", nom: "Amine", role: "collaborateur" },
        { userId: "a", email: "a@x.tn", nom: "Sana", role: "assistant" },
      ],
      invitations: async () => [],
    },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.reglages";

function monter() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Component = Route.options.component!;
  render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  );
}
afterEach(cleanup);

describe("les gestes de l'équipe suivent le rôle (H-01)", () => {
  it.each(["collaborateur", "assistant"])(
    "le %s consulte : ni Modifier, ni Inviter, ni Retirer",
    async (role) => {
      etat.role = role;
      monter();
      await screen.findByText("cab.settings.lectureSeule");
      expect(screen.queryAllByRole("button", { name: /^relation\.modifier/ })).toHaveLength(0);
      expect(screen.queryByRole("button", { name: "cab.equipe.inviter" })).toBeNull();
      expect(screen.queryByText("cab.equipe.retirer.titre")).toBeNull();
      expect(screen.queryAllByRole("button", { name: "cab.equipe.retirer" })).toHaveLength(0);
    },
  );

  it("l'expert garde Modifier ; inviter et retirer vivent sur la page Équipe", async () => {
    etat.role = "expert";
    monter();
    await screen.findByRole("button", { name: "cab.settings.regler · cab.settings.g.supervision" });
    expect(screen.queryByText("cab.settings.lectureSeule")).toBeNull();
    // Depuis le 14 décembre 2026, l'équipe se tient sur sa page (la-page-equipe-suit-le-role).
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "cab.equipe.inviter" })).toBeNull(),
    );
  });
});
