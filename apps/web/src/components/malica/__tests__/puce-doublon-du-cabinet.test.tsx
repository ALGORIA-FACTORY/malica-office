// @vitest-environment jsdom
/**
 * La puce « Doublon » de la journée du cabinet : elle dit zéro quand aucune pièce n'est un
 * doublon, et ne garde qu'eux quand on la presse.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QueueItem } from "@malica/socle/ports/repositories";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children, className }: { children: unknown; className?: string }) =>
    createElement("a", { className }, children as never),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cab" } }),
  useMalicaPanel: () => ({}),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
  }),
}));

const fileDuCabinet: { lignes: QueueItem[] } = { lignes: [] };
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    capture: { miniature: async () => null },
    supervision: {
      listClients: async () => [{ tenantId: "t1", name: "CLIENT", engagementStatus: "actif" }],
      queue: async () => fileDuCabinet.lignes,
    },
    collab: {
      members: async () => [],
      assignments: async () => [],
      echeances: async () => [],
    },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.index";

const ligne = (pieceId: string, extra: Partial<QueueItem> = {}): QueueItem =>
  ({
    pieceId,
    tenantId: "t1",
    clientName: `CLIENT ${pieceId}`,
    status: "lue",
    statut: "recue",
    suivi: null,
    createdAt: "2026-10-27T08:00:00Z",
    envoyeeLe: "2026-10-27T08:00:00Z",
    libelle: null,
    dateEcriture: null,
    montant: null,
    collaborateur: null,
    demandeEnAttente: null,
    doublonDe: null,
    tiers: null,
    ...extra,
  }) as unknown as QueueItem;

function rendre(element: ReturnType<typeof createElement>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(createElement(QueryClientProvider, { client }, element));
}

describe("la puce « Doublon »", () => {
  afterEach(() => cleanup());
  const Accueil = (Route as unknown as { options: { component: () => null } }).options.component;
  const puce = (mot: string) => screen.findByRole("button", { name: new RegExp(`^${mot}`) });

  it("dit zéro, éteinte, quand aucune pièce n'est un doublon", async () => {
    fileDuCabinet.lignes = [ligne("p1"), ligne("p2")];
    rendre(createElement(Accueil));
    const doublons = await puce("cab\\.prio\\.doublon");
    expect(doublons.textContent).toContain("0");
    expect(doublons.hasAttribute("data-vide")).toBe(true);
  });

  it("compte les doublons et ne garde qu'eux dans la journée", async () => {
    fileDuCabinet.lignes = [ligne("p1", { doublonDe: "p0" }), ligne("p2"), ligne("p3")];
    const { container } = rendre(createElement(Accueil));
    const doublons = await puce("cab\\.prio\\.doublon");
    expect(doublons.textContent).toContain("1");
    expect((await puce("cab\\.prio\\.toutes")).textContent).toContain("3");
    expect(container.querySelectorAll("a.cb-ligne")).toHaveLength(3);
    fireEvent.click(doublons);
    expect(doublons.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll("a.cb-ligne")).toHaveLength(1);
  });
});
