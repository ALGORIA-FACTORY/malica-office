// @vitest-environment jsdom
/**
 * Lecteurs spécialisés : l'expert engagé évalue une recette de son client, il ne la met pas en
 * service. L'écran lui montrait « Activer », « Suspendre » et « Retirer » ; la base refusait après
 * la saisie du motif. Le droit se lit du serveur (`peutDecider`), l'écran ne le devine pas.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const recette = vi.hoisted(() => ({ etat: "observation", peutDecider: true }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: () => null,
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (k: string) => k, locale: "fr" }) }));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet" } }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/components/malica/entete-des-reglages", () => ({ EnteteDesReglages: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    supervision: { listClients: async () => [{ tenantId: "client", name: "Client d'essai" }] },
    fabrique: {
      recettes: async () => [
        {
          versionId: "v1",
          recetteId: "r1",
          rang: 1,
          libelle: "Format d'essai",
          signatureCle: "s1",
          portee: "organisation",
          motif: null,
          decideLe: null,
          exemples: 3,
          champs: 4,
          ...recette,
        },
      ],
      signatures: async () => ({ minimumPourUneOssature: 3, formats: [] }),
      derives: async () => [],
      decisions: async () => [],
    },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.lecteurs";

async function ouvrir() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Component = Route.options.component!;
  render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /^cab\.lecteurs\.details/ }));
  await screen.findByRole("button", { name: "cab.lecteurs.evaluer" });
}
const gestes = () =>
  ["activer", "reprendre", "suspendre", "retirer"].filter((g) =>
    screen.queryByRole("button", { name: `cab.lecteurs.${g}` }),
  );
afterEach(cleanup);

describe("les gestes d'une recette suivent le droit que dit le serveur", () => {
  it.each(["observation", "suspendue"])(
    "%s : qui ne décide pas évalue, sans plus",
    async (etat) => {
      Object.assign(recette, { etat, peutDecider: false });
      await ouvrir();
      expect(gestes()).toEqual([]);
    },
  );

  it("qui décide garde tous ses gestes", async () => {
    Object.assign(recette, { etat: "observation", peutDecider: true });
    await ouvrir();
    expect(gestes()).toEqual(["activer", "suspendre", "retirer"]);
    cleanup();
    Object.assign(recette, { etat: "suspendue" });
    await ouvrir();
    expect(gestes()).toEqual(["reprendre", "suspendre", "retirer"]);
  });
});
