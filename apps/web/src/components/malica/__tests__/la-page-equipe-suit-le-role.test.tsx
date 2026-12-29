// @vitest-environment jsdom
/**
 * La page Équipe (maquette du 13 décembre 2026) : inviter, affecter, retirer et régler les
 * gestes d'un membre ne se montrent qu'au responsable (H-01) — la base refait le contrôle.
 * Un geste réglé pour un membre envoie sa décision ; revenir à la valeur du rôle l'efface.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ role: "expert", regler: vi.fn(async () => undefined) }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children?: unknown }) => children,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k, locale: "fr" }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet" } }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/components/malica/inviter-l-equipe", () => ({ InviterLEquipe: () => null }));
vi.mock("@/components/malica/retirer-de-l-equipe", () => ({ RetirerDeLEquipe: () => null }));
vi.mock("@/components/malica/affecter-un-dossier", () => ({ AffecterUnDossier: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    acces: {
      monAcces: async () => ({ role: etat.role, droits: [] }),
      droitsDuCabinet: async () => ({
        droits: ["dossier.tenir"],
        roles: [
          { role: "collaborateur", droits: { "dossier.tenir": { defaut: true, regle: null } } },
        ],
        membres: [{ userId: "c", droits: {} }],
      }),
      reglerUnDroit: etat.regler,
    },
    supervision: {
      statistiques: async () => ({ socle: { delaiMedianHeures: null } }),
      listClients: async () => [],
    },
    collab: {
      members: async () => [
        { tenantId: "cabinet", userId: "e", email: "e@x.tn", nom: "Experte", role: "expert" },
        { tenantId: "cabinet", userId: "c", email: "c@x.tn", nom: "Amine", role: "collaborateur" },
      ],
      assignments: async () => [],
      invitations: async () => [],
      stats: async () => [],
    },
    parametrage: { reglagesCabinet: async () => ({ capaciteDossiers: 8 }) },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.equipe";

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
afterEach(() => {
  cleanup();
  etat.regler.mockClear();
});

describe("la page Équipe suit le rôle (H-01)", () => {
  it.each(["collaborateur", "assistant"])(
    "le %s consulte : ni Inviter, ni Affecter, ni Retirer, ni gestes",
    async (role) => {
      etat.role = role;
      monter();
      await screen.findByText("Amine");
      expect(screen.queryByRole("button", { name: /cab\.equipe\.inviter/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /cab\.equipe\.affecter/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /cab\.equipe\.retirer/ })).toBeNull();
      expect(screen.queryByText("cab.equipe.gestes")).toBeNull();
    },
  );

  it("le responsable invite, affecte, retire et règle les gestes d'un membre", async () => {
    etat.role = "expert";
    monter();
    await screen.findByRole("button", { name: /cab\.equipe\.inviter/ });
    expect(screen.getByRole("button", { name: /cab\.equipe\.affecter/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /cab\.equipe\.retirer/ })).toBeTruthy();
    // Deux cartes : le responsable (gestes verrouillés) et Amine (réglable).
    const gestes = await screen.findAllByRole("button", { name: "cab.droit.dossier.tenir" });
    expect(gestes).toHaveLength(2);
    const [duResponsable, dAmine] = gestes as [HTMLButtonElement, HTMLButtonElement];
    expect(duResponsable.disabled).toBe(true);
    expect(dAmine.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(dAmine);
    await waitFor(() =>
      expect(etat.regler).toHaveBeenCalledWith("cabinet", { membre: "c" }, "dossier.tenir", false),
    );
  });
});
