// @vitest-environment jsdom
/** L'onglet Pièces : la première pièce qui attend, le vide quand il est lu, l'échec quand il échoue. */
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const supervision = vi.hoisted(() => ({ listClients: vi.fn(), queue: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ supervision }) }));

import { Route } from "../routes/_authenticated/cabinet.pieces";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { relireApresLEchec } from "./lecture-en-echec-d-essai";

const RIEN = /Aucune pièce/i;

beforeEach(() => {
  supervision.listClients.mockResolvedValue([
    { tenantId: "client", name: "Client", engagementStatus: "actif" },
  ]);
  supervision.queue.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("l'onglet Pièces", () => {
  it("dit que rien n'attend quand la file est lue et vide", async () => {
    ouvrirLEcran(Route, "/cabinet/pieces");
    expect(await screen.findByText(RIEN)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ouvre la première pièce qui attend", async () => {
    supervision.queue.mockResolvedValue([
      { pieceId: "p-1", tenantId: "client", statut: "recue", status: "lue" },
    ]);
    const routeur = ouvrirLEcran(Route, "/cabinet/pieces");
    await waitFor(() => expect(routeur.state.location.pathname).toBe("/cabinet/piece/p-1"));
  });

  it.each(["listClients", "queue"] as const)(
    "quand %s échoue, dit l'échec et relit, sans chargement sans fin ni file vide",
    async (lecture) => {
      supervision[lecture].mockRejectedValue(new Error("panne"));
      ouvrirLEcran(Route, "/cabinet/pieces");
      await relireApresLEchec(supervision[lecture]);
      expect(screen.queryByText(RIEN)).toBeNull();
      expect(screen.queryByText("Chargement…")).toBeNull();
    },
  );
});
