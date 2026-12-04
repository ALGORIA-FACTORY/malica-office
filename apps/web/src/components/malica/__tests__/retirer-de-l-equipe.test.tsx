// @vitest-environment jsdom
/**
 * Réglages · Équipe : l'expert retire un collaborateur qui part (recette famille F, F-11),
 * après une confirmation ; l'expert lui-même n'est pas proposé.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, string>) => (v?.["nom"] ? `${cle}|${v["nom"]}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet" } }),
}));
const retirer = vi.fn(async () => ({ retire: true, affectations: 1 }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ collab: { retirerCollaborateur: retirer } }),
}));

import { RetirerDeLEquipe } from "../retirer-de-l-equipe";

afterEach(cleanup);

const membres = [
  { tenantId: "cabinet", userId: "e", role: "expert", email: "e@x.tn", nom: "Kamel" },
  { tenantId: "cabinet", userId: "c", role: "collaborateur", email: "c@x.tn", nom: "Sami" },
];
let resoudre: (v: { retire: boolean; affectations: number }) => void = () => undefined;

describe("retirer quelqu'un de l'équipe", () => {
  it("propose le collaborateur, pas l'expert, et retire après confirmation", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RetirerDeLEquipe membres={membres} />
      </QueryClientProvider>,
    );
    expect(screen.queryByText("Kamel")).toBeNull();
    expect(screen.getByText("Sami")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "cab.equipe.retirer" }));
    expect(retirer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "cab.equipe.retirer.confirmer" }));
    await waitFor(() => expect(retirer).toHaveBeenCalledWith("cabinet", "c"));
    expect(await screen.findByText("cab.equipe.retire|Sami")).toBeTruthy();
  });

  it("dit le rôle avec les mots du cabinet, et un assistant n'a pas son code brut (F-16)", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RetirerDeLEquipe
          membres={[
            ...membres,
            { tenantId: "cabinet", userId: "a", role: "assistant", email: "a@x.tn", nom: "Amel" },
          ]}
        />
      </QueryClientProvider>,
    );
    expect(screen.getAllByText(/cab\.rail\.role\.collaborateur/)).toHaveLength(1);
    expect(screen.getAllByText(/cab\.rail\.role\.assistant/)).toHaveLength(1);
    expect(screen.queryByText(/pme\.membres\.role/)).toBeNull();
  });

  it("un double clic n'envoie qu'un retrait, et la confirmation reste quand la liste se vide (F-17)", async () => {
    retirer.mockClear();
    retirer.mockImplementation(
      () =>
        new Promise((r) => {
          resoudre = r;
        }),
    );
    const { rerender } = render(
      <QueryClientProvider client={new QueryClient()}>
        <RetirerDeLEquipe membres={membres} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "cab.equipe.retirer" }));
    const confirmer = screen.getByRole("button", { name: "cab.equipe.retirer.confirmer" });
    fireEvent.click(confirmer);
    fireEvent.click(confirmer);
    await waitFor(() => expect(retirer).toHaveBeenCalledTimes(1));
    resoudre({ retire: true, affectations: 0 });
    expect(await screen.findByText("cab.equipe.retire|Sami")).toBeTruthy();
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <RetirerDeLEquipe membres={membres.filter((m) => m.role === "expert")} />
      </QueryClientProvider>,
    );
    expect(screen.getByText("cab.equipe.retire|Sami")).toBeTruthy();
  });
});
