// @vitest-environment jsdom
/** Un avis touché ouvre sa pièce dans SA société, puis l'adresse l'oublie. */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSocieteDeLAdresse } from "../use-societe-de-l-adresse";

afterEach(cleanup);

function monter(adresse: string, siennes: readonly string[] | null) {
  const ouvrir = vi.fn();
  function Espace() {
    useSocieteDeLAdresse(siennes, ouvrir);
    return null;
  }
  const racine = createRootRoute({ component: Espace });
  const piece = createRoute({ getParentRoute: () => racine, path: "/pme/piece/$pieceId" });
  const history = createMemoryHistory({ initialEntries: [adresse] });
  const router = createRouter({ routeTree: racine.addChildren([piece]), history });
  render(<RouterProvider router={router as never} />);
  return { ouvrir, history };
}

describe("la société que nomme l'adresse", () => {
  it("s'ouvre une fois, et quitte l'adresse sans perdre le reste", async () => {
    const { ouvrir, history } = monter("/pme/piece/p1?onglet=lecture&societe=beta", [
      "alpha",
      "beta",
    ]);
    await waitFor(() => expect(history.location.href).toBe("/pme/piece/p1?onglet=lecture"));
    expect(ouvrir.mock.calls).toEqual([["beta"]]);
  });

  it("n'ouvre jamais la société d'un autre", async () => {
    const { ouvrir, history } = monter("/pme/piece/p1?societe=autre", ["alpha"]);
    await waitFor(() => expect(history.location.href).toBe("/pme/piece/p1"));
    expect(ouvrir).not.toHaveBeenCalled();
  });

  it("attend que les sociétés soient lues", async () => {
    const { ouvrir, history } = monter("/pme/piece/p1?societe=beta", null);
    await new Promise((r) => setTimeout(r, 50));
    expect(ouvrir).not.toHaveBeenCalled();
    expect(history.location.href).toBe("/pme/piece/p1?societe=beta");
  });
});
