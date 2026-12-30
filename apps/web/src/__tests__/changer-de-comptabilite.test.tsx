// @vitest-environment jsdom
/**
 * Une personne membre de plusieurs comptabilités passe de l'une à l'autre depuis l'espace
 * comptabilité, et ce qu'elle lit est bien celui de la comptabilité choisie.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { Route } from "@/routes/_authenticated/cabinet";

import {
  comptabilite,
  laPanneSeDitEtSeRelit,
  lectureTombee,
  ouvrir,
  serveur,
  societe,
} from "./ecran-et-serveur-simules";

const PREMIERE = comptabilite("cab-1", "Comptabilité du Lac");
const SECONDE = comptabilite("cab-2", "Comptabilité de la Marsa");

const entrer = (adresse = "/cabinet") =>
  ouvrir({ route: Route, chemin: "/cabinet", sous: "/_authenticated" }, adresse);

/** Choisit ce qui porte ce nom, que ce soit dans une liste, un lien ou un bouton. */
function choisir(nom: string) {
  const option = screen.queryByRole<HTMLOptionElement>("option", { name: nom });
  if (option) {
    fireEvent.change(option.closest("select")!, { target: { value: option.value } });
    return;
  }
  const geste = [...screen.queryAllByRole("link"), ...screen.queryAllByRole("button")].find((e) =>
    e.textContent?.includes(nom),
  );
  expect(geste, `un geste mène à « ${nom} »`).toBeDefined();
  fireEvent.click(geste!);
}

beforeEach(() => {
  serveur.remettreAZero();
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  serveur.repond({
    "identity.listMyOrganizations": [PREMIERE, SECONDE],
    "supervision.listMyCabinets": [PREMIERE, SECONDE],
    "supervision.listClients": [],
    "supervision.queue": [],
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("une personne de deux comptabilités", () => {
  it("passe de la première à la seconde, dont elle lit alors les pièces", async () => {
    entrer();
    await waitFor(() => expect(serveur.demandes("supervision.queue")).toContainEqual(["cab-1"]));
    expect(serveur.demandes("supervision.queue")).not.toContainEqual(["cab-2"]);
    choisir(SECONDE.name);
    await waitFor(() => expect(serveur.demandes("supervision.queue")).toContainEqual(["cab-2"]));
  });

  it("garde la comptabilité que porte l'adresse", async () => {
    entrer("/cabinet?societe=cab-2");
    await waitFor(() => expect(serveur.demandes("supervision.queue")).toContainEqual(["cab-2"]));
    expect(serveur.demandes("supervision.queue")).not.toContainEqual(["cab-1"]);
  });

  it("d'une seule comptabilité, ne se voit proposer aucun choix", async () => {
    serveur.repond({ "supervision.listMyCabinets": [PREMIERE] });
    entrer();
    await waitFor(() => expect(serveur.demandes("supervision.queue")).toContainEqual(["cab-1"]));
    expect(screen.queryByRole("option", { name: PREMIERE.name })).toBeNull();
  });
});

describe("ses comptabilités n'ont pas pu être lues", () => {
  beforeEach(() => serveur.tombe("supervision.listMyCabinets"));

  it("l'écran ne dit pas qu'elle n'en a aucune, et ne propose pas d'en créer une", async () => {
    entrer();
    await lectureTombee("supervision.listMyCabinets");
    expect(screen.queryByText(fr["cab.noorg"])).toBeNull();
    expect(screen.queryByRole("link", { name: fr["app.orgs.create"] })).toBeNull();
  });

  it("l'écran le dit, et « Réessayer » les relit", async () => {
    entrer();
    await laPanneSeDitEtSeRelit("supervision.listMyCabinets");
  });

  it("et elle a aussi une société : elle n'est pas renvoyée à ses espaces", async () => {
    serveur.repond({ "identity.listMyOrganizations": [PREMIERE, societe("alpha", "Alpha SARL")] });
    const page = entrer();
    await lectureTombee("supervision.listMyCabinets");
    expect(page.chemin()).toBe("/cabinet");
  });

  it("une liste lue et vide dit toujours qu'il n'y en a pas", async () => {
    serveur.repond({ "supervision.listMyCabinets": [], "identity.listMyOrganizations": [] });
    entrer();
    expect(await screen.findByText(fr["cab.noorg"])).toBeTruthy();
  });
});
