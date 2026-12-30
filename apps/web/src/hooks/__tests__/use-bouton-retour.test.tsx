// @vitest-environment jsdom
/**
 * Le bouton retour d'Android ferme, recule, ou quitte ; il ne tourne jamais en
 * rond. Le routeur est le vrai ; seule la coque est remplacée.
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const pont = vi.hoisted(() => ({
  retour: null as null | (() => void),
  quitter: vi.fn(),
}));
vi.mock("@/capabilities/coque", () => ({
  coque: () => ({
    app: {
      surBoutonRetour: (rappel: () => void) => {
        pont.retour = rappel;
        return () => undefined;
      },
      quitter: pont.quitter,
    },
  }),
}));

import { ouvrirSuperposition } from "@/lib/superpositions";
import { useBoutonRetour } from "../use-bouton-retour";

function Racine() {
  useBoutonRetour();
  return <Outlet />;
}

/** Déconnecté, tout écran de la société renvoie à la connexion, comme dans l'application. */
async function ouvrir(chemins: string[], connecte = false) {
  const racine = createRootRoute({ component: Racine });
  const ouverte = (path: string) =>
    createRoute({ getParentRoute: () => racine, path, component: () => null });
  const gardee = (path: string) =>
    createRoute({
      getParentRoute: () => racine,
      path,
      beforeLoad: () => {
        if (!connecte) throw redirect({ to: "/auth" });
      },
      component: () => null,
    });
  const routeur = createRouter({
    history: createMemoryHistory({ initialEntries: chemins }),
    routeTree: racine.addChildren([
      ...["/auth", "/reinitialiser", "/invitation", "/confirmer-adresse"].map(ouverte),
      ...["/pme", "/pme/tva", "/office", "/cabinet", "/cabinet/plan"].map(gardee),
    ]),
  });
  render(<RouterProvider router={routeur as never} />);
  await waitFor(() => expect(pont.retour).not.toBeNull());
  await waitFor(() => expect(routeur.state.status).toBe("idle"));
  return routeur;
}

const appuyer = () => act(async () => pont.retour!());

describe("le bouton retour d'Android", () => {
  afterEach(() => {
    cleanup();
    pont.retour = null;
    pont.quitter.mockClear();
  });

  it("quitte depuis la connexion, même avec un écran gardé derrière elle", async () => {
    const routeur = await ouvrir(["/pme", "/auth"]);
    expect(routeur.history.canGoBack()).toBe(true);
    await appuyer();
    expect(pont.quitter).toHaveBeenCalledTimes(1);
    expect(routeur.state.location.pathname).toBe("/auth");
  });

  it("revient à l'invitation depuis la connexion qu'elle a ouverte", async () => {
    const routeur = await ouvrir(["/invitation", "/auth?suite=%2Finvitation"]);
    await appuyer();
    expect(pont.quitter).not.toHaveBeenCalled();
    expect(routeur.state.location.pathname).toBe("/invitation");
  });

  it.each(["/reinitialiser", "/invitation", "/confirmer-adresse"])(
    "quitte depuis %s ouvert par un lien, sans rien derrière",
    async (chemin) => {
      const routeur = await ouvrir([chemin]);
      await appuyer();
      expect(pont.quitter).toHaveBeenCalledTimes(1);
      expect(routeur.state.location.pathname).toBe(chemin);
    },
  );

  it("recule depuis ces écrans quand un autre est derrière", async () => {
    const routeur = await ouvrir(["/pme", "/confirmer-adresse"], true);
    await appuyer();
    expect(pont.quitter).not.toHaveBeenCalled();
    expect(routeur.state.location.pathname).toBe("/pme");
  });

  it("ferme d'abord ce qui est ouvert par-dessus", async () => {
    await ouvrir(["/auth"]);
    const fermer = vi.fn();
    ouvrirSuperposition(fermer);
    await appuyer();
    expect(fermer).toHaveBeenCalledTimes(1);
    expect(pont.quitter).not.toHaveBeenCalled();
  });

  it.each([
    ["/pme/tva", "/pme"],
    ["/cabinet/plan", "/cabinet"],
  ])("depuis %s sans rien derrière, passe par %s avant de quitter", async (ecran, accueil) => {
    const routeur = await ouvrir([ecran], true);
    await appuyer();
    expect(pont.quitter).not.toHaveBeenCalled();
    await waitFor(() => expect(routeur.state.location.pathname).toBe(accueil));
    await appuyer();
    expect(pont.quitter).toHaveBeenCalledTimes(1);
  });
});
