// @vitest-environment jsdom
/**
 * Un lien touché dans un e-mail ouvre l'application à son écran, une fois.
 * Le routeur est le vrai ; seule la coque est remplacée.
 */
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pont = vi.hoisted(() => ({ lien: null as null | ((recu: LienRecu) => void) }));
vi.mock("@/capabilities/coque", async (original) => ({
  ...(await original<typeof import("@/capabilities/coque")>()),
  coque: () => ({
    langue: { lire: async () => null, poser: async () => undefined },
    entrees: {
      surLien: (rappel: (recu: LienRecu) => void) => {
        pont.lien = rappel;
        return () => undefined;
      },
    },
  }),
}));

import type { LienRecu } from "@/capabilities/liens-de-l-app";
import { I18nProvider } from "@/i18n";
import { AvisDeLaCoque } from "@/components/malica/avis-de-la-coque";
import { useCleDuSecret, useLienDApp } from "../use-lien-d-app";

const lectures: string[] = [];

/** Comme les écrans du mot de passe, de l'invitation et de l'adresse : lu au montage, puis effacé. */
function Ecran() {
  const [secret, setSecret] = useState("");
  useEffect(() => {
    const lu = window.location.hash.slice(1);
    lectures.push(lu);
    setSecret(lu);
    if (lu) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return <p>secret : {secret}</p>;
}
function EcranDuLien() {
  return <Ecran key={useCleDuSecret()} />;
}

function Racine() {
  useLienDApp();
  return (
    <I18nProvider>
      <Outlet />
      <AvisDeLaCoque />
    </I18nProvider>
  );
}

async function ouvrir(chemin: string) {
  window.history.replaceState(null, "", chemin);
  const racine = createRootRoute({ component: Racine });
  const routeur = createRouter({
    history: createBrowserHistory(),
    routeTree: racine.addChildren([
      createRoute({ getParentRoute: () => racine, path: "/pme", component: () => <p>accueil</p> }),
      createRoute({
        getParentRoute: () => racine,
        path: "/pme/notifications",
        component: () => <p>avis</p>,
      }),
      createRoute({
        getParentRoute: () => racine,
        path: "/reinitialiser",
        component: EcranDuLien,
      }),
    ]),
  });
  const aller = vi.spyOn(routeur.history, "push");
  render(<RouterProvider router={routeur} />);
  await waitFor(() => expect(pont.lien).not.toBeNull());
  await waitFor(() => expect(document.querySelector("p")).not.toBeNull());
  return { routeur, aller };
}

const toucher = (chemin: string) => act(async () => pont.lien!({ genre: "ecran", chemin }));
const toucherUnLienDuWeb = () => act(async () => pont.lien!({ genre: "web" }));

describe("un lien d'app", () => {
  beforeEach(() => {
    pont.lien = null;
    lectures.length = 0;
  });
  afterEach(cleanup);

  it("vers l'écran déjà ouvert ne fait rien, autant de fois qu'on le touche", async () => {
    const { aller } = await ouvrir("/pme");
    for (let i = 0; i < 3; i++) await toucher("/pme");
    expect(aller).not.toHaveBeenCalled();
    expect(screen.getByText("accueil")).toBeTruthy();
  });

  it("vers un autre écran y va une seule fois", async () => {
    const { aller } = await ouvrir("/pme");
    await toucher("/pme/notifications");
    await toucher("/pme/notifications");
    expect(await screen.findByText("avis")).toBeTruthy();
    expect(aller).toHaveBeenCalledTimes(1);
  });

  it("vers une page du web seulement : un message neutre, ni navigation ni navigateur", async () => {
    const ouvrirUneFenetre = vi.spyOn(window, "open").mockReturnValue(null);
    const { aller } = await ouvrir("/pme");
    await toucherUnLienDuWeb();
    const feuille = await screen.findByRole("dialog", {
      name: "Cette page n’est pas disponible dans l’application.",
    });
    expect(feuille.textContent).not.toMatch(/pa(y|i)|prix|offre|abonnement|https?:/i);
    expect(feuille.querySelectorAll("a")).toHaveLength(0);
    const boutons = [...feuille.querySelectorAll("button")];
    expect(boutons.map((b) => b.textContent)).toEqual(["Fermer"]);
    await act(async () => boutons[0]!.click());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(aller).not.toHaveBeenCalled();
    expect(ouvrirUneFenetre).not.toHaveBeenCalled();
    ouvrirUneFenetre.mockRestore();
  });

  it("un nouveau secret remplace l'ancien sur l'écran ouvert, et quitte l'adresse", async () => {
    await ouvrir("/reinitialiser#premier");
    expect(await screen.findByText("secret : premier")).toBeTruthy();
    await toucher("/reinitialiser#second");
    expect(await screen.findByText("secret : second")).toBeTruthy();
    expect(lectures).toEqual(["premier", "second"]);
    await waitFor(() => expect(window.location.hash).toBe(""));
  });

  it("un écran ouvert sans secret prend celui du premier lien reçu", async () => {
    await ouvrir("/reinitialiser");
    await toucher("/reinitialiser#premier");
    expect(await screen.findByText("secret : premier")).toBeTruthy();
  });

  it("le même secret touché de nouveau n'est pas consommé deux fois", async () => {
    await ouvrir("/reinitialiser#premier");
    await screen.findByText("secret : premier");
    await toucher("/reinitialiser#premier");
    await waitFor(() => expect(window.location.hash).toBe(""));
    expect(lectures).toEqual(["premier"]);
  });
});
