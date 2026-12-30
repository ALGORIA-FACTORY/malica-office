// @vitest-environment jsdom
/**
 * L'espace société ne dit « aucune société » qu'après avoir lu la liste, vide. Une panne se dit et se
 * relit : elle n'invite personne à créer un second dossier.
 */
import { createRoute } from "@tanstack/react-router";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { Route as Coque } from "@/routes/_authenticated/pme";

import {
  laPanneSeDitEtSeRelit,
  lectureTombee,
  ouvrir,
  serveur,
  societe,
} from "./ecran-et-serveur-simules";

const LISTE = "identity.listMyOrganizations";
const CONTENU = "L'écran de la société";
const entrer = () => {
  const page = createRoute({
    getParentRoute: () => Coque,
    path: "/essai",
    component: () => <p>{CONTENU}</p>,
  } as never);
  return ouvrir(
    { route: page, chemin: "/essai", sous: "/_authenticated/pme", coque: Coque },
    "/pme/essai",
  );
};
const creer = () => screen.queryByRole("link", { name: fr["app.orgs.create"] });

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "identity.listEntities": [],
    "facturation.monForfait": { statut: "active" },
    "referential.activePack": { id: "pack-tn" },
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("la liste des sociétés", () => {
  it("lue et vide, propose d'en créer une", async () => {
    serveur.repond({ [LISTE]: [] });
    entrer();
    await screen.findByText(fr["pme.noorg"]);
    expect(creer()).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("non lue, ne se dit pas vide et n'invite pas à en créer une", async () => {
    serveur.tombe(LISTE);
    entrer();
    await lectureTombee(LISTE);
    expect(screen.queryByText(fr["pme.noorg"])).toBeNull();
    expect(creer()).toBeNull();
  });

  it("non lue, le dit ; relue, la société s'ouvre", async () => {
    serveur.tombe(LISTE);
    entrer();
    await laPanneSeDitEtSeRelit(LISTE);
    serveur.repond({ [LISTE]: [societe("alpha", "Alpha SARL")] });
    await laPanneSeDitEtSeRelit(LISTE);
    await screen.findByText(CONTENU);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    // Le pack du pays se lit une fois, pour la coque et ses écrans.
    expect(serveur.demandes("referential.activePack")).toEqual([["TN"]]);
  });

  it("déjà lue, reste ouverte quand sa relecture échoue, et la panne se dit au-dessus", async () => {
    serveur.repond({ [LISTE]: [societe("alpha", "Alpha SARL")] });
    const page = entrer();
    await screen.findByText(CONTENU);
    serveur.tombe(LISTE);
    await page.client.invalidateQueries({ queryKey: ["my-organizations"] });
    await screen.findByRole("alert");
    expect(screen.queryByText(CONTENU)).not.toBeNull();
  });
});
