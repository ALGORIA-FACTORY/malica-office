// @vitest-environment jsdom
/**
 * « Vos espaces » et la création de société ne décident qu'après une lecture réussie : une panne se
 * dit et se relit, elle ne se prend jamais pour un compte neuf.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { Route as Creation } from "@/routes/_authenticated/onboarding";
import { Route as Espaces } from "@/routes/_authenticated/office";

import {
  laPanneSeDitEtSeRelit,
  lectureTombee,
  ouvrir,
  serveur,
  societe,
} from "./ecran-et-serveur-simules";

const espaces = () =>
  ouvrir({ route: Espaces, chemin: "/office", sous: "/_authenticated" }, "/office");
const creation = () =>
  ouvrir({ route: Creation, chemin: "/onboarding", sous: "/_authenticated" }, "/onboarding");
const nomDeLaSociete = () => screen.queryByLabelText(fr["onboarding.name"]);

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "identity.listMyOrganizations": [],
    "identity.monProfil": null,
    "tour.suisJePlateforme": false,
    "collab.invitationsPourMoi": [],
    "referential.juridictions": [{ jurisdiction: "TN", currency: "TND" }],
    "referential.indicatifsTelephoniques": [],
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("« Vos espaces » quand les sociétés n'ont pas pu être lues", () => {
  beforeEach(() => serveur.tombe("identity.listMyOrganizations"));

  it("ne mène pas à la création d'une société, et n'annonce pas qu'il n'y en a pas", async () => {
    const page = espaces();
    await lectureTombee("identity.listMyOrganizations");
    expect(page.chemin()).toBe("/office");
    expect(screen.queryByText(fr["espaces.pasEncore"])).toBeNull();
  });

  it("le dit, et « Réessayer » les relit", async () => {
    const page = espaces();
    await lectureTombee("identity.listMyOrganizations");
    expect(page.chemin()).toBe("/office");
    await laPanneSeDitEtSeRelit("identity.listMyOrganizations");
  });

  it("une fois revenues, la personne entre dans sa société", async () => {
    let essais = 0;
    serveur.repond({
      "identity.listMyOrganizations": () => {
        essais += 1;
        if (essais === 1) throw new Error("service indisponible");
        return [societe("alpha", "Alpha SARL")];
      },
    });
    const page = espaces();
    await laPanneSeDitEtSeRelit("identity.listMyOrganizations");
    await waitFor(() => expect(page.chemin()).toBe("/pme"));
  });
});

describe("« Vos espaces » d'un compte neuf", () => {
  it("mène à la création de sa société, une fois la liste lue et vide", async () => {
    const page = espaces();
    await waitFor(() => expect(page.chemin()).toBe("/onboarding"));
  });

  it("ne l'y mène pas tant que ses invitations n'ont pas pu être lues", async () => {
    serveur.tombe("collab.invitationsPourMoi");
    const page = espaces();
    await lectureTombee("collab.invitationsPourMoi");
    expect(page.chemin()).toBe("/office");
  });
});

describe("la création de société quand les sociétés n'ont pas pu être lues", () => {
  beforeEach(() => serveur.tombe("identity.listMyOrganizations"));

  it("n'ouvre pas le formulaire", async () => {
    creation();
    await lectureTombee("identity.listMyOrganizations");
    expect(nomDeLaSociete()).toBeNull();
  });

  it("le dit, et « Réessayer » les relit", async () => {
    creation();
    await laPanneSeDitEtSeRelit("identity.listMyOrganizations");
  });
});

describe("le pays de la société", () => {
  // Un compte qui a déjà une société vient en ajouter une : le formulaire s'ouvre aussitôt.
  beforeEach(() =>
    serveur.repond({ "identity.listMyOrganizations": [societe("alpha", "Alpha SARL")] }),
  );

  it("se dit en clair quand un seul est ouvert", async () => {
    creation();
    expect(await screen.findByText(/Tunisie/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("n'a pas pu être lu : l'écran le dit, et « Réessayer » relit la liste", async () => {
    serveur.tombe("referential.juridictions");
    creation();
    await waitFor(() => expect(nomDeLaSociete()).not.toBeNull());
    await laPanneSeDitEtSeRelit("referential.juridictions");
  });

  it("revient avec la liste, sans perdre ce qui est déjà saisi", async () => {
    let essais = 0;
    serveur.repond({
      "referential.juridictions": () => {
        essais += 1;
        if (essais === 1) throw new Error("service indisponible");
        return [{ jurisdiction: "TN", currency: "TND" }];
      },
    });
    creation();
    await waitFor(() => expect(nomDeLaSociete()).not.toBeNull());
    fireEvent.change(nomDeLaSociete()!, { target: { value: "Beta SUARL" } });
    await laPanneSeDitEtSeRelit("referential.juridictions");
    expect(await screen.findByText(/Tunisie/)).toBeTruthy();
    expect((nomDeLaSociete() as HTMLInputElement).value).toBe("Beta SUARL");
  });
});
