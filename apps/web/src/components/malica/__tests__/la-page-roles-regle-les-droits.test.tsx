// @vitest-environment jsdom
/**
 * La page Rôles et droits (13 décembre 2026) : une case dit la décision du cabinet, sinon le
 * défaut du référentiel ; cocher envoie la décision, et revenir au défaut l'efface (nul).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ isPending: false, mutate }),
  useQuery: ({ queryKey }: { queryKey: string[] }) => {
    if (queryKey[0] === "cab-droits")
      return {
        isPending: false,
        error: null,
        data: {
          droits: ["dossier.tenir"],
          roles: [
            { role: "collaborateur", droits: { "dossier.tenir": { defaut: true, regle: null } } },
            { role: "assistant", droits: { "dossier.tenir": { defaut: false, regle: true } } },
          ],
          membres: [{ userId: "u-nour", droits: { "dossier.tenir": false } }],
        },
      };
    return {
      isPending: false,
      error: null,
      data: [
        { tenantId: "c", userId: "u-resp", role: "expert", email: "r@x", nom: "Resp" },
        { tenantId: "c", userId: "u-nour", role: "collaborateur", email: "n@x", nom: "Nour" },
      ],
    };
  },
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "c" } }),
  useMalicaPanel: () => undefined,
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: vi.fn() }));

import { I18nProvider } from "@/i18n";
import { Route } from "@/routes/_authenticated/cabinet.roles";

const page = () =>
  render(createElement(I18nProvider, null, createElement(Route.options.component!)));

describe("la page Rôles règle les droits", () => {
  afterEach(() => {
    cleanup();
    mutate.mockReset();
  });

  it("par rôle : la décision, sinon le défaut ; revenir au défaut efface", () => {
    page();
    const collab = screen.getByRole("checkbox", { name: "Tenir ses dossiers · Collaborateur" });
    const assistant = screen.getByRole("checkbox", { name: "Tenir ses dossiers · Assistant" });
    expect((collab as HTMLInputElement).checked).toBe(true);
    expect((assistant as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Modifié")).toBeTruthy();
    fireEvent.click(collab);
    expect(mutate).toHaveBeenLastCalledWith({
      cible: { role: "collaborateur" },
      droit: "dossier.tenir",
      accorde: false,
    });
    // L'assistant décoché revient au défaut (non) : la décision s'efface.
    fireEvent.click(assistant);
    expect(mutate).toHaveBeenLastCalledWith({
      cible: { role: "assistant" },
      droit: "dossier.tenir",
      accorde: null,
    });
  });

  it("par membre : le responsable n'y figure pas ; la décision du membre passe avant", () => {
    page();
    expect(screen.queryByText("Resp")).toBeNull();
    expect(screen.getByText("Nour")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Revenir au rôle" }));
    expect(mutate).toHaveBeenLastCalledWith({
      cible: { membre: "u-nour" },
      droit: "dossier.tenir",
      accorde: null,
    });
  });
});
