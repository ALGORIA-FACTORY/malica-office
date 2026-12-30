// @vitest-environment jsdom
/**
 * La page Rôles (maquette du 13 décembre 2026) : une carte par rôle, et pour le rôle choisi
 * une case par droit qui dit la décision de la comptabilité, sinon le défaut du référentiel ;
 * toucher envoie la décision, et revenir au défaut l'efface (nul). Le responsable tient tout,
 * ses cases sont verrouillées. Le réglage d'un membre vit sur la page Équipe
 * (la-page-equipe-suit-le-role).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mutate = vi.hoisted(() => vi.fn());
const notes = vi.hoisted(() => ({ ouvertes: false }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children?: unknown }) => children,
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
vi.mock("@/lib/notes-d-honoraires", () => ({
  useNotesDHonoraires: () => ({ ouvertes: notes.ouvertes, chargement: false }),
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
    const collab = screen.getByRole("button", { name: "Tenir ses dossiers · Collaborateur" });
    expect(collab.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(collab);
    expect(mutate).toHaveBeenLastCalledWith({
      role: "collaborateur",
      droit: "dossier.tenir",
      accorde: false,
    });
    // L'assistant, réglé à oui contre un défaut à non : « Modifié ». Le décocher revient au
    // défaut, et la décision s'efface.
    fireEvent.click(screen.getByRole("button", { name: /^AS\s*Assistant/ }));
    const assistant = screen.getByRole("button", { name: "Tenir ses dossiers · Assistant" });
    expect(assistant.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Modifié")).toBeTruthy();
    fireEvent.click(assistant);
    expect(mutate).toHaveBeenLastCalledWith({
      role: "assistant",
      droit: "dossier.tenir",
      accorde: null,
    });
  });

  it("le responsable tient tout : ses cases sont verrouillées", () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: /Responsable/ }));
    const case_ = screen.getByRole("button", {
      name: /^Tenir ses dossiers · /,
    }) as HTMLButtonElement;
    expect(case_.disabled).toBe(true);
    fireEvent.click(case_);
    expect(mutate).not.toHaveBeenCalled();
  });

  it("les honoraires ne se nomment parmi les droits réservés que si leurs notes sont allumées", () => {
    for (const ouvertes of [false, true]) {
      notes.ouvertes = ouvertes;
      page();
      expect(screen.getByText(/^Restent au responsable/).textContent!.includes("honoraires")).toBe(
        ouvertes,
      );
      cleanup();
    }
  });
});
